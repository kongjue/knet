package app

import (
	"context"
	"testing"
	"time"

	"zteplus/internal/config"
	"zteplus/internal/hwprofile"
	"zteplus/internal/server"
	"zteplus/internal/stewards"
	"zteplus/internal/stocktune"
	"zteplus/internal/usbstore"
)

func TestCapabilityFacts(t *testing.T) {
	a := newTestApp(t)
	states := a.CapabilityFacts().States
	if len(states) != 13 {
		t.Errorf("%d states", len(states))
	}
	if got := states["home_alerts"]; got.Reason != "not_enabled" {
		t.Errorf("no channel: %+v", got)
	}
	if err := a.store.Update(func(c *config.Config) error {
		c.Notifications.Bark.Enabled = true
		c.AI.Enabled, c.AI.Token = true, "0123456789abcdef0123456789abcdef"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	a.safeMode.Store(true)
	states = a.CapabilityFacts().States
	a.safeMode.Store(false)
	for name, reason := range map[string]string{"home_alerts": "", "ai_mcp": "", "device_schedule": "stopped", "device_quota": "stopped", "plugins": "stopped", "dns_filter": "stopped", "device_filter": "stopped"} {
		if got := states[name]; got.Reason != reason {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

func TestMeshCapability(t *testing.T) {
	a := newTestApp(t)
	have := stocktune.Capabilities{HasSendcmd: true}
	missing := stocktune.Capabilities{HasSendcmd: true, MissingTables: map[string]bool{"MultiAPCfg": true}}
	next := stewards.MeshSnapshotResult{}
	now := time.Now()
	a.mesh = stewards.NewMeshDataObserver(func(context.Context) stewards.MeshSnapshotResult { return next }, func() time.Time { return now })
	check := func(step string, caps stocktune.Capabilities, reason string) {
		t.Helper()
		if got := a.meshCapability(caps); got.Reason != reason {
			t.Errorf("%s: %+v", step, got)
		}
	}
	check("no stock tools", stocktune.Capabilities{}, "host")
	check("not read yet", missing, "not_checked")
	a.mesh.Snapshot()
	check("read failed", have, "not_checked")
	check("no such table", missing, "firmware")
	now, next.ConfigRead = now.Add(10*time.Minute), true
	a.mesh.Snapshot()
	check("on without sub-routers", have, "")
	now, next.MeshDisabled = now.Add(10*time.Minute), true
	a.mesh.Snapshot()
	check("off", have, "not_enabled")
}

func TestWiFiCapability(t *testing.T) {
	for _, c := range []struct {
		name   string
		hw     hwprofile.Profile
		caps   stocktune.Capabilities
		reason string
	}{
		{"wired only", hwprofile.Profile{BoardType: "SR1010", WiFiVendor: "generic"}, stocktune.Capabilities{}, "hardware"},
		{"board not read", hwprofile.Profile{WiFiVendor: "generic"}, stocktune.Capabilities{}, "not_checked"},
		{"driver without radios", hwprofile.Profile{BoardType: "SR7410", WiFiVendor: "qualcomm"}, stocktune.Capabilities{}, "not_checked"},
		{"tool without radios", hwprofile.Profile{BoardType: "SR7410", WiFiVendor: "generic"}, stocktune.Capabilities{HasIW: true}, "not_checked"},
		{"radio", hwprofile.Profile{Radios: make([]hwprofile.RadioSummary, 1)}, stocktune.Capabilities{}, ""},
	} {
		if got := wifiCapability(c.hw, c.caps); got.Reason != c.reason {
			t.Errorf("%s: %+v", c.name, got)
		}
	}
}

func TestRateCapability(t *testing.T) {
	for _, c := range []struct {
		st     server.DeviceRateStatus
		reason string
	}{
		{server.DeviceRateStatus{State: "ok"}, ""},
		{server.DeviceRateStatus{State: "no_password"}, "needs_password"},
		{server.DeviceRateStatus{State: "bad_password"}, "wrong_password"},
		{server.DeviceRateStatus{State: "unknown"}, "not_checked"},
		{server.DeviceRateStatus{State: "error", Message: "x"}, "error"},
		{server.DeviceRateStatus{State: "error"}, "error"},
		{server.DeviceRateStatus{State: "unsupported", Message: "原厂固件没有提供按设备限速（原厂后台不可达（请求超时））"}, "error"},
		{server.DeviceRateStatus{State: "unsupported", Message: "原厂固件没有提供按设备限速（原厂接口 x 返回 HTTP 404）"}, "firmware"},
	} {
		if got := rateCapability(c.st, true); got.Reason != c.reason || (got.State != "available") != (got.Message != "") {
			t.Errorf("%+v: %+v", c.st, got)
		}
	}
	if got := rateCapability(server.DeviceRateStatus{State: "unsupported"}, false); got.Reason != "host" {
		t.Errorf("no stock pages: %+v", got)
	}
}

func TestUSBCapability(t *testing.T) {
	a := newTestApp(t)
	a.usbProbe.discover = func() ([]usbstore.Volume, error) { t.Error("probed the disks"); return nil, nil }
	hw := hwprofile.Profile{BoardType: "SR1010"}
	check := func(step, reason string) {
		t.Helper()
		if got := a.usbCapability(hw); got.Reason != reason {
			t.Errorf("%s: %+v", step, got)
		}
	}
	check("no port", "hardware")
	hw.USB.Present = true
	check("not bound", "not_enabled")
	if err := a.store.Update(func(c *config.Config) error { c.Plugins.USBVolumeID = "vol-1"; return nil }); err != nil {
		t.Fatal(err)
	}
	check("not read", "not_checked")
	a.usbProbe.checked = time.Now()
	check("unplugged", "error")
	a.usbProbe.vols = []usbstore.Volume{{VolumeID: "vol-1", ReadOnly: true}}
	check("read only", "error")
	a.usbProbe.vols[0].ReadOnly = false
	check("ready", "")
}
