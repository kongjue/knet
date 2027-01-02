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
	"net/netip"
	"net/url"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"zteplus/internal/config"
	"zteplus/internal/util"
)

const (
	// Ookla Speedtest public HTTP server discovery endpoint (returns closest
	// ISP-matched nodes based on the bound WAN interface's egress IP).
	speedOoklaDiscoveryURL = "https://www.speedtest.net/api/js/servers?engine=js&limit=10"

	// Fallback 1: USTC LibreSpeed (pure HTTP download + upload across Chinese ISPs).
	speedUSTCPingURL = "http://test.ustc.edu.cn/backend/empty.php"
	speedUSTCDownURL = "http://test.ustc.edu.cn/backend/garbage.php?ckSize=64"
	speedUSTCUpURL   = "http://test.ustc.edu.cn/backend/empty.php"

	// Fallback 2: Apple CDN (original built-in fallback).
	speedDownURL  = "http://updates-http.cdn-apple.com/2019WinterFCS/fullrestores/041-39257/32129B6C-292C-11E9-9E72-4511412B0A59/iPhone_4.7_12.1.4_16D57_Restore.ipsw"
	speedDownSize = 3_119_653_482
	speedUpURL    = "https://mensura.cdn-apple.com/api/v1/gm/slurp"

	speedDownTime   = 10 * time.Second
	speedUpTime     = 8 * time.Second
	speedDownRampUp = 2000 * time.Millisecond
	speedUpRampUp   = 1500 * time.Millisecond
	speedRampUp     = 1500 * time.Millisecond // kept for backward compatibility with measure()
	speedTick       = 250 * time.Millisecond
	speedDownConn   = 12
	speedUpConn     = 8
	speedBufSize    = 128 << 10
	speedMaxRetries = 3

	maxLANDown = 64 << 20
	maxLANUp   = 8 << 20
)

// speedNode describes one candidate WAN speedtest server.
type speedNode struct {
	Label     string
	Kind      string // "ookla", "librespeed", "apple"
	PingURL   string
	DownURL   string
	UpURL     string
	RangeSize int64
}

func fallbackSpeedNodes() []speedNode {
	return []speedNode{
		{
			Label:   "中科大测速",
			Kind:    "librespeed",
			PingURL: speedUSTCPingURL,
			DownURL: speedUSTCDownURL,
			UpURL:   speedUSTCUpURL,
		},
		{
			Label:     "Apple CDN",
			Kind:      "apple",
			PingURL:   speedDownURL,
			DownURL:   speedDownURL,
			UpURL:     speedUpURL,
			RangeSize: speedDownSize,
		},
	}
}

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
	buf := make([]byte, speedBufSize)
	for n > 0 {
		m, err := w.Write(buf[:min(n, int64(len(buf)))])
		if err != nil {
			return
		}
		n -= int64(m)
	}
}

