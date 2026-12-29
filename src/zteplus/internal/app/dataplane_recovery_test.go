package app

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"

	"zteplus/internal/config"
	"zteplus/internal/server"
)

type recoveryPlane struct {
	*decouplePlane
	detached               bool
	bypassCalls, syncCalls int
	v6                     string
	verify                 func() error
}

func (p *recoveryPlane) DNSRedirectsRemoved() bool { return p.detached }
func (p *recoveryPlane) Bypass(ctx context.Context) error {
	p.bypassCalls++
	return context.DeadlineExceeded
}
func (p *recoveryPlane) VerifyEngine(context.Context) error         { return p.verify() }
func (p *recoveryPlane) SyncAccess(context.Context, []string) error { p.syncCalls++; return nil }
func (p *recoveryPlane) AccessStatus() (string, string)             { return "applied", p.v6 }

func TestDNSListenerWaitsForConfirmedDetach(t *testing.T) {
	for _, shutdown := range []bool{false, true} {
		for _, detached := range []bool{false, true} {
			a, base := newDecoupleApp(t)
			p := &recoveryPlane{decouplePlane: base}
			a.dp = p
			if err := a.store.Update(func(c *config.Config) error {
				c.Adblock.Enabled = false
				c.DNS.Upstreams = nil
				c.DNS.Hosts = nil
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			h := appPluginNetwork{a}
			if err := h.AttachPluginDNS("test", 10053, "lan", nil); err != nil {
				t.Fatal(err)
			}
			if !a.dns.Running() {
				t.Fatal("listener missing")
			}
			p.detached = detached
			base.applyErr = context.DeadlineExceeded
			if shutdown {
				if err := a.Close(t.Context()); !errors.Is(err, context.DeadlineExceeded) || p.bypassCalls == 0 {
					t.Fatal(err)
				}
			} else {
				h.DetachPluginDNS("test")
			}
			if a.dns.Running() == detached {
				t.Fatalf("shutdown=%v detached=%v running=%v", shutdown, detached, a.dns.Running())
			}
			if !shutdown && !detached {
				p.detached = true
				base.dnsCapture = false
				if err := a.reconcileDataplane(t.Context()); err != nil || a.dns.Running() {
					t.Fatal("listener not released after retry", err)
				}
			}
			_ = a.dns.Close()
		}
	}
}

func TestAccessRetryAfterFinalUnpause(t *testing.T) {
	a, base := newDecoupleApp(t)
	p := &recoveryPlane{decouplePlane: base, v6: "applied"}
	a.dp = p
	pause := true
	const mac = "02:00:00:00:00:03"
	if _, err := a.UpdateDevice(mac, server.DevicePatch{Known: &pause}); err != nil {
		t.Fatal(err)
	}
	if _, err := a.UpdateDevice(mac, server.DevicePatch{Paused: &pause}); err != nil {
		t.Fatal(err)
	}
	pause = false
	p.v6 = "failed"
	if _, err := a.UpdateDevice(mac, server.DevicePatch{Paused: &pause}); err != nil || !a.accessDirty {
		t.Fatal("retry lost", err)
	}
	p.v6 = "applied"
	a.syncAccess(t.Context(), false)
	if a.accessDirty || p.syncCalls != 3 {
		t.Fatal(a.accessDirty, p.syncCalls)
	}
}

func TestStartupVersionRetryBounded(t *testing.T) {
	for _, tc := range []struct {
		cause   error
		recover bool
		calls   int
	}{
		{context.DeadlineExceeded, true, 2}, {context.DeadlineExceeded, false, 3}, {errors.New("unsupported"), false, 1},
	} {
		synctest.Test(t, func(t *testing.T) {
			p := &recoveryPlane{decouplePlane: &decouplePlane{}}
			a := &App{dp: p}
			calls := 0
			p.verify = func() error {
				calls++
				if calls > 1 {
					if !a.dpBlocked() {
						t.Fatal("writes allowed before successful verification")
					}
					if tc.recover {
						return nil
					}
				}
				return tc.cause
			}
			err := a.verifyStartupEngine(t.Context())
			if (err == nil) != tc.recover || calls != tc.calls || a.dpBlocked() == tc.recover {
				t.Fatal(err, calls, a.dpBlocked())
			}
		})
	}
}

func TestReconcileDataplaneRecoversPluginBootFlag(t *testing.T) {
	a, base := newDecoupleApp(t)
	p := &recoveryPlane{decouplePlane: base, detached: true}
	a.dp = p
	if err := a.store.Update(func(c *config.Config) error {
		c.Adblock.Enabled = false
		c.DNS.Upstreams = nil
		c.DNS.Hosts = nil
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	// Non-recoverable boot failure (dpBootFailed=false) must remain latched.
	a.pluginHost.bootFailed.Store(true)
	a.pluginHost.dpBootFailed.Store(false)
	if err := a.reconcileDataplane(t.Context()); err != nil {
		t.Fatalf("reconcileDataplane failed: %v", err)
	}
	if !a.pluginHost.bootFailed.Load() {
		t.Fatal("non-recoverable bootFailed must not be cleared by reconcile")
	}

	// Recoverable dataplane boot failure (e.g. startup IPv6 cleanup timeout) clears once Check().OK succeeds.
	a.pluginHost.bootFailed.Store(true)
	a.pluginHost.dpBootFailed.Store(true)
	if err := a.reconcileDataplane(t.Context()); err != nil {
		t.Fatalf("reconcileDataplane failed: %v", err)
	}
	if a.pluginHost.bootFailed.Load() || a.pluginHost.dpBootFailed.Load() {
		t.Fatal("recoverable dataplane boot failure was not cleared after healthy reconcile")
	}
}
