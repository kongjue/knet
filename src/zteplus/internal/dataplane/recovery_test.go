package dataplane

import (
	"context"
	"errors"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"zteplus/internal/model"
)

func interruptListing(tool, args string) func(string, []string) error {
	return func(name string, a []string) error {
		if name == tool && strings.Join(a, " ") == args {
			return context.DeadlineExceeded
		}
		return nil
	}
}

func TestDNSDetachBeforeIPv6Cleanup(t *testing.T) {
	for _, probe := range []string{"-t nat -S", "-S INPUT", "-S " + ChainDNS6Guard, "--version"} {
		t.Run(probe, func(t *testing.T) {
			m, k := newTestManager(t)
			k.ip6Enabled = true
			if err := m.Apply(t.Context(), model.ModeBypass, testPolicy()); err != nil {
				t.Fatal(err)
			}
			if len(k.ip6Tables["filter"][ChainDNS6Guard]) == 0 {
				t.Fatal("missing initial guard")
			}
			k.failHook = interruptListing("ip6tables", probe)
			if err := m.Bypass(t.Context()); !errors.Is(err, context.DeadlineExceeded) {
				t.Fatal(err)
			}
			if !m.DNSRedirectsRemoved() || len(k.tables["nat"]["PREROUTING"]) != 0 || !m.teardownPending || m.Snapshot().LastError == "" {
				t.Fatal("unsafe or forgotten teardown")
			}
			k.failHook = nil
			if err := m.Reconcile(t.Context()); err != nil {
				t.Fatal(err)
			}
			if _, ok := k.ip6Tables["filter"][ChainDNS6Guard]; ok || m.teardownPending {
				t.Fatal("IPv6 cleanup skipped")
			}
		})
	}
}

func TestRepairInterruptedDNS(t *testing.T) {
	m, k := newTestManager(t)
	if err := m.Apply(t.Context(), model.ModeBypass, testPolicy()); err != nil {
		t.Fatal(err)
	}
	k.tables["nat"][ChainDNSRedir] = k.tables["nat"][ChainDNSRedir][:1]
	if m.Check(t.Context()).OK {
		t.Fatal("RETURN-only chain reported healthy")
	}
	k.failHook = interruptListing("iptables", "-t nat -S")
	if err := m.Reconcile(t.Context()); !errors.Is(err, context.DeadlineExceeded) || m.Snapshot().Aborted {
		t.Fatalf("transient failure: %v", err)
	}
	k.failHook = nil
	if err := m.Reconcile(t.Context()); err != nil || !m.Check(t.Context()).OK || !m.DNSCaptureActive() {
		t.Fatalf("repair failed: %v", err)
	}
	rules := k.tables["nat"][ChainDNSRedir]
	last := rules[len(rules)-1]
	last[len(last)-1] = "1111"
	if m.Check(t.Context()).OK {
		t.Fatal("wrong DNS port")
	}
}

func TestIPv6UnpauseProbeRetry(t *testing.T) {
	m, k := newTestManager(t)
	k.ip6Enabled = true
	if err := m.SyncAccess(t.Context(), []string{"02:00:00:00:00:01"}); err != nil {
		t.Fatal(err)
	}
	k.failHook = interruptListing("ip6tables", "--version")
	if err := m.SyncAccess(t.Context(), nil); err != nil {
		t.Fatal(err)
	}
	if v4, v6 := m.AccessStatus(); v4 != "applied" || v6 != "failed" {
		t.Fatal(v4, v6)
	}
	k.failHook = nil
	if err := m.SyncAccess(t.Context(), nil); err != nil {
		t.Fatal(err)
	}
	if f := k.ip6Tables["filter"]; len(f[accessChain]) != 0 || len(f["FORWARD"]) != 0 {
		t.Fatal(f)
	}
}

