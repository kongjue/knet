package app

import (
	"testing"
	"time"

	"zteplus/internal/server"
)

func TestTemporaryFilterBypassIsStoredAndExpires(t *testing.T) {
	a, plane := newDecoupleApp(t)
	const mac = "02:00:00:00:00:07"
	on, off := true, false
	_, _, _, _, applied := plane.state()

	for _, p := range []server.DevicePatch{
		{BypassMinutes: 60},
		{AdblockBypass: &off, BypassMinutes: 60},
		{AdblockBypass: &on, BypassMinutes: 1441},
	} {
		if _, err := a.UpdateDevice(mac, p); err == nil {
			t.Fatalf("accepted %+v", p)
		}
	}
	dev, err := a.UpdateDevice(mac, server.DevicePatch{AdblockBypass: &on, BypassMinutes: 60})
	if err != nil || !dev.AdblockBypass || dev.BypassUntil == 0 {
		t.Fatalf("%+v %v", dev, err)
	}
	a.expireFilterBypass()
	if got := a.Store().Get().Devices[mac]; !got.AdblockBypass || got.AdblockBypassUntil != dev.BypassUntil {
		t.Fatalf("not kept: %+v", got)
	}
	later := time.Now().Add(61 * time.Minute)
	a.opts.Now = func() time.Time { return later }
	a.expireFilterBypass()
	if got := a.Store().Get().Devices[mac]; got.AdblockBypass || got.AdblockBypassUntil != 0 {
		t.Fatalf("not expired: %+v", got)
	}
	if d, _ := a.devs.Get(mac); d.AdblockBypass || d.BypassUntil != 0 {
		t.Fatalf("device list not updated: %+v", d)
	}
	// Without a duration the bypass has no end.
	if dev, err = a.UpdateDevice(mac, server.DevicePatch{AdblockBypass: &on}); err != nil || dev.BypassUntil != 0 {
		t.Fatalf("%+v %v", dev, err)
	}
	a.expireFilterBypass()
	if !a.Store().Get().Devices[mac].AdblockBypass {
		t.Fatal("an unlimited bypass expired")
	}
	if _, _, _, _, after := plane.state(); after != applied {
		t.Fatal("skipping the filter must not touch the firewall")
	}
}
