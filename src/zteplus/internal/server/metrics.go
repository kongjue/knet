package server

// Readings for the console's overview and hardware pages: socket counters, CPU
// cores, chip temperature and how well each broadband line answers. All of it
// lives in memory and starts empty with the daemon.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	metricTick     = 5 * time.Second
	portBucket     = 5 * time.Minute
	portBuckets    = 288 // a day
	lineProbeEvery = time.Minute
	lineSlotLen    = 5 * time.Minute
	lineProbeTime  = 3 * time.Second
	lineHours      = 24
	portSpeedAge   = time.Minute
	proxyIdleEvery = 5 * time.Minute
	proxyProbeTime = 25 * time.Second
)

// lineProbes are pinged from each line and shown in the console.
var lineProbes = []struct{ id, label, host string }{
	{"apple", "Apple", "17.253.144.10"},
	{"cloudflare", "Cloudflare", "www.cloudflare.com"},
	{"google", "Google", "8.8.8.8"},
	{"github", "GitHub", "github.com"},
	{"openai", "OpenAI", "api.openai.com"},
}

// lineHome decides whether a line works: one TCP connect is enough. Not shown,
// because a lost foreign ping says nothing about the line itself.
var lineHome = []string{"www.baidu.com", "www.qq.com", "www.taobao.com"}

type portPoint struct {
	At    time.Time `json:"at"`
	RxBps int64     `json:"rx_bps"`
	TxBps int64     `json:"tx_bps"`
}

type tempPoint struct {
	At time.Time `json:"at"`
	C  float64   `json:"c"`
}

// portMetric counts from the router's side: rx is what the socket received.
type portMetric struct {
	Name    string      `json:"name"`
	Link    bool        `json:"link"`
	Speed   int         `json:"speed_mbps,omitempty"` // absent when the switch reports an unknown code
	RxBps   int64       `json:"rx_bps"`
	TxBps   int64       `json:"tx_bps"`
	Valid   bool        `json:"rates_valid"`
	Errors  uint64      `json:"errors"`
	History []portPoint `json:"history,omitempty"`
}

type lineProbe struct {
	ID        string  `json:"id"`
	Label     string  `json:"label"`
	Host      string  `json:"host"`
	LatencyMs float64 `json:"latency_ms,omitempty"`
	Lost      bool    `json:"lost"`
	Skipped   bool    `json:"skipped,omitempty"` // not sent: the line state is unknown
	Via       string  `json:"via,omitempty"`     // the proxy node a page was opened through; empty for a direct ping
}

type lineSlot struct {
	At      time.Time `json:"at"` // start of the slot
	Samples int       `json:"samples"`
	Offline int       `json:"offline"`
	PeakMs  float64   `json:"peak_ms,omitempty"`
}

type lineMetric struct {
	ID         string      `json:"id"`
	Label      string      `json:"label"`
	Iface      string      `json:"iface"`
	Up         bool        `json:"up"`
	State      string      `json:"state,omitempty"` // as status.wan.interfaces[].state
	IPv4       string      `json:"ipv4,omitempty"`
	Public     bool        `json:"public"`
	IPv6       string      `json:"ipv6,omitempty"`
	Carrier    string      `json:"carrier,omitempty"` // mobile | unicom | telecom, told by the IPv6 prefix
	Reconnects int         `json:"reconnects"`
	Slots      []lineSlot  `json:"slots"` // five minutes each; the console gets one per hour
	Probes     []lineProbe `json:"probes"`
	reach      *bool       // whether a home site answered last time
}

type socketCount struct{ rx, tx, errs uint64 }

type metrics struct {
	mu     sync.Mutex
	since  time.Time
	at     time.Time
	counts map[string]socketCount
	rates  map[string]portPoint
	sums   map[string]portPoint // bytes gathered in the open bucket
	open   time.Time
	past   map[string][]portPoint
	temps  []tempPoint // one per bucket, a day at most
	cores  []float64
	ticks  [][2]uint64
	lines  map[string]*lineMetric
	seen   time.Time // last time a console asked
	proxAt time.Time
	prox   map[string]lineProbe // sites that go through the proxy plugin

	speedMu sync.Mutex
	speedAt time.Time
	speeds  map[string]int
}

