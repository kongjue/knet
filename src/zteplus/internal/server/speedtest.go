package server

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"zteplus/internal/config"
	"zteplus/internal/util"
)

// Both hosts are Apple's delivery network, which has nodes with the three
// Chinese carriers. The download is plain HTTP so that the router's processor
// does not limit the result.
const (
	speedDownURL  = "http://updates-http.cdn-apple.com/2019WinterFCS/fullrestores/041-39257/32129B6C-292C-11E9-9E72-4511412B0A59/iPhone_4.7_12.1.4_16D57_Restore.ipsw"
	speedDownSize = 3_119_653_482
	speedUpURL    = "https://mensura.cdn-apple.com/api/v1/gm/slurp"

	speedDownTime = 8 * time.Second
	speedUpTime   = 7 * time.Second
	speedRampUp   = 1500 * time.Millisecond // left out of the result
	speedTick     = 250 * time.Millisecond
	speedDownConn = 8
	speedUpConn   = 6

	maxLANDown = 64 << 20
	maxLANUp   = 8 << 20
)

func handleLANPing(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func handleLANDown(w http.ResponseWriter, r *http.Request) {
	n, err := strconv.ParseInt(r.URL.Query().Get("bytes"), 10, 64)
	if err != nil || n <= 0 || n > maxLANDown {
		n = maxLANDown
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", strconv.FormatInt(n, 10))
	buf := make([]byte, 128<<10)
	for n > 0 {
		m, err := w.Write(buf[:min(n, int64(len(buf)))])
		if err != nil {
			return
		}
		n -= int64(m)
	}
}

func handleLANUp(w http.ResponseWriter, r *http.Request) {
	n, err := io.CopyBuffer(struct{ io.Writer }{io.Discard}, http.MaxBytesReader(w, r.Body, maxLANUp), make([]byte, 128<<10))
	if err != nil {
		writeError(w, http.StatusBadRequest, "upload_failed", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"bytes": n})
}

type speedPoint struct {
	MS   int64   `json:"ms"`
	Mbps float64 `json:"mbps"`
}

type speedRecord struct {
	ID          string       `json:"id"`
	Type        string       `json:"type"`
	Timestamp   string       `json:"timestamp"`
	TsMs        int64        `json:"tsMs"`
	DownMbps    float64      `json:"downMbps"`
	UpMbps      *float64     `json:"upMbps"`
	DownBytes   int64        `json:"downBytes,omitempty"`
	UpBytes     int64        `json:"upBytes,omitempty"`
	LatencyMs   float64      `json:"latencyMs"`
	JitterMs    float64      `json:"jitterMs"`
	Target      string       `json:"target"`
	Device      string       `json:"device,omitempty"`
	Source      string       `json:"source,omitempty"`
	DownSamples []speedPoint `json:"downSamples,omitempty"`
	UpSamples   []speedPoint `json:"upSamples,omitempty"`
}

// handleWANSpeed measures one broadband line from the router itself. ?wan= names
// the line; every connection of the test is bound to its interface.
func (s *Server) handleWANSpeed(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "stream_unsupported", "streaming unsupported")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	send := func(v map[string]any) {
		b, _ := json.Marshal(v)
		fmt.Fprintf(w, "data: %s\n\n", b)
		flusher.Flush()
	}
	fail := func(msg string) { send(map[string]any{"phase": "error", "error": msg}) }

	id := r.URL.Query().Get("wan")
	iface, label, up, state := "", "", false, ""
	for _, line := range s.be.Status().WAN.Interfaces {
		if line.ID == id || id == "" {
			iface, label, up, state = line.Iface, line.Label, line.Up, line.State
			break
		}
	}
	switch {
	case iface == "":
		fail("没有这条宽带")
		return
	case !up && state == lineUnknown:
		fail(label + " 状态未知，暂时不能测速")
		return
	case !up:
		fail(label + " 当前没有连接")
		return
	case !s.console.speedRun.TryLock():
		fail("另一项测速正在进行，请稍后再试")
		return
	}
	defer s.console.speedRun.Unlock()

	client := speedClient(iface)
	defer client.CloseIdleConnections()
	ctx := r.Context()

	send(map[string]any{"phase": "ping", "message": "正在探测 " + label + " 的延迟"})
	latency, jitter, err := speedPing(ctx, client)
	if err != nil {
		fail(label + " 连不上测速节点：" + err.Error())
		return
	}
	send(map[string]any{"phase": "ping", "ms": latency})

	progress := func(phase string) func(speedPoint) {
		return func(p speedPoint) { send(map[string]any{"phase": phase, "ms": p.MS, "mbps": p.Mbps}) }
	}
	down := measure(ctx, speedDownTime, speedDownConn, speedDownloader(client), progress("down"))
	if ctx.Err() != nil {
		return
	}
	upload := measure(ctx, speedUpTime, speedUpConn, speedUploader(client), progress("up"))
	if ctx.Err() != nil {
		return
	}
	// A direction that moved nothing is a failed test, not a speed of zero.
	for _, d := range []struct {
		name string
		res  speedResult
	}{{"下载", down}, {"上传", upload}} {
		if d.res.bytes == 0 {
			msg := label + " 没有测到" + d.name + "速度，这次不记入历史，请重试"
			if d.res.err != nil {
				s.log.Printf("speed test: %s %s: %v", label, d.name, d.res.err)
				msg += "（" + d.res.err.Error() + "）"
			}
			fail(msg)
			return
		}
	}
	rec := speedRecord{
		Type: "wan", DownMbps: down.mbps, UpMbps: &upload.mbps, DownBytes: down.bytes, UpBytes: upload.bytes,
		LatencyMs: latency, JitterMs: jitter, Target: label, Source: "router",
		DownSamples: down.samples, UpSamples: upload.samples,
	}
	if _, err := s.addSpeedRecord(rec); err != nil {
		s.log.Printf("speed test: history not saved: %v", err)
	}
	send(map[string]any{"phase": "done", "result": map[string]any{
		"downMbps": down.mbps, "upMbps": upload.mbps, "latencyMs": latency, "jitterMs": jitter, "server": label,
	}})
}

func speedClient(iface string) *http.Client {
	dialer := boundDialer(iface, 5*time.Second)
	tr := &http.Transport{
		// The daemon's own resolver answers names; only the test's connections are bound.
		DialContext: func(ctx context.Context, _, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			ips, err := net.DefaultResolver.LookupIP(ctx, "ip4", host)
			if err != nil {
				return nil, err
			}
			if len(ips) == 0 {
				return nil, errors.New("no address for " + host)
			}
			// Any node may be out of order. Another draw on the next connection
			// keeps one bad node from spoiling the whole test.
			ip := ips[rand.IntN(len(ips))]
			return dialer.DialContext(ctx, "tcp4", net.JoinHostPort(ip.String(), port))
		},
		MaxIdleConnsPerHost: speedDownConn,
		TLSHandshakeTimeout: 5 * time.Second,
		TLSNextProto:        map[string]func(string, *tls.Conn) http.RoundTripper{}, // one connection per stream
		ReadBufferSize:      64 << 10,
		WriteBufferSize:     64 << 10,
	}
	if pool, err := util.LoadCertPool(filepath.Join(config.DefaultDataDir, "config", "ca-certificates.crt")); err == nil {
		tr.TLSClientConfig = &tls.Config{RootCAs: pool}
	}
	return &http.Client{Transport: tr}
}

// speedPing times small requests on one open connection.
func speedPing(ctx context.Context, c *http.Client) (avg, jitter float64, err error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	var rtts []float64
	for i := range 7 {
		req, err := http.NewRequestWithContext(ctx, http.MethodHead, speedDownURL, nil)
		if err != nil {
			return 0, 0, err
		}
		t0 := time.Now()
		res, err := c.Do(req)
		if err != nil {
			return 0, 0, err
		}
		res.Body.Close()
		if i > 0 { // the first one opens the connection
			rtts = append(rtts, float64(time.Since(t0).Microseconds())/1000)
		}
	}
	for i, v := range rtts {
		avg += v / float64(len(rtts))
		if i > 0 {
			d := v - rtts[i-1]
			jitter += max(d, -d) / float64(len(rtts)-1)
		}
	}
	return round1(avg), round1(jitter), nil
}

type speedResult struct {
	mbps    float64
	bytes   int64
	samples []speedPoint
	err     error // the last failed request, if any
}

// measure runs conns copies of work for the given time. work adds the bytes it
// moves to count and returns when a request ends; it is then called again.
func measure(ctx context.Context, d time.Duration, conns int, work func(context.Context, *atomic.Int64) error, report func(speedPoint)) speedResult {
	ctx, cancel := context.WithTimeout(ctx, d)
	defer cancel()
	var count atomic.Int64
	var lastErr atomic.Value
	var wg sync.WaitGroup
	for range conns {
		wg.Go(func() {
			for ctx.Err() == nil {
				if err := work(ctx, &count); err != nil && ctx.Err() == nil {
					lastErr.Store(err.Error())
					select {
					case <-ctx.Done():
					case <-time.After(300 * time.Millisecond):
					}
				}
			}
		})
	}
	var res speedResult
	start, last := time.Now(), time.Now()
	var lastBytes, rampBytes int64
	var rampAt time.Duration
	tick := time.NewTicker(speedTick)
	defer tick.Stop()
	for running := true; running; {
		select {
		case <-ctx.Done():
			running = false
		case now := <-tick.C:
			n := count.Load()
			p := speedPoint{MS: now.Sub(start).Milliseconds(), Mbps: mbps(n-lastBytes, now.Sub(last))}
			last, lastBytes = now, n
			res.samples = append(res.samples, p)
			report(p)
			if rampAt == 0 && now.Sub(start) >= speedRampUp {
				rampAt, rampBytes = now.Sub(start), n
			}
		}
	}
	res.bytes = count.Load()
	res.mbps = mbps(res.bytes-rampBytes, time.Since(start)-rampAt)
	wg.Wait()
	if msg, ok := lastErr.Load().(string); ok {
		res.err = errors.New(msg)
	}
	return res
}

func speedDownloader(c *http.Client) func(context.Context, *atomic.Int64) error {
	return func(ctx context.Context, count *atomic.Int64) error {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, speedDownURL, nil)
		if err != nil {
			return err
		}
		from := rand.Int64N(speedDownSize - 1_000_000_000)
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", from, from+1_000_000_000))
		res, err := c.Do(req)
		if err != nil {
			return err
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusPartialContent && res.StatusCode != http.StatusOK {
			return errors.New(res.Status)
		}
		buf := make([]byte, 64<<10)
		for {
			n, err := res.Body.Read(buf)
			count.Add(int64(n))
			if err == io.EOF {
				return nil
			}
			if err != nil {
				return err
			}
		}
	}
}

// zeroBody produces n zero bytes and counts them once the connection took them.
type zeroBody struct {
	left  int64
	taken int64
	count *atomic.Int64
}

func (z *zeroBody) Read(p []byte) (int, error) {
	z.count.Add(z.taken)
	z.taken = 0
	if z.left == 0 {
		return 0, io.EOF
	}
	n := min(z.left, int64(len(p)))
	clear(p[:n])
	z.left -= n
	z.taken = n
	return int(n), nil
}

func speedUploader(c *http.Client) func(context.Context, *atomic.Int64) error {
	return func(ctx context.Context, count *atomic.Int64) error {
		const size = 32 << 20
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, speedUpURL, io.NopCloser(&zeroBody{left: size, count: count}))
		if err != nil {
			return err
		}
		req.ContentLength = size
		req.Header.Set("Content-Type", "application/octet-stream")
		res, err := c.Do(req)
		if err != nil {
			return err
		}
		defer res.Body.Close()
		if res.StatusCode >= 300 {
			return errors.New(res.Status)
		}
		_, err = io.Copy(io.Discard, io.LimitReader(res.Body, 64<<10))
		return err
	}
}

