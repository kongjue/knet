package stewards

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"zteplus/internal/config"
	"zteplus/internal/nethistory"
)

type alertFixture struct {
	*HomeAlerts
	now    time.Time
	sample nethistory.Sample
	bodies chan string
}

func newAlerts(t *testing.T) *alertFixture {
	t.Helper()
	f := &alertFixture{now: time.Date(2026, 12, 28, 4, 0, 0, 0, time.UTC), bodies: make(chan string, 16)}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		f.bodies <- string(data)
	}))
	t.Cleanup(srv.Close)
	cfg := config.Default().Notifications
	cfg.Webhook = config.ChannelConfig{Enabled: true, URL: srv.URL}
	f.HomeAlerts = NewHomeAlerts(NewCenter(cfg, srv.Client(), Endpoints{}, func() time.Time { return f.now }))
	return f
}

func (f *alertFixture) step(t *testing.T, seconds int, ev ...nethistory.Event) {
	t.Helper()
	f.now = f.now.Add(time.Duration(seconds) * time.Second)
	for i := range ev {
		ev[i].TS = f.now.UnixMilli()
	}
	f.Observe(t.Context(), f.now, true, f.sample, ev, time.Time{}, 0)
	f.wait(t)
}

func (f *alertFixture) wait(t *testing.T) {
	t.Helper()
	if f.finished != nil {
		select {
		case retry := <-f.finished:
			f.finished = nil
			if retry != nil {
				f.retries = append(f.retries, retry)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("delivery timed out")
		}
	}
}

func (f *alertFixture) check(t *testing.T, texts ...string) {
	t.Helper()
	if len(texts) == 0 {
		if len(f.bodies) > 0 {
			t.Fatalf("unexpected delivery %s", <-f.bodies)
		}
		return
	}
	if len(f.bodies) != 1 {
		t.Fatalf("expected one delivery, got %d", len(f.bodies))
	}
	body := <-f.bodies
	for _, s := range texts {
		if !strings.Contains(body, s) {
			t.Fatalf("missing %q: %s", s, body)
		}
	}
}

func TestHomeAlertsDebounce(t *testing.T) {
	f := newAlerts(t)
	down, up := nethistory.Event{Kind: "wan_down", Line: "a"}, nethistory.Event{Kind: "wan_up", Line: "a"}
	f.step(t, 0, down)
	f.step(t, 59, up)
	f.step(t, 5, down)
	f.step(t, 59)
	f.check(t)
	f.step(t, 1)
	f.check(t, "断开 1 分钟")
	f.step(t, 20, up)
	f.check(t, "恢复", "1 分 20 秒")
	f.step(t, 0, nethistory.Event{Kind: "ap_offline", AP: "sub"})
	f.step(t, 179)
	f.check(t)
	f.step(t, 1)
	f.check(t, "子路由", "3 分钟")
	f.step(t, 21, nethistory.Event{Kind: "ap_online", AP: "sub"})
	f.check(t, "恢复", "3 分 21 秒")
}

func TestHomeAlertsDualWAN(t *testing.T) {
	f := newAlerts(t)
	f.sample.Lines = []nethistory.Line{{ID: "a"}, {ID: "b"}}
	f.step(t, 0, nethistory.Event{Kind: "wan_cut", Line: "a", Name: "WAN1"}, nethistory.Event{Kind: "wan_down", Line: "b", Name: "WAN2"})
	f.step(t, 90)
	f.sample.Lines[0].Up = true
	f.step(t, 10)
	f.check(t)
	f.sample.Lines[1].Up = true
	f.step(t, 10, nethistory.Event{Kind: "wan_reach", Line: "a"}, nethistory.Event{Kind: "wan_up", Line: "b"})
	f.check(t, "WAN1 已恢复", "WAN2 已恢复", "1 分 50 秒")
}

func TestHomeAlertsQuietHours(t *testing.T) {
	f := newAlerts(t)
	f.now = time.Date(2026, 12, 28, 15, 0, 0, 0, time.UTC)
	f.step(t, 0, nethistory.Event{Kind: "ap_offline"}, nethistory.Event{Kind: "wan_down"})
	f.step(t, 180)
	f.check(t, "宽带 已断开")
	f.step(t, 20, nethistory.Event{Kind: "ap_online"}, nethistory.Event{Kind: "wan_up"})
	f.step(t, 1, nethistory.Event{Kind: "online", MAC: "02:00:00:00:01:01", Name: "Pad"})
	f.check(t, "Pad")
	f.step(t, 9*3600-202)
	f.check(t)
	f.step(t, 1)
	f.check(t, "子路由 已恢复", "宽带 已恢复")
}

func TestHomeAlertsBaselinePrivacyAndRestart(t *testing.T) {
	f := newAlerts(t)
	const old = "02:00:00:00:00:01"
	const current = "02:00:00:00:00:02"
	const newMAC = "02:00:00:00:00:03"
	f.Remember(old)
	f.sample.Devices = []nethistory.Device{{MAC: current}}
	online := func(mac, name string) nethistory.Event {
		return nethistory.Event{Kind: "online", MAC: mac, Name: name, IP: "198.51.100.8"}
	}
	f.step(t, 0)
	f.step(t, 5, online(old, "old"), online(current, "current"))
	f.check(t)
	f.step(t, 10, online(newMAC, "Phone"), online("02:00:00:00:00:04", "198.51.100.8"))
	d := f.center.History(1)[0]
	if len(d.Devices) != 2 || d.Devices[0].MAC != newMAC {
		t.Fatalf("local device links: %+v", d)
	}
	body := <-f.bodies
	if strings.Contains(body, "02:00") || strings.Contains(body, "198.51") || !strings.Contains(body, "私有地址") || !strings.Contains(body, "Phone") {
		t.Fatal(body)
	}
	snap := f.Snapshot()
	f.HomeAlerts = NewHomeAlerts(f.center)
	f.Restore(snap)
	f.step(t, 10)
	f.step(t, 10, online(newMAC, "Phone"))
	f.check(t)
	for i := range 2 * knownLimit {
		f.Remember(fmt.Sprintf("02:00:00:ab:%02x:%02x", i/256, i%256))
	}
	if len(f.known) != knownLimit || len(f.state.Known) != knownLimit {
		t.Fatal("unbounded history")
	}
	for _, name := range []string{newMAC, "abcd12345678", "00-11-22-33-44-55", "https://example.invalid/private", "router-198.51.100.8"} {
		if alertName(name, "safe") != "safe" {
			t.Fatal("unsafe name")
		}
	}
}

func TestHomeAlertsRateAndClock(t *testing.T) {
	f := newAlerts(t)
	cfg := f.center.Config()
	cfg.HourlyLimit = 1
	cfg.Preferences["wan_ip"] = true
	f.center.Update(cfg)
	event := func(name string) nethistory.Event {
		return nethistory.Event{Kind: "wan_ip", Name: name, From: "198.51.100.10", To: "198.51.100.9"}
	}
	f.Observe(context.Background(), f.now, false, f.sample, []nethistory.Event{event("First")}, time.Time{}, 0)
	if f.finished != nil {
		t.Fatal("sent before clock correction")
	}
	f.step(t, 0)
	f.check(t, "First")
	f.step(t, 1, event("Second"))
	f.step(t, 3598, event("Third"))
	f.check(t)
	f.step(t, 1)
	f.check(t, "Second", "Third")
}

func TestHomeAlertsTemperature(t *testing.T) {
	f := newAlerts(t)
	cfg := f.center.Config()
	cfg.Preferences["high_temp"] = true
	f.center.Update(cfg)
	for i, c := range []float64{85, 90, 80, 85, 86, 87, 88} {
		f.now = f.now.Add(5 * time.Minute)
		f.Observe(t.Context(), f.now, true, f.sample, nil, f.now, c)
		f.wait(t)
		if i == 5 {
			f.check(t, "87°C")
		} else {
			f.check(t)
		}
	}
}
