package server

// Which sites a device asked for, counted per slice of time. The DNS log only
// holds the last few hundred queries of the whole house; this keeps a week of
// counts in memory. Nothing of it is written to flash.

import (
	"bufio"
	"context"
	"net/http"
	"net/netip"
	"os"
	"os/exec"
	"sort"
	"strings"
	"sync"
	"time"

	"zteplus/internal/dnsguard"
	"zteplus/internal/model"
	"zteplus/internal/netcap"
	"zteplus/internal/util"
)

const (
	domFine      = 600  // seconds; slices of the last hours
	domCoarse    = 3600 // older ones are joined into hours
	domKeep      = 7 * 24 * time.Hour
	domSettle    = time.Minute // the DNS log knows the device for sure after the next scan
	domSlotRows  = 150
	domMaxRows   = 100_000
	domSlotShown = 24
	domShown     = 200
	domAddresses = 3000
)

type domRow struct {
	ID, Last uint32 // Last in unix seconds
	N, B     uint16 // queries, blocked ones among them
}

type domSlot struct {
	At, Secs       int64
	Queries, Block uint32
	Rows           []domRow
}

type domains struct {
	mu      sync.Mutex
	since   time.Time
	last    time.Time // newest log entry taken over
	pending []dnsguard.LogEntry
	tidied  int64 // hour of the last clean-up
	names   []string
	ids     map[string]uint32
	devs    map[string][]domSlot // by MAC, oldest slot first
	hosts   map[netip.Addr]string
	order   []netip.Addr
}

func (d *domains) feed(entries []dnsguard.LogEntry, now time.Time) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.since.IsZero() {
		d.since = now
	}
	newest := d.last
	for _, e := range entries {
		if !e.Time.After(d.last) || e.Time.After(now) {
			continue
		}
		if e.Time.After(newest) {
			newest = e.Time
		}
		d.pending = append(d.pending, e)
		for _, a := range e.Answers {
			if ip, err := netip.ParseAddr(a); err == nil {
				d.learn(ip.Unmap(), e.Domain)
			}
		}
	}
	d.last = newest
	n := 0
	for n < len(d.pending) && now.Sub(d.pending[n].Time) >= domSettle {
		if e := &d.pending[n]; e.DeviceMAC() != "" {
			d.count(strings.ToLower(e.DeviceMAC()), e.Domain, e.Action == "blocked" || e.Action == "blacklisted", e.Time.Unix())
		}
		n++
	}
	d.pending = append([]dnsguard.LogEntry(nil), d.pending[n:]...)
	if hour := now.Unix() / domCoarse; hour != d.tidied {
		d.tidied = hour
		d.tidy(now)
	}
}

func (d *domains) learn(ip netip.Addr, host string) {
	if d.hosts == nil {
		d.hosts = map[netip.Addr]string{}
	}
	if _, known := d.hosts[ip]; !known {
		if len(d.order) >= domAddresses {
			delete(d.hosts, d.order[0])
			d.order = d.order[1:]
		}
		d.order = append(d.order, ip)
	}
	d.hosts[ip] = strings.Clone(host)
}

func (d *domains) id(host string) uint32 {
	if d.ids == nil {
		d.ids = map[string]uint32{}
	}
	id, ok := d.ids[host]
	if !ok {
		host = strings.Clone(host)
		id = uint32(len(d.names))
		d.names = append(d.names, host)
		d.ids[host] = id
	}
	return id
}

func (d *domains) count(mac, host string, blocked bool, at int64) {
	if d.devs == nil {
		d.devs = map[string][]domSlot{}
	}
	slots, start := d.devs[mac], at-at%domFine
	if n := len(slots); n == 0 || slots[n-1].At+slots[n-1].Secs <= at {
		slots = append(slots, domSlot{At: start, Secs: domFine})
		d.devs[mac] = slots
	}
	s := &slots[len(slots)-1]
	if at < s.At {
		return // the clock went back
	}
	row := domRow{ID: d.id(host), Last: uint32(at), N: 1}
	if blocked {
		row.B = 1
	}
	s.Queries++
	s.Block += uint32(row.B)
	s.add(row)
}

func (s *domSlot) add(row domRow) {
	for i := range s.Rows {
		if r := &s.Rows[i]; r.ID == row.ID {
			r.N = uint16(min(int(r.N)+int(row.N), 65535))
			r.B = uint16(min(int(r.B)+int(row.B), 65535))
			r.Last = max(r.Last, row.Last)
			return
		}
	}
	if len(s.Rows) < domSlotRows {
		s.Rows = append(s.Rows, row)
	}
}

