package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"zteplus/internal/model"
	"zteplus/internal/nethistory"
)

type historyStub struct {
	timelineStub
	status model.Status
}

func (b *historyStub) Status() model.Status { return b.status }

func TestHomeHistorySampling(t *testing.T) {
	const phone, ap = "02:00:00:00:00:01", "02:00:00:00:0a:00"
	be := &historyStub{status: model.Status{HostUptimeS: 30, Mesh: &model.MeshTopology{Nodes: []model.MeshNode{{MAC: ap, Name: "Sub", Online: true}}}}}
	be.status.WAN.Interfaces = []model.WANInterfaceStatus{{ID: "wan1", Label: "WAN1", Up: true}}
	s := New(be, Config{})
	s.history.store = nethistory.Open(t.TempDir())
	start := time.Now()
	report := "@iw\nphy#0\n\tInterface wlan4\n\t\tssid Home\n\t\tchannel 44 (5220 MHz), width: 160 MHz\n@wlan4\nStation " + phone + " (on wlan4)\n\tsignal:  \t-51 dBm\n"
	for i := range 6 {
		now := start.Add(time.Duration(i) * 10 * time.Second)
		var devs []model.Device
		if i > 0 {
			s.ap.add(ap, "192.0.2.3", report, now)
			devs = []model.Device{{MAC: phone, IP: "192.0.2.10", Hostname: "Phone"}}
			s.ap.apply(devs, now)
		}
		be.status.WAN.Interfaces[0].Up = i < 3
		s.sampleHistory(devs, now)
	}
	be.log.Append("plugin.install", "pending")
	be.log.Append("plugin.install", "success")
	s.sampleHistory(nil, start.Add(time.Minute))
	got := map[string]nethistory.Event{}
	for _, e := range s.history.store.Query(0, start.Add(time.Hour).UnixMilli(), "", 100).Events {
		got[e.Kind] = e
	}
	if e := got["online"]; e.AP != ap || e.APName != "Sub" || e.SSID != "Home" || e.Signal != -51 || e.Name != "Phone" {
		t.Errorf("online: %+v", e)
	}
	if got["wan_down"].Line != "wan1" || got["op"].Op != "plugin.install" || len(got) != 3 {
		t.Errorf("events: %+v", got)
	}
}

func TestHomeHistoryStartEvent(t *testing.T) {
	be := &historyStub{status: model.Status{HostUptimeS: 30}}
	s := New(be, Config{DevMock: true})
	t.Setenv("TMPDIR", t.TempDir())
	s.openHistory()
	s.sampleHistory(nil, time.Now())
	ev := s.history.store.Query(0, time.Now().UnixMilli(), "", 10).Events
	if len(ev) != 1 || ev[0].Kind != "boot" || time.Since(time.UnixMilli(ev[0].TS)) < 29*time.Second {
		t.Fatalf("%+v", ev)
	}
	be.status.HostUptimeS = 90000
	s = New(be, Config{DevMock: true})
	s.openHistory()
	s.sampleHistory(nil, time.Now())
	if ev := s.history.store.Query(0, time.Now().UnixMilli(), "", 10).Events; ev[0].Kind != "panel_start" {
		t.Fatalf("%+v", ev)
	}
}

func TestHomeHistoryOperations(t *testing.T) {
	s := New(&historyStub{}, Config{})
	s.history.store = nethistory.Open(t.TempDir())
	mux := http.NewServeMux()
	code := 200
	mux.HandleFunc("POST /api/v1/wol/{id}/wake", func(w http.ResponseWriter, r *http.Request) {
		s.serveNoted(historyOps[r.Pattern], func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(code) }, w, r)
	})
	for _, code = range []int{200, 400} {
		mux.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("POST", "/api/v1/wol/x/wake", nil))
	}
	paused := true
	s.noteDevicePatch(model.Device{MAC: "02:00:00:00:00:01", Alias: "TV"}, DevicePatch{Paused: &paused})
	s.noteDevicePatch(model.Device{MAC: "02:00:00:00:00:01"}, DevicePatch{})
	s.sampleHistory(nil, time.Now())
	ev := s.history.store.Query(0, time.Now().UnixMilli(), "", 10).Events
	if len(ev) != 2 || ev[0].Op != "device_pause" || ev[0].Name != "TV" || ev[1].Op != "wake" {
		t.Fatalf("%+v", ev)
	}
}