func TestIPv6SecGuardPending(t *testing.T) {
	m, k := newTestManager(t)
	k.ip6Enabled = true
	k.failHook = interruptListing("ip6tables", "-S INPUT")
	if err := m.EnsureSecGuard(t.Context()); err != nil {
		t.Fatal(err)
	}
	if c := m.Check(t.Context()); c.OK || c.SecGuard || m.Snapshot().SecGuard {
		t.Fatal(c)
	}
	k.failHook = nil
	if err := m.Reconcile(t.Context()); err != nil {
		t.Fatal(err)
	}
	if c := m.Check(t.Context()); !c.OK || !c.SecGuard || len(k.ip6Tables["filter"]["INPUT"]) == 0 {
		t.Fatal(c)
	}
}

func TestQueuedCheckDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		k := newFakeKernel()
		m := New(k, fakeSysctl{k}, DefaultOptions())
		m.mu.Lock()
		defer m.mu.Unlock()
		ctx, cancel := context.WithTimeout(t.Context(), time.Millisecond)
		defer cancel()
		if c := m.Check(ctx); c.OK || len(c.Issues) == 0 || ctx.Err() == nil || len(k.calls) > 0 {
			t.Fatal(c)
		}
	})
}

func TestBoundedMutationListings(t *testing.T) {
	for _, fn := range []func(*Manager, context.Context) error{
		func(m *Manager, c context.Context) error {
			return m.ensureHeadJumpLocked(c, "filter", "FORWARD", ChainFwdGuard, nil)
		},
		func(m *Manager, c context.Context) error {
			return m.ensureJumpLocked(c, "nat", "PREROUTING", ChainDNSRedir, nil)
		},
		func(m *Manager, c context.Context) error {
			return m.removePluginChainLocked(c, "iptables", "ZTEPLUS_PLUG_TEST")
		},
		func(m *Manager, c context.Context) error { return m.removeSecurityGuardLocked(c, "iptables") },
	} {
		synctest.Test(t, func(t *testing.T) {
			r := &stalledIPTables{stallAt: 1}
			m := New(r, fakeSysctl{newFakeKernel()}, DefaultOptions())
			if err := fn(m, t.Context()); !errors.Is(err, context.DeadlineExceeded) || r.calls != 1 {
				t.Fatal(err, r.calls)
			}
		})
	}
}

func TestFwdGuardProbePreservesBody(t *testing.T) {
	m, k := newTestManager(t)
	m.o.AntiDOT = true
	if err := m.Apply(t.Context(), model.ModeBypass, testPolicy()); err != nil {
		t.Fatal(err)
	}
	k.calls = nil
	k.failHook = interruptListing("iptables", "-t filter -S "+ChainFwdGuard)
	if err := m.syncFwdGuardLocked(t.Context()); !errors.Is(err, context.DeadlineExceeded) || len(k.calls) != 1 {
		t.Fatal(err, k.calls)
	}
}

func TestPluginPartialRedirectRepair(t *testing.T) {
	m, k := newTestManager(t)
	spec := PluginRedirectSpec{PluginID: "audit", Scope: "devices", MACs: []string{"02:00:00:00:00:01"}, RedirectCIDRs: []string{"192.0.2.0/25"}, RedirectTCPPort: 8181, RedirectUDPPort: 8182}
	st, err := m.AttachPluginRedirect(t.Context(), spec)
	if err != nil {
		t.Fatal(err)
	}
	nat := k.tables["nat"]
	for _, field := range []string{"missing", "-p", "-d", "--to-ports", "--mac-source"} {
		rules := nat[st.Chain]
		last := rules[len(rules)-1]
		if field == "missing" {
			nat[st.Chain] = rules[:len(rules)-2]
		} else {
			if field == "--mac-source" {
				last = nat["PREROUTING"][0]
			}
			for i, tok := range last {
				if tok == field {
					last[i+1] = "wrong"
				}
			}
		}
		k.deletes = nil
		if c := m.Check(t.Context()); c.OK || !strings.Contains(strings.Join(c.Issues, " "), "plugin redirect") || len(k.deletes) > 0 {
			t.Fatal(field, c)
		}
		if err := m.Reconcile(t.Context()); err != nil || len(k.deletes) == 0 {
			t.Fatal(field, err)
		}
		k.deletes = nil
		if err := m.Reconcile(t.Context()); err != nil || len(k.deletes) != 0 {
			t.Fatal("healthy chain rewritten", err, k.deletes)
		}
	}
}