// tidy joins finished slices into hours, forgets what is too old and drops
// names nobody refers to any more.
func (d *domains) tidy(now time.Time) {
	fineFrom := now.Unix() - now.Unix()%domCoarse - domCoarse
	from, rows := now.Add(-domKeep).Unix(), 0
	for mac, slots := range d.devs {
		var out []domSlot
		for _, s := range slots {
			if s.At+s.Secs <= from {
				continue
			}
			if hour := s.At - s.At%domCoarse; s.Secs < domCoarse && hour < fineFrom {
				if n := len(out); n == 0 || out[n-1].At != hour || out[n-1].Secs != domCoarse {
					out = append(out, domSlot{At: hour, Secs: domCoarse})
				}
				h := &out[len(out)-1]
				h.Queries += s.Queries
				h.Block += s.Block
				for _, r := range s.Rows {
					h.add(r)
				}
				continue
			}
			out = append(out, s)
		}
		for i := range out {
			out[i].Rows = append([]domRow(nil), out[i].Rows...) // without spare room
			rows += len(out[i].Rows)
		}
		if len(out) == 0 {
			delete(d.devs, mac)
		} else {
			d.devs[mac] = out
		}
	}
	for rows > domMaxRows {
		oldest := int64(1<<62 - 1)
		for _, slots := range d.devs {
			oldest = min(oldest, slots[0].At)
		}
		for mac, slots := range d.devs {
			if slots[0].At > oldest {
				continue
			}
			rows -= len(slots[0].Rows)
			if d.devs[mac] = slots[1:]; len(slots) == 1 {
				delete(d.devs, mac)
			}
		}
		if len(d.devs) == 0 {
			break
		}
	}
	old := d.names
	d.names, d.ids = nil, nil
	for _, slots := range d.devs {
		for i := range slots {
			for j := range slots[i].Rows {
				r := &slots[i].Rows[j]
				r.ID = d.id(old[r.ID])
			}
		}
	}
}

func (d *domains) clear() {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.devs, d.names, d.ids, d.pending = nil, nil, nil, nil
	d.since = time.Now()
	d.last = d.since
}

type domRowView struct {
	Host    string `json:"h"`
	N       int    `json:"n"`
	Blocked int    `json:"b"`
	Last    int64  `json:"last"`
}

type domSlotView struct {
	At      int64        `json:"at"`
	Secs    int64        `json:"secs"`
	Queries uint32       `json:"queries"`
	Blocked uint32       `json:"blocked"`
	More    int          `json:"more"`
	Domains []domRowView `json:"domains"`
}

type domView struct {
	Since   int64         `json:"since"`
	Days    int           `json:"days"`
	Count   int           `json:"count"`
	Queries int           `json:"queries"`
	Blocked int           `json:"blocked"`
	Slots   []domSlotView `json:"slots"`
	Domains []domRowView  `json:"domains"`
}

func byCount(rows []domRowView, limit int) []domRowView {
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].N != rows[j].N {
			return rows[i].N > rows[j].N
		}
		return rows[i].Last > rows[j].Last
	})
	return rows[:min(len(rows), limit)]
}

func (d *domains) view(mac string, window time.Duration, now time.Time) domView {
	d.mu.Lock()
	defer d.mu.Unlock()
	out := domView{Since: d.since.UnixMilli(), Days: int(domKeep / (24 * time.Hour)), Slots: []domSlotView{}}
	from := now.Add(-window).Unix()
	total := map[uint32]*domRowView{}
	slots := d.devs[mac]
	for i := len(slots) - 1; i >= 0 && slots[i].At+slots[i].Secs > from; i-- {
		s := &slots[i]
		out.Queries += int(s.Queries)
		out.Blocked += int(s.Block)
		rows := make([]domRowView, len(s.Rows))
		for j, r := range s.Rows {
			rows[j] = domRowView{d.names[r.ID], int(r.N), int(r.B), int64(r.Last) * 1000}
			t := total[r.ID]
			if t == nil {
				t = &domRowView{Host: d.names[r.ID]}
				total[r.ID] = t
			}
			t.N += int(r.N)
			t.Blocked += int(r.B)
			t.Last = max(t.Last, int64(r.Last)*1000)
		}
		rows = byCount(rows, domSlotShown)
		out.Slots = append(out.Slots, domSlotView{s.At * 1000, s.Secs, s.Queries, s.Block, len(s.Rows) - len(rows), rows})
	}
	all := make([]domRowView, 0, len(total))
	for _, t := range total {
		all = append(all, *t)
	}
	out.Count = len(all)
	out.Domains = byCount(all, domShown)
	return out
}