func handleLANUp(w http.ResponseWriter, r *http.Request) {
	n, err := io.CopyBuffer(struct{ io.Writer }{io.Discard}, http.MaxBytesReader(w, r.Body, maxLANUp), make([]byte, speedBufSize))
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
// the line; every DNS lookup and TCP connection of the test is bound to its interface.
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

	send(map[string]any{"phase": "ping", "message": "正在为 " + label + " 匹配就近高速节点…"})
	candidates := selectSpeedNodes(ctx, client, speedOoklaDiscoveryURL)
	if ctx.Err() != nil {
		return
	}

	var lastFailMsg string
	maxTry := min(len(candidates), speedMaxRetries)
	for attempt := 0; attempt < maxTry; attempt++ {
		node := candidates[attempt]
		if attempt > 0 {
			send(map[string]any{
				"phase":   "retry",
				"message": fmt.Sprintf("正在切换备选测速节点：%s…", node.Label),
			})
		}

		send(map[string]any{"phase": "ping", "message": "正在探测延迟 · " + node.Label})
		latency, jitter, err := speedPingNode(ctx, client, node.PingURL)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			s.log.Printf("speed test: %s ping %s: %v", label, node.Label, err)
			lastFailMsg = label + " 连不上测速节点 " + node.Label + "：" + err.Error()
			continue
		}
		send(map[string]any{"phase": "ping", "ms": latency, "message": "已选节点：" + node.Label})

		progress := func(phase string) func(speedPoint) {
			return func(p speedPoint) { send(map[string]any{"phase": phase, "ms": p.MS, "mbps": p.Mbps}) }
		}
		down := measureWithRamp(ctx, speedDownTime, speedDownRampUp, speedDownConn, speedNodeDownloader(client, node), progress("down"))
		if ctx.Err() != nil {
			return
		}
		if down.bytes == 0 {
			s.log.Printf("speed test: %s down %s: %v", label, node.Label, down.err)
			lastFailMsg = label + " 在 " + node.Label + " 未测到下载速度"
			if down.err != nil {
				lastFailMsg += "（" + down.err.Error() + "）"
			}
			continue
		}

		upload := measureWithRamp(ctx, speedUpTime, speedUpRampUp, speedUpConn, speedNodeUploader(client, node), progress("up"))
		if ctx.Err() != nil {
			return
		}
		if upload.bytes == 0 {
			s.log.Printf("speed test: %s up %s: %v", label, node.Label, upload.err)
			lastFailMsg = label + " 在 " + node.Label + " 未测到上传速度"
			if upload.err != nil {
				lastFailMsg += "（" + upload.err.Error() + "）"
			}
			continue
		}

		target := label
		if node.Label != "" {
			target = label + " · " + node.Label
		}
		rec := speedRecord{
			Type: "wan", DownMbps: down.mbps, UpMbps: &upload.mbps, DownBytes: down.bytes, UpBytes: upload.bytes,
			LatencyMs: latency, JitterMs: jitter, Target: target, Source: node.Kind,
			DownSamples: down.samples, UpSamples: upload.samples,
		}
		if _, err := s.addSpeedRecord(rec); err != nil {
			s.log.Printf("speed test: history not saved: %v", err)
		}
		send(map[string]any{"phase": "done", "result": map[string]any{
			"downMbps": down.mbps, "upMbps": upload.mbps, "latencyMs": latency, "jitterMs": jitter, "server": target,
		}})
		return
	}

	if lastFailMsg == "" {
		lastFailMsg = label + " 测速失败，请重试"
	}
	fail(lastFailMsg)
}

// speedBoundResolver resolves IPv4 addresses via public Chinese GeoDNS servers
// dialed strictly out of iface so dual-WAN tests resolve ISP-local nodes.
func speedBoundResolver(iface string) *net.Resolver {
	dnsServers := []string{"223.5.5.5:53", "119.29.29.29:53"}
	var idx atomic.Uint32
	return &net.Resolver{
		PreferGo: true,
		Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
			srv := dnsServers[int(idx.Add(1)-1)%len(dnsServers)]
			proto := "udp4"
			if strings.HasPrefix(network, "tcp") {
				proto = "tcp4"
			}
			return boundDialer(iface, 2*time.Second).DialContext(ctx, proto, srv)
		},
	}
}

func speedClient(iface string) *http.Client {
	dialer := boundDialer(iface, 5*time.Second)
	resolver := speedBoundResolver(iface)
	tr := &http.Transport{
		DialContext: func(ctx context.Context, _, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			if ip, err := netip.ParseAddr(host); err == nil {
				if !publicIPv4(ip) {
					return nil, errors.New("refusing non-public speedtest host")
				}
				return dialer.DialContext(ctx, "tcp4", net.JoinHostPort(ip.String(), port))
			}
			lookupCtx, cancel := context.WithTimeout(ctx, 2500*time.Millisecond)
			ips, err := resolver.LookupIP(lookupCtx, "ip4", host)
			cancel()
			if err != nil || len(ips) == 0 {
				ips, err = net.DefaultResolver.LookupIP(ctx, "ip4", host)
			}
			if err != nil {
				return nil, err
			}
			publicIPs := make([]net.IP, 0, len(ips))
			for _, raw := range ips {
				if a, ok := netip.AddrFromSlice(raw.To4()); ok && publicIPv4(a) {
					publicIPs = append(publicIPs, raw)
				}
			}
			if len(publicIPs) == 0 {
				return nil, errors.New("no public address for " + host)
			}
			ip := publicIPs[rand.IntN(len(publicIPs))]
			return dialer.DialContext(ctx, "tcp4", net.JoinHostPort(ip.String(), port))
		},
		MaxIdleConnsPerHost: speedDownConn,
		TLSHandshakeTimeout: 5 * time.Second,
		TLSNextProto:        map[string]func(string, *tls.Conn) http.RoundTripper{}, // one TCP stream per worker
		ReadBufferSize:      speedBufSize,
		WriteBufferSize:     speedBufSize,
	}
	if pool, err := util.LoadCertPool(filepath.Join(config.DefaultDataDir, "config", "ca-certificates.crt")); err == nil {
		tr.TLSClientConfig = &tls.Config{RootCAs: pool}
	}
	return &http.Client{Transport: tr}
}

