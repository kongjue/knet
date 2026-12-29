package app

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"zteplus/internal/devpolicy"
	"zteplus/internal/server"
)

type policyPlane struct {
	*decouplePlane
	last  []string
	calls int
}

func (p *policyPlane) SyncAccess(_ context.Context, paused []string) error {
	p.calls++
	p.last = slices.Clone(paused)
	return nil
}
func (p *policyPlane) AccessStatus() (string, string) { return "applied", "applied" }

func TestDevicePolicyRidesPausedList(t *testing.T) {
	a, base := newDecoupleApp(t)
	p := &policyPlane{decouplePlane: base}
	a.dp = p
	cst := time.FixedZone("UTC+8", 8*3600)
	now := time.Date(2026, 12, 28, 23, 0, 0, 0, cst)
	a.opts.Now = func() time.Time { return now }
	a.devpol.location()
	a.devpol.loc, a.devpol.tz = cst, "UTC+8"
	const mac = "02:00:00:00:00:07"
	known := true
	if _, err := a.UpdateDevice(mac, server.DevicePatch{Known: &known}); err != nil {
		t.Fatal(err)
	}
	night := &devpolicy.Schedule{Enabled: true, Days: 0x7f, Start: "22:30", End: "07:00"}

	// Self-lock guard: the operator's own device needs an explicit confirm.
	_, err := a.SaveDevicePolicy(t.Context(), mac, server.DevicePolicyRequest{Schedule: night}, mac)
	var pe *server.DevicePolicyError
	if !errors.As(err, &pe) || pe.Code != "self_block" {
		t.Fatalf("want self_block, got %v", err)
	}
	st, err := a.SaveDevicePolicy(t.Context(), mac, server.DevicePolicyRequest{Schedule: night}, "")
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(p.last, mac) {
		t.Fatalf("schedule block not synced: %v", p.last)
	}
	if len(st.Devices) != 1 || st.Devices[0].State != devpolicy.StateScheduled || st.Devices[0].Access == nil {
		t.Fatalf("status %+v", st.Devices)
	}

	// The override lifts the window right away.
	if _, err := a.OverrideDevicePolicy(t.Context(), mac, ""); err != nil {
		t.Fatal(err)
	}
	if slices.Contains(p.last, mac) {
		t.Fatalf("override not applied: %v", p.last)
	}
	// It expires on the next reconcile tick.
	now = now.Add(31 * time.Minute)
	a.syncAccess(t.Context(), false)
	if !slices.Contains(p.last, mac) {
		t.Fatalf("override expiry not applied: %v", p.last)
	}
	// The window ends: the device must come back even though nothing else is paused.
	now = time.Date(2026, 12, 29, 7, 0, 30, 0, cst)
	a.syncAccess(t.Context(), false)
	if slices.Contains(p.last, mac) {
		t.Fatalf("window end not applied: %v", p.last)
	}
	calls := p.calls
	a.syncAccess(t.Context(), false)
	if p.calls != calls {
		t.Fatal("idle ticks must not resync")
	}

	// A device without a schedule or quota has nothing to lift.
	if _, err := a.OverrideDevicePolicy(t.Context(), "02:00:00:00:00:08", ""); err == nil {
		t.Fatal("unknown device accepted")
	}

	// Clearing removes only the panel's own settings and persists.
	now = time.Date(2026, 12, 29, 23, 0, 0, 0, cst)
	a.syncAccess(t.Context(), false)
	if !slices.Contains(p.last, mac) {
		t.Fatalf("next night not applied: %v", p.last)
	}
	if _, err := a.ClearDevicePolicy(t.Context(), mac, false, ""); err != nil {
		t.Fatal(err)
	}
	if slices.Contains(p.last, mac) {
		t.Fatalf("clear not applied: %v", p.last)
	}
	f, err := devpolicy.LoadFile(a.policyDir() + "/" + policyFileName)
	if err != nil || len(f.Devices) != 0 {
		t.Fatalf("file %v %+v", err, f.Devices)
	}
}

func TestDevicePolicyClockNotTrusted(t *testing.T) {
	a, base := newDecoupleApp(t)
	p := &policyPlane{decouplePlane: base}
	a.dp = p
	cst := time.FixedZone("UTC+8", 8*3600)
	// Before the build epoch: the clock is still at its cold-boot value.
	now := time.Date(2026, 1, 1, 23, 0, 0, 0, cst)
	a.opts.Now = func() time.Time { return now }
	a.devpol.location()
	a.devpol.loc, a.devpol.tz = cst, "UTC+8"
	const mac = "02:00:00:00:00:09"
	known := true
	if _, err := a.UpdateDevice(mac, server.DevicePatch{Known: &known}); err != nil {
		t.Fatal(err)
	}
	st, err := a.SaveDevicePolicy(t.Context(), mac, server.DevicePolicyRequest{Schedule: &devpolicy.Schedule{Enabled: true, Days: 0x7f, Start: "22:30", End: "07:00"}}, "")
	if err != nil {
		t.Fatal(err)
	}
	if slices.Contains(p.last, mac) || st.ClockOK || st.Devices[0].State != devpolicy.StateNormal {
		t.Fatalf("untrusted clock must not block: %v %+v", p.last, st)
	}
}

func TestDevicePolicyRateNeedsPassword(t *testing.T) {
	a, _ := newDecoupleApp(t)
	const mac = "02:00:00:00:00:0a"
	known := true
	if _, err := a.UpdateDevice(mac, server.DevicePatch{Known: &known}); err != nil {
		t.Fatal(err)
	}
	_, err := a.SaveDevicePolicy(t.Context(), mac, server.DevicePolicyRequest{Rate: &server.DevicePolicyRate{UpMbps: 5, DownMbps: 20}}, "")
	var pe *server.DevicePolicyError
	if !errors.As(err, &pe) || (pe.Code != "no_password" && pe.Code != "unsupported") {
		t.Fatalf("got %v", err)
	}
	if st := a.DevicePolicyStatus(""); st.Rates.State != "no_password" && st.Rates.State != "unsupported" {
		t.Fatalf("rates %+v", st.Rates)
	}
}