func TestFailedVersionBlocksDetachUntilReverified(t *testing.T) {
	m, k := newTestManager(t)
	k.failHook = interruptListing("iptables", "--version")
	if err := m.VerifyEngine(t.Context()); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
	k.calls = nil
	if m.DetachPluginRedirect(t.Context(), "audit") == nil || m.DetachAllPluginRedirects(t.Context()) == nil || len(k.calls) != 0 {
		t.Fatal(k.calls)
	}
	k.failHook = nil
	if err := m.VerifyEngine(t.Context()); err != nil || m.EngineFailed() || m.Snapshot().Aborted {
		t.Fatal(err)
	}
}

func TestFailedIPv6NATReadIsNotMissingModule(t *testing.T) {
	m, k := newTestManager(t)
	k.ip6Enabled = true
	injected := errors.New("temporary read failure")
	k.failHook = func(tool string, args []string) error {
		if tool == "ip6tables" && strings.Join(args, " ") == "-t nat -S" {
			return injected
		}
		return nil
	}
	if err := m.Bypass(t.Context()); !errors.Is(err, injected) || !m.teardownPending || !m.DNSRedirectsRemoved() {
		t.Fatal(err)
	}
	k.failHook = nil
	if err := m.Reconcile(t.Context()); err != nil || m.teardownPending {
		t.Fatal(err)
	}
}

func TestSetDNSGuardDisabledRevokesStandaloneDNSReplay(t *testing.T) {
	m, k := newTestManager(t)
	if err := m.Apply(t.Context(), model.ModeBypass, Policy{StandaloneDNS: true}); err != nil {
		t.Fatal(err)
	}
	// Simulate DNS redirect missing + listener stopped while a prior repair failed.
	m.SetDNSGuardEnabled(false)
	if err := m.Reconcile(t.Context()); err != nil {
		t.Fatal(err)
	}
	if m.DNSCaptureActive() || !m.DNSRedirectsRemoved() {
		t.Fatalf("Reconcile replayed StandaloneDNS onto stopped listener: active=%v removed=%v", m.DNSCaptureActive(), m.DNSRedirectsRemoved())
	}
	if len(k.tables["nat"][ChainDNSRedir]) != 0 {
		t.Fatalf("expected DNS chain cleared, got %v", k.tables["nat"][ChainDNSRedir])
	}
}

func TestXtablesLockContentionDoesNotPermanentlyAbortDNSRepair(t *testing.T) {
	m, k := newTestManager(t)
	k.ip6Enabled = true
	if err := m.Apply(t.Context(), model.ModeBypass, Policy{StandaloneDNS: true}); err != nil {
		t.Fatal(err)
	}
	// Delete DNS jump and inject a single transient xtables lock contention on ip6tables -t nat -S.
	k.tables["nat"]["PREROUTING"] = nil
	lockErr := errors.New("Another app is currently holding the xtables lock. Perhaps you want to use the -w option?")
	k.failHook = func(tool string, args []string) error {
		if tool == "ip6tables" && strings.Join(args, " ") == "-t nat -S" {
			return lockErr
		}
		return nil
	}
	if err := m.Reconcile(t.Context()); !errors.Is(err, lockErr) {
		t.Fatalf("expected xtables lock error, got %v", err)
	}
	if m.Snapshot().Aborted {
		t.Fatal("transient xtables lock contention must not permanently set aborted=true")
	}
	// Once lock clears, next Reconcile must restore DNS capture cleanly.
	k.failHook = nil
	if err := m.Reconcile(t.Context()); err != nil {
		t.Fatalf("Reconcile after lock cleared failed: %v", err)
	}
	if !m.DNSCaptureActive() {
		t.Fatal("DNS capture was not restored after transient xtables lock cleared")
	}
}