type ooklaServerEntry struct {
	URL     string `json:"url"`
	Name    string `json:"name"`
	Sponsor string `json:"sponsor"`
	Country string `json:"country"`
	Host    string `json:"host"`
}

// parseOoklaServer converts one Ookla directory entry into a validated HTTP
// speedNode. Returns false for malformed or unsupported entries.
func parseOoklaServer(e ooklaServerEntry) (speedNode, bool) {
	raw := strings.TrimSpace(e.URL)
	if raw == "" {
		return speedNode{}, false
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return speedNode{}, false
	}
	// Strip filename (usually upload.php) to build sibling latency/download URLs.
	p := u.Path
	if idx := strings.LastIndex(p, "/"); idx >= 0 {
		p = p[:idx]
	} else {
		p = ""
	}
	base := u.Scheme + "://" + u.Host + p
	name := strings.TrimSpace(e.Name)
	sponsor := strings.TrimSpace(e.Sponsor)
	label := name
	if sponsor != "" && !strings.EqualFold(sponsor, name) {
		if label != "" {
			label += " · " + sponsor
		} else {
			label = sponsor
		}
	}
	if label == "" {
		label = u.Hostname()
	}
	if runes := []rune(label); len(runes) > 44 {
		label = string(runes[:44])
	}
	return speedNode{
		Label:   label,
		Kind:    "ookla",
		PingURL: base + "/latency.txt",
		DownURL: base + "/random4000x4000.jpg",
		UpURL:   base + "/upload.php",
	}, true
}

// discoverOoklaNodes fetches nearby ISP-matched speedtest servers over client.
func discoverOoklaNodes(ctx context.Context, client *http.Client, discoveryURL string) []speedNode {
	if discoveryURL == "" {
		return nil
	}
	reqCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, discoveryURL, nil)
	if err != nil {
		return nil
	}
	req.Header.Set("User-Agent", "KNet-SpeedTest/1.0")
	res, err := client.Do(req)
	if err != nil {
		return nil
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil
	}
	var raw []ooklaServerEntry
	if err := json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&raw); err != nil {
		return nil
	}
	seen := map[string]bool{}
	var httpNodes, httpsNodes []speedNode
	for _, entry := range raw {
		node, ok := parseOoklaServer(entry)
		if !ok || seen[node.UpURL] {
			continue
		}
		seen[node.UpURL] = true
		// Prefer plain HTTP nodes to avoid ARM64 TLS CPU bottlenecks during gigabit tests.
		if strings.HasPrefix(node.DownURL, "http://") {
			httpNodes = append(httpNodes, node)
		} else {
			httpsNodes = append(httpsNodes, node)
		}
	}
	return append(httpNodes, httpsNodes...)
}

// selectSpeedNodes discovers nearby Ookla HTTP nodes, probes the top candidates
// concurrently for lowest latency, and appends built-in fallbacks.
func selectSpeedNodes(ctx context.Context, client *http.Client, discoveryURL string) []speedNode {
	discovered := discoverOoklaNodes(ctx, client, discoveryURL)
	fallbacks := fallbackSpeedNodes()

	// Probe up to 5 discovered servers plus USTC fallback concurrently.
	probePool := make([]speedNode, 0, 6)
	for i := 0; i < len(discovered) && i < 5; i++ {
		probePool = append(probePool, discovered[i])
	}
	if len(fallbacks) > 0 {
		probePool = append(probePool, fallbacks[0])
	}

	type probed struct {
		node speedNode
		rtt  time.Duration
		ok   bool
	}
	results := make([]probed, len(probePool))
	var wg sync.WaitGroup
	for i, n := range probePool {
		wg.Go(func() {
			pCtx, cancel := context.WithTimeout(ctx, 2200*time.Millisecond)
			defer cancel()
			t0 := time.Now()
			req, err := http.NewRequestWithContext(pCtx, http.MethodGet, n.PingURL, nil)
			if err != nil {
				return
			}
			res, err := client.Do(req)
			if err != nil {
				return
			}
			_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 4<<10))
			res.Body.Close()
			if res.StatusCode >= 200 && res.StatusCode < 400 {
				results[i] = probed{node: n, rtt: time.Since(t0), ok: true}
			}
		})
	}
	wg.Wait()

	var fast []probed
	for _, r := range results {
		if r.ok {
			fast = append(fast, r)
		}
	}
	slices.SortFunc(fast, func(a, b probed) int {
		if a.rtt < b.rtt {
			return -1
		}
		if a.rtt > b.rtt {
			return 1
		}
		return 0
	})

	ordered := make([]speedNode, 0, len(fast)+len(fallbacks))
	seen := map[string]bool{}
	for _, r := range fast {
		if !seen[r.node.DownURL] {
			seen[r.node.DownURL] = true
			ordered = append(ordered, r.node)
		}
	}
	for _, fb := range fallbacks {
		if !seen[fb.DownURL] {
			seen[fb.DownURL] = true
			ordered = append(ordered, fb)
		}
	}
	return ordered
}