func mbps(bytes int64, d time.Duration) float64 {
	if d <= 0 {
		return 0
	}
	return round1(float64(bytes) * 8 / 1e6 / d.Seconds())
}

func round1(v float64) float64 { return float64(int64(v*10+0.5)) / 10 }

func (s *Server) loadSpeedHistoryLocked() ([]speedRecord, error) {
	b, err := s.readConsoleFile("speed.json")
	if err != nil || len(b) == 0 {
		return []speedRecord{}, err
	}
	var items []speedRecord
	if err := json.Unmarshal(b, &items); err != nil {
		return nil, fmt.Errorf("测速记录已损坏：%w", err)
	}
	return items, nil
}

func (s *Server) saveSpeedHistoryLocked(items []speedRecord) error {
	b, err := json.Marshal(items)
	if err != nil {
		return err
	}
	return s.writeConsoleFile("speed.json", b)
}

func (s *Server) addSpeedRecord(rec speedRecord) ([]speedRecord, error) {
	now := time.Now()
	rec.ID = strconv.FormatInt(now.UnixNano(), 36)
	rec.Timestamp, rec.TsMs = now.Format(time.RFC3339), now.UnixMilli()
	s.console.fileMu.Lock()
	defer s.console.fileMu.Unlock()
	items, err := s.loadSpeedHistoryLocked()
	if err != nil {
		return nil, err
	}
	items = append([]speedRecord{rec}, items...)
	items = items[:min(len(items), maxSpeedRecords)]
	return items, s.saveSpeedHistoryLocked(items)
}

