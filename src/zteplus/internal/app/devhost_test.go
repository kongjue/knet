package app

import (
	"testing"

	"zteplus/internal/server"
)

func TestUpdateDeviceHost(t *testing.T) {
	a, _ := newDecoupleApp(t)
	const mac, host = "02:00:00:00:00:07", "02:00:00:00:00:08"
	set := func(v string) error {
		_, err := a.UpdateDevice(mac, server.DevicePatch{Host: &v})
		return err
	}
	for _, bad := range []string{"nas", mac} {
		if set(bad) == nil {
			t.Fatalf("%q accepted", bad)
		}
	}
	for _, good := range []string{"02-00-00-00-00-08", "none", ""} {
		if err := set(good); err != nil {
			t.Fatalf("%q: %v", good, err)
		}
		want := good
		if good != "" && good != "none" {
			want = host
		}
		if got := a.store.Get().Devices[mac].Host; got != want {
			t.Fatalf("stored %q, want %q", got, want)
		}
		if dev, _ := a.devs.Get(mac); dev.Host != want {
			t.Fatalf("live %q, want %q", dev.Host, want)
		}
	}
	// Renaming must keep the choice.
	if err := set(host); err != nil {
		t.Fatal(err)
	}
	alias := "box"
	if _, err := a.UpdateDevice(mac, server.DevicePatch{Alias: &alias}); err != nil {
		t.Fatal(err)
	}
	if got := a.store.Get().Devices[mac].Host; got != host {
		t.Fatalf("rename lost the host: %q", got)
	}
}