func (s *Server) handleDevDomains(w http.ResponseWriter, r *http.Request) {
	mac, err := util.NormalizeMAC(r.PathValue("mac"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_device", "设备地址无效")
		return
	}
	window, ok := map[string]time.Duration{"1h": time.Hour, "6h": 6 * time.Hour, "": 24 * time.Hour, "24h": 24 * time.Hour, "7d": domKeep}[r.URL.Query().Get("window")]
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid_window", "时间范围无效")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, s.domains.view(strings.ToLower(mac), window, time.Now()))
}

type connView struct {
	Proto string `json:"proto"`
	State string `json:"state,omitempty"`
	IP    string `json:"ip"`
	Port  int    `json:"port"`
	Host  string `json:"host,omitempty"`
	Line  string `json:"line,omitempty"`
	Count int    `json:"count"`
}

// liveConnections lists what the device has open, equal targets joined.
func liveConnections(entries []netcap.ConntrackEntry, line func(reply netip.Addr) string, host func(netip.Addr) string) (out []connView, total int) {
	seen := map[connView]int{}
	out = []connView{}
	for _, e := range entries {
		dst, err := netip.ParseAddr(e.OrigDst)
		if err != nil || !dst.IsGlobalUnicast() || e.OrigDport == 53 || e.Proto != "tcp" && e.Proto != "udp" ||
			e.Proto == "tcp" && e.State != "ESTABLISHED" {
			continue
		}
		total++
		v := connView{Proto: e.Proto, State: e.State, IP: dst.Unmap().String(), Port: e.OrigDport}
		if reply, err := netip.ParseAddr(e.ReplyDst); err == nil && !dst.IsPrivate() {
			v.Line = line(reply)
		}
		if i, ok := seen[v]; ok {
			out[i].Count++
			continue
		}
		seen[v] = len(out)
		v.Host, v.Count = host(dst.Unmap()), 1
		out = append(out, v)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Count > out[j].Count })
	return out[:min(len(out), 100)], total
}

// neighbours6 lists the IPv6 addresses the router knows for a device.
func neighbours6(ctx context.Context, mac string) []string {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	raw, _ := exec.CommandContext(ctx, "ip", "-6", "neigh", "show", "dev", "br0").Output()
	var out []string
	for line := range strings.SplitSeq(string(raw), "\n") {
		if f := strings.Fields(line); len(f) > 2 && strings.Contains(strings.ToLower(line), " "+mac) {
			out = append(out, f[0])
		}
	}
	return out
}

func (s *Server) handleDevConnections(w http.ResponseWriter, r *http.Request) {
	mac, err := util.NormalizeMAC(r.PathValue("mac"))
	var dev *model.Device
	if err == nil {
		devices := s.be.Devices()
		for i := range devices {
			if devices[i].MAC == mac {
				dev = &devices[i]
			}
		}
	}
	if dev == nil {
		writeError(w, http.StatusNotFound, "device_not_found", "没有找到这台设备")
		return
	}
	want := map[netip.Addr]bool{}
	for _, ip := range append(neighbours6(r.Context(), strings.ToLower(mac)), dev.IP, dev.IPv6) {
		if a, err := netip.ParseAddr(ip); err == nil && a.IsGlobalUnicast() {
			want[a.Unmap()] = true
		}
	}
	f, err := os.Open("/proc/net/nf_conntrack")
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "connections_unavailable", "暂时读不到连接表")
		return
	}
	defer f.Close()
	var entries []netcap.ConntrackEntry
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := sc.Text()
		_, rest, _ := strings.Cut(line, "src=")
		src, _, _ := strings.Cut(rest, " ")
		if a, err := netip.ParseAddr(src); err != nil || !want[a.Unmap()] {
			continue
		}
		if e, ok := netcap.ParseConntrackLine(line); ok {
			entries = append(entries, e)
		}
	}
	byIP, byCarrier := map[netip.Addr]string{}, map[string]string{}
	s.metrics.mu.Lock()
	for id, l := range s.metrics.lines {
		if a, err := netip.ParseAddr(l.IPv4); err == nil {
			byIP[a] = id
		}
		if l.Carrier != "" {
			byCarrier[l.Carrier] = id
		}
	}
	s.metrics.mu.Unlock()
	s.domains.mu.Lock()
	list, total := liveConnections(entries, func(reply netip.Addr) string {
		if reply.Is4() {
			return byIP[reply]
		}
		return byCarrier[carrierOf(reply)]
	}, func(ip netip.Addr) string { return s.domains.hosts[ip] })
	s.domains.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"total": total, "connections": list})
}