func (s *Server) runMetrics(ctx context.Context) {
	m := &s.metrics
	m.mu.Lock()
	m.since = time.Now()
	m.mu.Unlock()
	go func() {
		t := time.NewTicker(lineProbeEvery)
		defer t.Stop()
		for {
			s.probeLines(ctx)
			s.probeProxy(ctx)
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	}()
	t := time.NewTicker(metricTick)
	defer t.Stop()
	for {
		dev, _ := os.ReadFile("/proc/net/dev")
		stat, _ := os.ReadFile("/proc/stat")
		if now := time.Now(); now.After(clockFloor) {
			m.addTemp(func() float64 { raw, _ := os.ReadFile("/proc/tempsensor"); return parseTemp(raw) }, now)
		}
		m.sample(parseSockets(dev), parseCores(stat), time.Now())
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// parseSockets reads the eth lines of /proc/net/dev.
func parseSockets(raw []byte) map[string]socketCount {
	out := map[string]socketCount{}
	sc := bufio.NewScanner(bytes.NewReader(raw))
	for sc.Scan() {
		name, rest, ok := strings.Cut(strings.TrimSpace(sc.Text()), ":")
		f := strings.Fields(rest)
		if !ok || !strings.HasPrefix(name, "eth") || len(f) < 11 {
			continue
		}
		n := func(i int) uint64 { v, _ := strconv.ParseUint(f[i], 10, 64); return v }
		out[name] = socketCount{rx: n(0), tx: n(8), errs: n(2) + n(10)}
	}
	return out
}

// parseCores returns busy and total ticks per core from /proc/stat.
func parseCores(raw []byte) [][2]uint64 {
	var out [][2]uint64
	for line := range strings.SplitSeq(string(raw), "\n") {
		f := strings.Fields(line)
		if len(f) < 6 || !strings.HasPrefix(f[0], "cpu") || f[0] == "cpu" {
			continue
		}
		var busy, total uint64
		for i, v := range f[1:min(len(f), 9)] {
			n, _ := strconv.ParseUint(v, 10, 64)
			total += n
			if i != 3 && i != 4 { // idle, iowait
				busy += n
			}
		}
		out = append(out, [2]uint64{busy, total})
	}
	return out
}

func (m *metrics) sample(counts map[string]socketCount, ticks [][2]uint64, now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(ticks) == len(m.ticks) {
		cores := make([]float64, len(ticks))
		for i, t := range ticks {
			if d := t[1] - m.ticks[i][1]; t[1] > m.ticks[i][1] && t[0] >= m.ticks[i][0] {
				cores[i] = round1(float64(t[0]-m.ticks[i][0]) * 100 / float64(d))
			}
		}
		m.cores = cores
	}
	m.ticks = ticks

	bucket := now.Truncate(portBucket)
	if m.past == nil {
		m.past, m.sums, m.open = map[string][]portPoint{}, map[string]portPoint{}, now
	} else if !bucket.Equal(m.open.Truncate(portBucket)) {
		if secs := now.Sub(m.open).Seconds(); secs > 0 {
			for name, b := range m.sums {
				p := portPoint{At: m.open, RxBps: int64(float64(b.RxBps) * 8 / secs), TxBps: int64(float64(b.TxBps) * 8 / secs)}
				list := append(m.past[name], p)
				m.past[name] = list[max(0, len(list)-portBuckets):]
			}
		}
		m.sums, m.open = map[string]portPoint{}, now
	}
	rates := map[string]portPoint{}
	dt := now.Sub(m.at).Seconds()
	for name, c := range counts {
		old, ok := m.counts[name]
		if !ok || dt < 1 || dt > 30 || c.rx < old.rx || c.tx < old.tx {
			continue
		}
		rx, tx := c.rx-old.rx, c.tx-old.tx
		rates[name] = portPoint{At: now, RxBps: int64(float64(rx) * 8 / dt), TxBps: int64(float64(tx) * 8 / dt)}
		sum := m.sums[name]
		sum.RxBps += int64(rx)
		sum.TxBps += int64(tx)
		m.sums[name] = sum
	}
	m.rates, m.counts, m.at = rates, counts, now
}

// portHistory is called with mu held. Never append into the settled series.
func (m *metrics) portHistory(name string, includeOpen bool) []portPoint {
	past := m.past[name]
	b, ok := m.sums[name]
	secs := m.at.Sub(m.open).Seconds()
	if !includeOpen || !ok || secs <= 0 || (len(past) > 0 && !m.open.After(past[len(past)-1].At)) {
		return past
	}
	return append(past[:len(past):len(past)], portPoint{At: m.open, RxBps: int64(float64(b.RxBps) * 8 / secs), TxBps: int64(float64(b.TxBps) * 8 / secs)})
}

// addTemp reads the chip sensor once per bucket.
func (m *metrics) addTemp(read func() float64, now time.Time) {
	m.mu.Lock()
	n := len(m.temps)
	due := n == 0 || !m.temps[n-1].At.Truncate(portBucket).Equal(now.Truncate(portBucket))
	m.mu.Unlock()
	if !due {
		return
	}
	c := read()
	if c <= 0 {
		return
	}
	m.mu.Lock()
	m.temps = append(m.temps, tempPoint{At: now, C: c})
	m.temps = m.temps[max(0, len(m.temps)-portBuckets):]
	m.mu.Unlock()
}

func carrierOf(ip netip.Addr) string {
	if !ip.Is6() {
		return ""
	}
	b := ip.As16()
	switch {
	case b[0] == 0x24 && b[1] == 0x09:
		return "mobile"
	case b[0] == 0x24 && b[1] == 0x08:
		return "unicom"
	case b[0] == 0x24 && b[1] == 0x0e:
		return "telecom"
	}
	return ""
}

func interfaceIPv6(name string) netip.Addr {
	ifc, err := net.InterfaceByName(name)
	if err != nil {
		return netip.Addr{}
	}
	addrs, _ := ifc.Addrs()
	for _, a := range addrs {
		if p, err := netip.ParsePrefix(a.String()); err == nil && p.Addr().Is6() && p.Addr().IsGlobalUnicast() && !p.Addr().IsPrivate() {
			return p.Addr()
		}
	}
	return netip.Addr{}
}

// pingTime sends an ICMP echo out of the line, and a second one if the first is lost.
func pingTime(ctx context.Context, iface, host string, id int) (float64, bool) {
	ctx, cancel := context.WithTimeout(ctx, lineProbeTime)
	defer cancel()
	ips, err := net.DefaultResolver.LookupIP(ctx, "ip4", host)
	if err != nil || len(ips) == 0 {
		return 0, false
	}
	conn, err := (&net.ListenConfig{Control: boundDialer(iface, lineProbeTime).Control}).ListenPacket(ctx, "ip4:icmp", "0.0.0.0")
	if err != nil {
		return 0, false
	}
	defer conn.Close()
	for seq := range 2 {
		msg := echoRequest(uint16(time.Now().UnixNano())<<3|uint16(id), uint16(seq))
		t0 := time.Now()
		if _, err := conn.WriteTo(msg, &net.IPAddr{IP: ips[0]}); err != nil {
			return 0, false
		}
		_ = conn.SetReadDeadline(t0.Add(lineProbeTime / 3))
		buf := make([]byte, 256)
		for {
			n, from, err := conn.ReadFrom(buf)
			if err != nil {
				break
			}
			a, ok := from.(*net.IPAddr)
			if ok && a.IP.Equal(ips[0]) && n >= 8 && buf[0] == 0 && bytes.Equal(buf[4:8], msg[4:8]) {
				return round1(float64(time.Since(t0).Microseconds()) / 1000), true
			}
		}
	}
	return 0, false
}

func echoRequest(id, seq uint16) []byte {
	b := make([]byte, 40)
	b[0] = 8
	binary.BigEndian.PutUint16(b[4:], id)
	binary.BigEndian.PutUint16(b[6:], seq)
	sum := uint32(0)
	for i := 0; i < len(b); i += 2 {
		sum += uint32(binary.BigEndian.Uint16(b[i:]))
	}
	sum = sum>>16 + sum&0xffff
	sum += sum >> 16
	binary.BigEndian.PutUint16(b[2:], ^uint16(sum))
	return b
}

func connectTime(ctx context.Context, iface, host string) (float64, bool) {
	ctx, cancel := context.WithTimeout(ctx, lineProbeTime)
	defer cancel()
	ips, err := net.DefaultResolver.LookupIP(ctx, "ip4", host)
	if err != nil || len(ips) == 0 {
		return 0, false
	}
	t0 := time.Now()
	conn, err := boundDialer(iface, lineProbeTime).DialContext(ctx, "tcp4", net.JoinHostPort(ips[0].String(), "443"))
	if err != nil {
		return 0, false
	}
	ms := round1(float64(time.Since(t0).Microseconds()) / 1000)
	conn.Close()
	return ms, true
}

func (s *Server) probeLines(ctx context.Context) {
	for _, line := range s.be.Status().WAN.Interfaces {
		unknown := !line.Up && line.State == lineUnknown
		probes := make([]lineProbe, len(lineProbes))
		var wg sync.WaitGroup
		for i, p := range lineProbes {
			wg.Go(func() {
				ms, ok := 0.0, false
				if line.Up {
					ms, ok = pingTime(ctx, line.Iface, p.host, i)
				}
				// A line whose state could not be read is not probed, and
				// that is not a loss.
				probes[i] = lineProbe{ID: p.id, Label: p.label, Host: p.host, LatencyMs: ms, Lost: !ok && !unknown, Skipped: unknown}
			})
		}
		home := make([]float64, len(lineHome))
		for i, host := range lineHome {
			wg.Go(func() {
				if line.Up {
					home[i], _ = connectTime(ctx, line.Iface, host)
				}
			})
		}
		wg.Wait()
		if ctx.Err() != nil {
			return
		}
		best := 0.0
		for _, ms := range home {
			if ms > 0 && (best == 0 || ms < best) {
				best = ms
			}
		}
		next := lineMetric{ID: line.ID, Label: line.Label, Iface: line.Iface, Up: line.Up, State: line.State, Probes: probes}
		if ip := interfaceIPv4(line.Iface); ip.IsValid() {
			next.IPv4, next.Public = ip.String(), publicIPv4(ip)
		}
		if ip := interfaceIPv6(line.Iface); ip.IsValid() {
			next.IPv6, next.Carrier = ip.String(), carrierOf(ip)
		}
		reach := best > 0
		next.reach = &reach
		s.metrics.addLine(next, best, time.Now())
	}
}

// probeProxy asks the proxy plugin how long the sites it proxies take to open.
// The traffic is on the user's subscription, so it slows down when nobody looks.
func (s *Server) probeProxy(ctx context.Context) {
	m := &s.metrics
	m.mu.Lock()
	due := time.Since(m.seen) < 2*lineProbeEvery || time.Since(m.proxAt) >= proxyIdleEvery
	m.mu.Unlock()
	b, ok := s.be.(rpkgBackend)
	if !due || !ok {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, proxyProbeTime)
	defer cancel()
	var next map[string]lineProbe
	if p, ok := activeProxy(proxyProviders(b, b.RPKGList())); ok {
		next = p.latency(ctx)
	}
	m.mu.Lock()
	m.prox, m.proxAt = next, time.Now()
	m.mu.Unlock()
}

// withProxy replaces the direct ping of sites that are opened through the proxy.
func withProxy(direct []lineProbe, prox map[string]lineProbe) []lineProbe {
	out := slices.Clone(direct)
	for i, p := range out {
		if v, ok := prox[p.ID]; ok {
			out[i].LatencyMs, out[i].Lost, out[i].Via = v.LatencyMs, v.Lost, v.Via
		}
	}
	return out
}

// lineUnknown is the state the monitor reports when it could not read a line.
const lineUnknown = "unknown"

// addLine records one round; best is the fastest home answer, 0 when none came.
// A round with an unknown line state adds no sample: the hour stays grey
// instead of counting as offline.
func (m *metrics) addLine(next lineMetric, best float64, now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.lines == nil {
		m.lines = map[string]*lineMetric{}
	}
	if old := m.lines[next.ID]; old != nil {
		next.Slots, next.Reconnects = old.Slots, old.Reconnects
		// Leaving an unknown state is not a reconnect.
		if next.Up && (!old.Up && old.State != lineUnknown || old.IPv4 != "" && next.IPv4 != "" && old.IPv4 != next.IPv4) {
			next.Reconnects++
		}
	}
	if !next.Up && next.State == lineUnknown {
		m.lines[next.ID] = &next
		return
	}
	at := now.Truncate(lineSlotLen)
	if n := len(next.Slots); n == 0 || !next.Slots[n-1].At.Equal(at) {
		next.Slots = append(next.Slots, lineSlot{At: at})
	}
	next.Slots = slices.DeleteFunc(next.Slots, func(s lineSlot) bool { return at.Sub(s.At) >= lineHours*time.Hour })
	slot := &next.Slots[len(next.Slots)-1]
	slot.Samples++
	if best == 0 {
		slot.Offline++
	}
	slot.PeakMs = max(slot.PeakMs, best)
	m.lines[next.ID] = &next
}

// hourSlots returns one slot per hour of the last day, oldest first. Hours
// nobody sampled stay empty.
func hourSlots(in []lineSlot, now time.Time) []lineSlot {
	end := now.Truncate(time.Hour)
	out := make([]lineSlot, lineHours)
	for i := range out {
		out[i].At = end.Add(time.Duration(i-lineHours+1) * time.Hour)
	}
	for _, s := range in {
		i := lineHours - 1 - int(end.Sub(s.At.Truncate(time.Hour))/time.Hour)
		if i < 0 || i >= lineHours {
			continue
		}
		o := &out[i]
		o.Samples += s.Samples
		o.Offline += s.Offline
		o.PeakMs = max(o.PeakMs, s.PeakMs)
	}
	return out
}

// parseTemp reads "temper value: 70" from the chip's sensor file.
func parseTemp(raw []byte) float64 {
	_, rest, ok := strings.Cut(string(raw), "temper value:")
	if f := strings.Fields(rest); ok && len(f) > 0 {
		if v, err := strconv.ParseFloat(f[0], 64); err == nil && v > 0 && v < 150 {
			return v
		}
	}
	return 0
}

// parsePortLink reads switchtst -gplinkstatus. Code 4 is 2.5G; the others have
// not been seen on this router and stay unnamed.
func parsePortLink(raw []byte) int {
	for line := range strings.SplitSeq(string(raw), "\n") {
		if k, v, ok := strings.Cut(line, "="); ok && strings.TrimSpace(k) == "speed" && strings.TrimSpace(v) == "4" {
			return 2500
		}
	}
	return 0
}

// portSpeeds asks the switch at most once a minute, and only while the page is open.
func (m *metrics) portSpeeds(ctx context.Context, names []string) map[string]int {
	m.speedMu.Lock()
	defer m.speedMu.Unlock()
	if m.speeds != nil && time.Since(m.speedAt) < portSpeedAge {
		return m.speeds
	}
	out := map[string]int{}
	for _, name := range names {
		c, cancel := context.WithTimeout(ctx, time.Second)
		raw, err := exec.CommandContext(c, "/bin/switchtst", "-gplinkstatus", strings.TrimPrefix(name, "eth")).Output()
		cancel()
		if err == nil {
			out[name] = parsePortLink(raw)
		}
	}
	if ctx.Err() == nil {
		m.speeds, m.speedAt = out, time.Now()
	}
	return out
}

func (s *Server) handleMetrics(w http.ResponseWriter, r *http.Request) {
	m := &s.metrics
	hw := s.be.Hardware()
	ports := make([]portMetric, 0, len(hw.Ports))
	var names []string
	for _, p := range hw.Ports {
		state, _ := os.ReadFile("/sys/class/net/" + p.Name + "/carrier")
		up := strings.TrimSpace(string(state)) == "1"
		ports = append(ports, portMetric{Name: p.Name, Link: up})
		if up {
			names = append(names, p.Name)
		}
	}
	speeds := m.portSpeeds(r.Context(), names)
	temp, _ := os.ReadFile("/proc/tempsensor")
	load := []float64{}
	if raw, err := os.ReadFile("/proc/loadavg"); err == nil {
		for _, f := range strings.Fields(string(raw))[:3] {
			v, _ := strconv.ParseFloat(f, 64)
			load = append(load, v)
		}
	}

	status := s.be.Status()
	m.mu.Lock()
	m.seen = time.Now()
	for i := range ports {
		p := &ports[i]
		if p.Link {
			p.Speed = speeds[p.Name]
		}
		rate, ok := m.rates[p.Name]
		p.RxBps, p.TxBps, p.Valid = rate.RxBps, rate.TxBps, ok
		p.Errors = m.counts[p.Name].errs
		if r.URL.Query().Get("history") == "1" {
			p.History = m.portHistory(p.Name, r.URL.Query().Get("open_bucket") == "1")
		}
	}
	lines := []*lineMetric{}
	for _, l := range status.WAN.Interfaces {
		if v := m.lines[l.ID]; v != nil {
			shown := *v
			shown.Slots = hourSlots(v.Slots, time.Now())
			shown.Probes = withProxy(v.Probes, m.prox)
			lines = append(lines, &shown)
		}
	}
	out := map[string]any{"since": m.since, "cores": m.cores, "load": load, "ports": ports, "lines": lines}
	if t := parseTemp(temp); t > 0 {
		out["temp_c"] = t
	}
	if r.URL.Query().Get("history") == "1" {
		out["temps"] = m.temps
	}
	b, err := json.Marshal(out) // while the lock keeps the lists still
	m.mu.Unlock()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "metrics", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, json.RawMessage(b))
}