// speedPingNode times small requests on one kept-alive connection to measure idle RTT & jitter.
func speedPingNode(ctx context.Context, c *http.Client, pingURL string) (avg, jitter float64, err error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	var rtts []float64
	for i := range 7 {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, pingURL, nil)
		if err != nil {
			return 0, 0, err
		}
		t0 := time.Now()
		res, err := c.Do(req)
		if err != nil {
			return 0, 0, err
		}
		_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 4<<10))
		res.Body.Close()
		if res.StatusCode >= 400 {
			return 0, 0, errors.New(res.Status)
		}
		if i > 0 { // skip the first TCP/TLS handshake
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

// trimmedMeanMbps computes an asymmetric trimmed mean (drops bottom 20% slow
// dips and top 10% buffer-flush spikes) over post-ramp samples, matching
// mainstream broadband speedtest reporting.
func trimmedMeanMbps(samples []speedPoint, rampUpMs int64) (float64, bool) {
	vals := make([]float64, 0, len(samples))
	for _, s := range samples {
		if s.MS >= rampUpMs && s.Mbps > 0 {
			vals = append(vals, s.Mbps)
		}
	}
	if len(vals) < 4 {
		return 0, false
	}
	slices.Sort(vals)
	lo := len(vals) * 20 / 100
	hi := len(vals) - (len(vals) * 10 / 100)
	if hi <= lo {
		lo, hi = 0, len(vals)
	}
	var sum float64
	for _, v := range vals[lo:hi] {
		sum += v
	}
	return round1(sum / float64(hi-lo)), true
}

// measure runs conns copies of work for duration d with default ramp-up.
func measure(ctx context.Context, d time.Duration, conns int, work func(context.Context, *atomic.Int64) error, report func(speedPoint)) speedResult {
	return measureWithRamp(ctx, d, speedRampUp, conns, work, report)
}

// measureWithRamp runs conns workers concurrently for duration d and computes
// a steady-state trimmed mean after rampUp.
func measureWithRamp(ctx context.Context, d, rampUp time.Duration, conns int, work func(context.Context, *atomic.Int64) error, report func(speedPoint)) speedResult {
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
					case <-time.After(250 * time.Millisecond):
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
			if rampAt == 0 && now.Sub(start) >= rampUp {
				rampAt, rampBytes = now.Sub(start), n
			}
		}
	}
	res.bytes = count.Load()
	if tm, ok := trimmedMeanMbps(res.samples, rampUp.Milliseconds()); ok {
		res.mbps = tm
	} else {
		res.mbps = mbps(res.bytes-rampBytes, time.Since(start)-rampAt)
	}
	wg.Wait()
	if msg, ok := lastErr.Load().(string); ok {
		res.err = errors.New(msg)
	}
	return res
}

func speedNodeDownloader(c *http.Client, node speedNode) func(context.Context, *atomic.Int64) error {
	return func(ctx context.Context, count *atomic.Int64) error {
		u := node.DownURL
		if node.Kind == "ookla" {
			// Cache-busting query param expected by Ookla HTTP servers.
			u = fmt.Sprintf("%s?x=%d", node.DownURL, rand.Int64())
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		if err != nil {
			return err
		}
		if node.RangeSize > 1_000_000_000 {
			from := rand.Int64N(node.RangeSize - 1_000_000_000)
			req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", from, from+1_000_000_000))
		}
		res, err := c.Do(req)
		if err != nil {
			return err
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusPartialContent && res.StatusCode != http.StatusOK {
			return errors.New(res.Status)
		}
		buf := make([]byte, speedBufSize)
		for {
			n, err := res.Body.Read(buf)
			if n > 0 {
				count.Add(int64(n))
			}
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

func speedNodeUploader(c *http.Client, node speedNode) func(context.Context, *atomic.Int64) error {
	return func(ctx context.Context, count *atomic.Int64) error {
		const size = 16 << 20
		u := node.UpURL
		if node.Kind == "ookla" {
			u = fmt.Sprintf("%s?x=%d", node.UpURL, rand.Int64())
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, io.NopCloser(&zeroBody{left: size, count: count}))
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
