package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"zteplus/internal/dualwan"
	"zteplus/internal/hwprofile"
	"zteplus/internal/rpkg"
	"zteplus/internal/rpkghost"
)

// fakePlugins answers like a plugin host with one proxy plugin.
type fakePlugins struct {
	rpkgBackend
	items   []rpkghost.Item
	replies map[string]string // path -> JSON; missing paths answer 404
	calls   atomic.Int32
	hang    bool
	block   chan struct{}
	asked   string
}

func (f *fakePlugins) RPKGList() rpkghost.Inventory {
	if f.block != nil {
		<-f.block
	}
	return rpkghost.Inventory{Items: f.items, Available: true}
}

func (f *fakePlugins) RPKGServeUI(w http.ResponseWriter, r *http.Request, id, rest string) {
	f.calls.Add(1)
	f.asked = id
	if f.hang {
		<-r.Context().Done()
		w.WriteHeader(http.StatusBadGateway)
		return
	}
	body, ok := f.replies[rest]
	if !ok {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	_, _ = w.Write([]byte(body))
}

func proxyItem(id, state string) rpkghost.Item {
	return rpkghost.Item{
		ID: id, State: state, Running: state == "running", StartedAt: "one",
		Manifest: rpkg.Manifest{ID: id, Name: id}, NetworkStatus: rpkghost.NetworkStatus{RedirectActive: state == "running"},
	}
}

func TestProxyTrafficStates(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fakePlugins{items: []rpkghost.Item{proxyItem("zteclash", "running")}, replies: map[string]string{"api/overview": `{"enabled":true}`}}
		var c capabilityRuntime
		check := func(step, state, traffic, active string) {
			t.Helper()
			calls := f.calls.Load()
			v := c.proxy(f, time.Now())
			if v.State != state || len(v.Providers) != 1 || v.Providers[0].Traffic != traffic || v.Active != active {
				t.Errorf("%s: %+v", step, v)
			}
			if f.calls.Load() != calls {
				t.Errorf("%s: answering called the plugin", step)
			}
		}
		sample := func() { c.sampleProxies(t.Context(), proxyProviders(f, f.RPKGList())) }
		check("before the first sample", "available", "unknown", "")
		sample()
		check("on", "available", "active", "zteclash")
		f.replies["api/overview"] = `{"enabled":false}`
		sample()
		check("paused", "available", "paused", "")
		f.items[0].StartedAt = "two"
		check("restarted since the sample", "available", "unknown", "")
		f.replies["api/overview"] = `{"enabled":true}`
		sample()
		time.Sleep(proxySampleAge)
		check("old sample", "available", "unknown", "")
		f.hang = true
		began := time.Now()
		sample()
		if d := time.Since(began); d > proxySampleLimit {
			t.Errorf("a hanging plugin held the sampler for %v", d)
		}
		check("hanging", "available", "unknown", "")
		f.items[0].NetworkStatus = rpkghost.NetworkStatus{}
		check("no redirect", "available", "inactive", "")
		f.items[0] = proxyItem("zteclash", "failed")
		check("failed", "disabled", "inactive", "")
	})
}

func TestProxySampleInterval(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fakePlugins{items: []rpkghost.Item{proxyItem("zteclash", "running")}, replies: map[string]string{"api/overview": `{"enabled":true}`}}
		s := &Server{be: struct {
			Backend
			*fakePlugins
		}{nil, f}}
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go s.runCapabilities(ctx)
		time.Sleep(5*time.Minute + time.Second)
		synctest.Wait()
		if n := f.calls.Load(); n < 10 || n > 11 {
			t.Fatalf("%d plugin calls in five minutes", n)
		}
	})
}

func TestInventoryDoesNotWaitForPluginHost(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fakePlugins{items: []rpkghost.Item{proxyItem("zteclash", "running")}, block: make(chan struct{})}
		var c capabilityRuntime
		began := time.Now()
		if v := c.proxy(f, time.Now()); v.Reason != "not_checked" {
			t.Errorf("unread list: %+v", v)
		}
		if d := time.Since(began); d > inventoryWait {
			t.Errorf("waited %v", d)
		}
		close(f.block)
		synctest.Wait()
		if v := c.proxy(f, time.Now()); v.State != "available" {
			t.Errorf("after the host answered: %+v", v)
		}
		f.items = nil
		if v := c.proxy(f, time.Now()); v.Reason != "not_installed" || v.Providers == nil {
			t.Errorf("nothing installed: %+v", v)
		}
	})
}

