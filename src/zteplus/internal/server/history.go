package server

// The home timeline: samples that the console takes anyway are compared with
// each other, and what changed is kept in internal/nethistory.

import (
	"context"
	"net/http"
	"net/netip"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"zteplus/internal/model"
	"zteplus/internal/nethistory"
	"zteplus/internal/stewards"
	"zteplus/internal/util"
)

const (
	historyWriteCheck = 30 * time.Second
	clockPatience     = 10 * time.Minute
)

// The router boots with an old date until it has asked a time server.
var clockFloor = time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)

type history struct {
	store  *nethistory.Store
	alerts *stewards.HomeAlerts

	mu      sync.Mutex
	track   nethistory.Tracker
	started time.Time
	epoch   string
	opSeq   uint64
	alSeq   uint64
}

func (s *Server) openHistory() {
	h := &s.history
	h.store = nethistory.Open(filepath.Join(s.consoleDir(), "history"))
	if b, ok := s.be.(interface{ HomeAlerts() *stewards.HomeAlerts }); ok {
		h.alerts = b.HomeAlerts()
	}
	h.started = time.Now()
	up := time.Duration(s.be.Status().HostUptimeS) * time.Second
	e := nethistory.Event{Kind: "panel_start"}
	if up > 0 && up < clockPatience {
		e.Kind = "boot"
	} else {
		up = 0
	}
	h.mu.Lock()
	h.track.Note(h.started.Add(-up), nethistory.Urgent(e))
	h.mu.Unlock()
}

// runHistory writes to flash apart from the sampler, and once more at the end.
func (s *Server) runHistory(ctx context.Context) {
	t := time.NewTicker(historyWriteCheck)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			_ = s.history.store.Flush(time.Now())
			return
		case now := <-t.C:
			if s.history.store.Due(now) {
				if err := s.history.store.Flush(now); err != nil && s.log != nil {
					s.log.Printf("history: %v", err)
				}
			}
		}
	}
}

func (s *Server) sampleHistory(devices []model.Device, now time.Time) {
	s.sampleHome(context.Background(), devices, now)
}

func (s *Server) sampleHome(ctx context.Context, devices []model.Device, now time.Time) {
	st := s.be.Status()
	sample := nethistory.Sample{Reporting: map[string]bool{}}
	names := map[string]string{}
	if st.Mesh != nil {
		for _, n := range st.Mesh.Nodes {
			mac := strings.ToLower(n.MAC)
			if mac == "" {
				continue
			}
			names[mac] = n.Name
			sample.Nodes = append(sample.Nodes, nethistory.Node{MAC: mac, Name: n.Name, IP: n.IP, Online: n.Online})
		}
	}
	ssids := map[string]string{} // by client
	for _, rep := range s.ap.fresh(now) {
		sample.Reporting[rep.mac] = true
		byIface := map[string]string{}
		for _, v := range rep.ssids {
			byIface[v.Iface] = v.SSID
		}
		for mac, c := range rep.stations {
			ssids[mac] = byIface[c.Iface]
		}
	}
	for i := range devices {
		if d := &devices[i]; !d.Internal && !d.IsMeshNode && d.MAC != "" {
			sample.Devices = append(sample.Devices, historyDevice(d, names, ssids))
		}
	}
	s.metrics.mu.Lock()
	for _, l := range st.WAN.Interfaces {
		line := nethistory.Line{ID: l.ID, Label: l.Label, Up: l.Up, Unknown: !l.Up && l.State == lineUnknown}
		if m := s.metrics.lines[l.ID]; m != nil {
			line.Reach = m.reach
			if m.Up {
				line.IP = m.IPv4
			}
		}
		sample.Lines = append(sample.Lines, line)
	}
	var temp tempPoint
	if n := len(s.metrics.temps); n > 0 {
		temp = s.metrics.temps[n-1]
	}
	s.metrics.mu.Unlock()

	h := &s.history
	h.mu.Lock()
	defer h.mu.Unlock()
	h.track.Observe(sample, now)
	s.noteOperations(now)
	s.noteAlerts()
	valid := now.After(clockFloor) &&
		(h.store.Newest() <= now.Add(time.Minute).UnixMilli() || now.Sub(h.started) > clockPatience)
	events := h.track.Take(now, valid)
	h.store.Add(now, events...)
	if h.alerts != nil {
		// Keep private WAN renumbering in the timeline only.
		events = slices.DeleteFunc(events, func(e nethistory.Event) bool {
			if e.Kind != "wan_ip" {
				return false
			}
			from, _ := netip.ParseAddr(e.From)
			to, _ := netip.ParseAddr(e.To)
			return !publicIPv4(from) && !publicIPv4(to)
		})
		clockOK := st.Clock == nil || !st.Clock.Suspect && (!st.Clock.Clamped || st.Clock.SNTPOK)
		h.alerts.Observe(ctx, now, valid && clockOK, sample, events, temp.At, temp.C)
	}
}

func historyDevice(d *model.Device, nodes, ssids map[string]string) nethistory.Device {
	out := nethistory.Device{MAC: d.MAC, IP: d.IP, Online: d.Online, Uptime: d.UptimeSeconds}
	for _, name := range []string{d.Alias, d.Hostname, d.IP} {
		if out.Name = name; name != "" {
			break
		}
	}
	parent := strings.ToLower(d.MeshParentMAC)
	switch {
	case parent != "":
		out.AP, out.APName = parent, nodes[parent]
	case !d.BehindMesh:
		out.AP, out.APName = "router", "主路由"
	}
	switch {
	case d.ConnectionType == "wifi":
		out.Band, out.SSID = d.WiFiBand, ssids[strings.ToLower(d.MAC)]
		if d.Signal < 0 {
			out.Signal = d.Signal
		}
	case d.ConnectionType != "":
		out.Band = "wired"
	}
	return out
}