func (s *Server) handleSpeedHistory(w http.ResponseWriter, _ *http.Request) {
	s.console.fileMu.Lock()
	items, err := s.loadSpeedHistoryLocked()
	s.console.fileMu.Unlock()
	writeSpeedHistory(w, items, err)
}

// handleSpeedHistoryAdd takes the result of a LAN test, which the browser runs.
func (s *Server) handleSpeedHistoryAdd(w http.ResponseWriter, r *http.Request) {
	var rec speedRecord
	if !decodeJSON(w, r, &rec, 32<<10) {
		return
	}
	if rec.Type != "lan" || len(rec.Target) > 80 || len(rec.Device) > 80 || len(rec.Source) > 40 {
		writeError(w, http.StatusBadRequest, "record_invalid", "测速记录无效")
		return
	}
	items, err := s.addSpeedRecord(rec)
	writeSpeedHistory(w, items, err)
}

func (s *Server) handleSpeedHistoryDelete(w http.ResponseWriter, r *http.Request) {
	id, all := r.URL.Query().Get("id"), r.URL.Query().Get("all") == "1"
	if id == "" && !all {
		writeError(w, http.StatusBadRequest, "id_required", "缺少删除参数")
		return
	}
	s.console.fileMu.Lock()
	defer s.console.fileMu.Unlock()
	kept := []speedRecord{}
	if !all {
		items, err := s.loadSpeedHistoryLocked()
		if err != nil {
			writeSpeedHistory(w, nil, err)
			return
		}
		for _, it := range items {
			if it.ID != id {
				kept = append(kept, it)
			}
		}
	}
	writeSpeedHistory(w, kept, s.saveSpeedHistoryLocked(kept))
}

func writeSpeedHistory(w http.ResponseWriter, items []speedRecord, err error) {
	if err != nil {
		writeError(w, http.StatusInternalServerError, "speed_history", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "items": items})
}