func TestProxyAdapterChoice(t *testing.T) {
	declared := proxyItem("other-proxy", "stopped")
	declared.Manifest.Provides = []rpkg.ProvidedSpec{{Capability: "proxy", Adapter: "zteclash/1"}}
	unknown := proxyItem("new-proxy", "running")
	unknown.Manifest.Provides = []rpkg.ProvidedSpec{{Capability: "proxy", Adapter: "future/3"}}
	list := []rpkghost.Item{proxyItem("ddns", "running"), unknown, declared, proxyItem("zteclash", "running")}
	f := &fakePlugins{items: list, replies: map[string]string{
		"api/latency":     `{"sites":[{"id":"google","via":"A","ok":true,"ms":380}]}`,
		"api/rules/check": `{"target":"GLOBAL","outbound":"A"}`,
		"api/nodes/probe": `{"millis":12}`,
	}}
	providers := proxyProviders(f, f.RPKGList())
	if len(providers) != 3 || providers[0].proxyAdapter != nil || providers[0].adapter != "future/3" || providers[2].adapter != "zteclash/1" {
		t.Fatalf("providers: %+v", providers)
	}
	p, ok := activeProxy(providers)
	if !ok || p.item.ID != "zteclash" {
		t.Fatalf("active provider: %q", p.item.ID)
	}
	if got := p.latency(t.Context()); got["google"].LatencyMs != 380 || f.asked != "zteclash" {
		t.Errorf("latency %v from %q", got, f.asked)
	}
	if r, ok := p.rule(t.Context(), "192.0.2.10", "example.com", 443); !ok || r.Target != "GLOBAL" || r.Outbound != "A" {
		t.Errorf("rule %+v ok=%v", r, ok)
	}
	if ms, res := p.node(t.Context(), "A"); ms != 12 || res != nodeOK {
		t.Errorf("node %d %v", ms, res)
	}
	if _, known := p.enabled(t.Context()); known {
		t.Error("a missing answer counted as known")
	}
	if _, ok := activeProxy(providers[:1]); ok {
		t.Error("an unknown format was chosen")
	}
}

func TestDualWANCapability(t *testing.T) {
	now := time.Now()
	facts := CapabilityFacts{StockCommands: true}
	missing := CapabilityFacts{StockCommands: true, NoDualWAN: true}
	var c capabilityRuntime
	check := func(step string, f CapabilityFacts, at time.Time, reason string, port int) {
		t.Helper()
		if got, p := c.dualWAN(f, at); got.Reason != reason || p != port || (reason == "") != (got.State == "available") {
			t.Errorf("%s: %+v port %d", step, got, p)
		}
	}
	check("no stock tools", CapabilityFacts{}, now, "host", 0)
	check("not started", missing, now, "starting", 0)
	c.dualWANFailed(errors.New("disk full"))
	check("engine failed", facts, now, "error", 0)
	c.dualWANRead(dualwan.Hardware{}, now)
	check("read failed", facts, now, "not_checked", 0)
	check("no such table", missing, now, "firmware", 0)
	c.dualWANRead(dualwan.Hardware{Known: true}, now)
	check("off", missing, now, "not_enabled", 0)
	c.dualWANRead(dualwan.Hardware{Known: true, Enabled: true, Port: 1}, now)
	check("on", facts, now, "", 1)
	c.dualWANRead(dualwan.Hardware{}, now.Add(time.Minute))
	check("one failed read", facts, now.Add(time.Minute), "", 1)
	check("reads keep failing", missing, now.Add(dualWANReadAge), "not_checked", 0)
}

func TestCapabilityPorts(t *testing.T) {
	hw := hwprofile.Profile{Ports: []hwprofile.EthPort{{Name: "eth0", Role: "wan", MaxSpeedMbps: 2500, LinkUp: true}, {Name: "eth1", Role: "lan"}, {Name: "eth2", Role: "lan"}}}
	for wan2, want := range map[int]string{0: "wan lan lan", 1: "wan wan2 lan", 2: "wan lan wan2"} {
		got := ""
		for _, p := range capabilityPorts(hw, wan2) {
			got += p.Role + " "
		}
		if got != want+" " {
			t.Errorf("second WAN on port %d: %s", wan2, got)
		}
	}
	if b, _ := json.Marshal(capabilityPorts(hwprofile.Profile{}, 0)); string(b) != "[]" {
		t.Errorf("no ports: %s", b)
	}
	if chassisOf("SR1010") != "sr1010" || chassisOf("SR1010_P") != "sr1010" || chassisOf("SR7410") != "" {
		t.Error("chassis")
	}
}