// noteOperations copies finished operations from the panel's own log. The caller holds h.mu.
func (s *Server) noteOperations(now time.Time) {
	be, ok := s.be.(timelineBackend)
	if !ok {
		return
	}
	page, err := be.TimelinePage(50, "")
	if err != nil {
		return
	}
	h := &s.history
	if page.Epoch != h.epoch {
		h.epoch, h.opSeq = page.Epoch, 0
	}
	last := h.opSeq
	for _, e := range page.Events {
		last = max(last, e.Seq)
		if e.Seq <= h.opSeq || e.Kind == "system.start" || e.Result == "pending" {
			continue
		}
		h.track.Note(now, nethistory.Event{Kind: "op", Op: e.Kind, Result: e.Result})
	}
	h.opSeq = last
}

// alertBackend hands out the host's fault and recovery transitions.
type alertBackend interface {
	AlertsAfter(seq uint64) ([]model.AlertRecord, uint64)
}

// alertTextLimit bounds the wording kept per alert, in bytes.
const alertTextLimit = 240

// noteAlerts copies faults and recoveries into the timeline, at the moment
// they happened. The caller holds h.mu.
func (s *Server) noteAlerts() {
	be, ok := s.be.(alertBackend)
	if !ok {
		return
	}
	h := &s.history
	records, last := be.AlertsAfter(h.alSeq)
	h.alSeq = last
	for _, r := range records {
		h.track.Note(r.At, historyAlert(r.Alert))
	}
}

func historyAlert(al model.Alert) nethistory.Event {
	e := nethistory.Event{Kind: "alert", Code: al.Code, Family: al.Kind, Object: al.Object, Level: al.Level, Text: al.Message}
	if al.Recovers != "" {
		// Keep the fault's own wording; the kind already says it ended.
		e.Kind, e.Code = "alert_clear", al.Recovers
		e.Text = strings.TrimPrefix(e.Text, "已恢复 · ")
	}
	if e.Family == "" {
		e.Family = e.Code
	}
	if len(e.Text) > alertTextLimit {
		cut := alertTextLimit
		for cut > 0 && !utf8.RuneStart(e.Text[cut]) {
			cut--
		}
		e.Text = e.Text[:cut] + "…"
	}
	return e
}

// noteOp records something the user did in the console.
func (s *Server) noteOp(e nethistory.Event) {
	h := &s.history
	if h.store == nil {
		return
	}
	e.Kind = "op"
	h.mu.Lock()
	h.track.Note(time.Now(), e)
	h.mu.Unlock()
}

// historyOps names the writes that belong into the timeline. Plugins, DNS
// switches and snapshots come from the panel's own log.
var historyOps = map[string]string{
	"POST /api/v1/firewall/port-forward": "port_forward",
	"POST /api/v1/dhcp/static":           "dhcp_static",
	"POST /api/v1/dualwan/config":        "exit_rules",
	"POST /api/v1/dualwan/pause":         "exit_pause",
	"POST /api/v1/adblock/enable":        "adblock_on",
	"POST /api/v1/adblock/disable":       "adblock_off",
	"POST /api/v1/adblock/pause":         "adblock_pause",
	"POST /api/v1/adblock/resume":        "adblock_resume",
	"POST /api/v1/wol/{id}/wake":         "wake",
}

type statusWriter struct {
	http.ResponseWriter
	code int
}

func (w *statusWriter) WriteHeader(code int) {
	if w.code == 0 {
		w.code = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (s *Server) serveNoted(op string, next http.HandlerFunc, w http.ResponseWriter, r *http.Request) {
	sw := &statusWriter{ResponseWriter: w}
	next(sw, r)
	if sw.code < 400 {
		s.noteOp(nethistory.Event{Op: op})
	}
}

// noteDevicePatch tells pausing and releasing apart from renaming, which is no event.
func (s *Server) noteDevicePatch(d model.Device, patch DevicePatch) {
	if patch.Paused == nil {
		return
	}
	op := "device_release"
	if *patch.Paused {
		op = "device_pause"
	}
	e := historyDevice(&d, nil, nil)
	s.noteOp(nethistory.Event{Op: op, MAC: e.MAC, Name: e.Name, IP: e.IP})
}

func (s *Server) handleHomeHistory(w http.ResponseWriter, r *http.Request) {
	if s.history.store == nil {
		writeError(w, http.StatusServiceUnavailable, "history_unavailable", "时光机还没有启动")
		return
	}
	q := r.URL.Query()
	num := func(key string, fallback int64) (int64, bool) {
		if q.Get(key) == "" {
			return fallback, true
		}
		n, err := strconv.ParseInt(q.Get(key), 10, 64)
		return n, err == nil && n >= 0
	}
	since, ok1 := num("since", 0)
	until, ok2 := num("until", time.Now().Add(time.Minute).UnixMilli())
	limit, ok3 := num("limit", nethistory.PageLimit)
	mac := q.Get("mac")
	if mac != "" {
		norm, err := util.NormalizeMAC(mac)
		if err != nil {
			ok1 = false
		}
		mac = norm
	}
	if !ok1 || !ok2 || !ok3 || limit > nethistory.PageLimit {
		writeError(w, http.StatusBadRequest, "invalid_history_query", "查询范围无效")
		return
	}
	page := s.history.store.Query(since, until, mac, int(limit))
	if page.Events == nil {
		page.Events = []nethistory.Event{}
	}
	writeJSON(w, http.StatusOK, page)
}