type alertHistoryStub struct {
	historyStub
	records []model.AlertRecord
}

func (b *alertHistoryStub) AlertsAfter(seq uint64) ([]model.AlertRecord, uint64) {
	var out []model.AlertRecord
	last := seq
	for _, r := range b.records {
		if r.Seq > seq {
			out = append(out, r)
		}
		last = max(last, r.Seq)
	}
	return out, last
}

// Faults and recoveries reach the time machine with their codes. One that
// was raised while the clock was wrong waits until the clock is valid, and
// its time is measured back from then on the monotonic clock. The wall
// stamp on the alert itself is never used.
func TestHomeHistoryAlerts(t *testing.T) {
	be := &alertHistoryStub{}
	s := New(be, Config{})
	s.history.store = nethistory.Open(t.TempDir())
	raised := time.Now()
	be.records = []model.AlertRecord{
		{Seq: 1, At: raised, Alert: model.Alert{Code: "adblock_feed_error", Kind: "feed_error", Object: "adblock", Level: "warn", Message: "过滤列表更新失败", Time: time.Unix(1, 0)}},
		{Seq: 2, At: raised.Add(time.Second), Alert: model.Alert{Code: "adblock_feed_error_recovered", Kind: "feed_error", Object: "adblock", Recovers: "adblock_feed_error", Level: "info", Message: "已恢复 · 过滤列表更新失败"}},
		{Seq: 3, At: raised.Add(2 * time.Second), Alert: model.Alert{Code: "dataplane", Level: "warn", Message: strings.Repeat("长", 200)}},
	}
	// The router booted with an old date: nothing may be stored yet.
	wrong := raised.Add(-50 * 365 * 24 * time.Hour) // keeps the monotonic reading
	s.sampleHistory(nil, wrong)
	if ev := s.history.store.Query(0, raised.Add(100*time.Hour).UnixMilli(), "", 100).Events; len(ev) != 0 {
		t.Fatalf("stored before the clock was valid: %+v", ev)
	}
	// The clock is corrected.
	fixed := raised.Add(5 * time.Second)
	s.sampleHistory(nil, fixed)
	ev := s.history.store.Query(0, fixed.Add(time.Hour).UnixMilli(), "", 100).Events
	if len(ev) != 3 {
		t.Fatalf("want 3 alert events, got %+v", ev)
	}
	byKind := map[string]nethistory.Event{}
	for _, e := range ev {
		byKind[e.Kind+":"+e.Code] = e
	}
	fault, clear := byKind["alert:adblock_feed_error"], byKind["alert_clear:adblock_feed_error"]
	if fault.Family != "feed_error" || fault.Object != "adblock" || fault.Level != "warn" || clear.Object != "adblock" {
		t.Fatalf("fault %+v clear %+v", fault, clear)
	}
	if want := raised.UnixMilli(); fault.TS < want-1000 || fault.TS > want+1000 {
		t.Fatalf("fault time %d, want about %d", fault.TS, want)
	}
	if clear.TS <= fault.TS {
		t.Fatal("recovery must come after its fault")
	}
	if e := byKind["alert:dataplane"]; e.Family != "dataplane" || len(e.Text) > alertTextLimit+len("…") || !utf8.ValidString(e.Text) {
		t.Fatalf("one-off: %+v", e)
	}
	// Nothing is copied twice.
	s.sampleHistory(nil, fixed.Add(time.Minute))
	if n := len(s.history.store.Query(0, fixed.Add(time.Hour).UnixMilli(), "", 100).Events); n != 3 {
		t.Fatalf("copied again: %d", n)
	}
}
