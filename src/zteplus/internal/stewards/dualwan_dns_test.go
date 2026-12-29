package stewards

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestParseDualWANDNSRouteSR1010(t *testing.T) {
	ipRule := `0:	from all lookup local
1:	from all lookup table.csplan
2:	from all fwmark 0xfe/0xff prohibit
10010:	from all oif br0 lookup table.DEV.IP.IF1
10012:	from all fwmark 0x1/0xff lookup table.DEV.IP.IF1
10020:	from all oif ppp0 lookup table.DEV.IP.IF2
10022:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF2
10023:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF2 unreachable
10030:	from all oif nbif1 lookup table.DEV.IP.IF3
10032:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF3
10033:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF3 unreachable
32766:	from all lookup table.main`

	specialResolv := `lancip4	192.0.2.20
wancid	DEV.IP.IF3
ifname	nbif1
nameserver	198.51.100.1
nameserver	198.51.100.2
lancip4	192.0.2.21
wancid	DEV.IP.IF3
ifname	nbif1
nameserver	198.51.100.1`

	resolv := `wancid	DEV.IP.IF2
ifname	ppp0
nameserver	203.0.113.1
wancid	DEV.IP.IF3
ifname	nbif1
nameserver	198.51.100.2
nameserver	198.51.100.3`

	got := ParseDualWANDNSRoute(ipRule, specialResolv, resolv, []string{"192.0.2.22"})
	if !got.Active {
		t.Fatalf("expected Active dual-WAN route, got %+v", got)
	}
	if got.WAN1Iface != "ppp0" || got.WAN1Mark != 2 {
		t.Fatalf("WAN1 = %s/0x%x, want ppp0/0x2", got.WAN1Iface, got.WAN1Mark)
	}
	if got.WAN2Iface != "nbif1" || got.WAN2Mark != 3 {
		t.Fatalf("WAN2 = %s/0x%x, want nbif1/0x3", got.WAN2Iface, got.WAN2Mark)
	}
	if len(got.PolicyMarks) != 2 || got.PolicyMarks[0] != 2 || got.PolicyMarks[1] != 3 {
		t.Fatalf("PolicyMarks = %v, want [2 3]", got.PolicyMarks)
	}
	if len(got.WAN2Clients) != 3 || got.WAN2Clients[0] != "192.0.2.20" || got.WAN2Clients[2] != "192.0.2.22" {
		t.Fatalf("WAN2Clients = %v", got.WAN2Clients)
	}
	if len(got.WAN2StockDNS) != 3 || got.WAN2StockDNS[0] != "198.51.100.1:53" || got.WAN2StockDNS[2] != "198.51.100.3:53" {
		t.Fatalf("WAN2StockDNS = %v", got.WAN2StockDNS)
	}
}

func TestParseDualWANDNSRouteSingleWANInactive(t *testing.T) {
	ipRule := `0:	from all lookup local
2:	from all fwmark 0xfe/0xff prohibit
10010:	from all oif br0 lookup table.DEV.IP.IF1
10012:	from all fwmark 0x1/0xff lookup table.DEV.IP.IF1
10020:	from all oif ppp0 lookup table.DEV.IP.IF2
10022:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF2`

	got := ParseDualWANDNSRoute(ipRule, "", "", nil)
	if got.Active || len(got.PolicyMarks) != 0 {
		t.Fatalf("expected inactive single-WAN route, got %+v", got)
	}
}

func TestDualWANDNSObserverCacheAndBackoff(t *testing.T) {
	now := time.Date(2026, 12, 26, 6, 0, 0, 0, time.UTC)
	calls := 0
	obs := NewDualWANDNSObserver(func(context.Context, []string) DualWANDNSRoute {
		calls++
		return DualWANDNSRoute{}
	}, func() time.Time { return now })

	if got := obs.Snapshot(nil); got.Active || calls != 1 {
		t.Fatalf("first call = %+v calls=%d", got, calls)
	}
	now = now.Add(30 * time.Second)
	obs.Snapshot(nil)
	if calls != 1 {
		t.Fatalf("expected 60s inactive backoff, calls=%d", calls)
	}
	now = now.Add(35 * time.Second)
	obs.Snapshot(nil)
	if calls != 2 {
		t.Fatalf("expected refresh after 60s, calls=%d", calls)
	}
}

func TestDualWANIgnoresVirtualAndUnselectedMarks(t *testing.T) {
	const first = "10020: from all oif ppp0 lookup table.DEV.IP.IF2\n10022: from all fwmark 0x2/0xff lookup table.DEV.IP.IF2\n"
	second := func(iface string) string {
		return "10030: from all oif " + iface + " lookup table.DEV.IP.IF3\n10032: from all fwmark 0x3/0xff lookup table.DEV.IP.IF3\n"
	}
	for _, iface := range []string{"tun0", "tap1", "wg0", "utun1", "tailscale0", "docker0", "veth123", "lo"} {
		if ParseDualWANDNSRoute(first+second(iface), "", "", nil).Active {
			t.Errorf("accepted %s", iface)
		}
	}
	third := "10040: from all oif nbif2 lookup table.DEV.IP.IF4\n10042: from all fwmark 0x1/0xff lookup table.DEV.IP.IF4\n"
	got := ParseDualWANDNSRoute(first+second("nbif1")+third, "ifname nbif2\n", "", nil)
	if len(got.PolicyMarks) != 2 || got.PolicyMarks[0] != 1 || got.PolicyMarks[1] != 2 {
		t.Fatal(got)
	}
}

// Swapped layout after a reboot (2026-12-29, masked): WAN2 is nbif0 in
// IF3 with mark 0x2 and its rules come first; the main line is ppp0 in IF4
// with mark 0x3. Roles come from the stock manager, not from rule order.
func TestParseDualWANDNSRouteSwappedRoles(t *testing.T) {
	captured := `10020:	from all oif nbif0 lookup table.DEV.IP.IF3
10021:	from 10.1.0.2 lookup table.DEV.IP.IF3
10022:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF3
10023:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF3 unreachable
10032:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF4
10033:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF4 unreachable
32766:	from all lookup table.main`
	const main, second = "table.DEV.IP.IF4", "table.DEV.IP.IF3"
	if got := ParseDualWANDNSRouteRoles(captured, "", "", nil, main, second); got.Active {
		t.Fatalf("main line without an oif rule still produced a route: %+v", got)
	}
	ready := captured + "\n10030:	from all oif ppp0 lookup table.DEV.IP.IF4"
	got := ParseDualWANDNSRouteRoles(ready, "", "", nil, main, second)
	if !got.Active || got.WAN1Iface != "ppp0" || got.WAN1Mark != 3 || got.WAN2Iface != "nbif0" || got.WAN2Mark != 2 {
		t.Fatalf("roles = %+v", got)
	}
	// special_resolv.conf naming the main line contradicts the manager.
	if got := ParseDualWANDNSRouteRoles(ready, "ifname ppp0\n", "", nil, main, second); got.Active {
		t.Fatalf("conflicting special_resolv accepted: %+v", got)
	}
	// The usual layout with its own roles still works the same way.
	usual := `10020:	from all oif ppp0 lookup table.DEV.IP.IF2
10022:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF2
10030:	from all oif nbif1 lookup table.DEV.IP.IF3
10032:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF3`
	got = ParseDualWANDNSRouteRoles(usual, "", "", nil, "table.DEV.IP.IF2", "table.DEV.IP.IF3")
	if !got.Active || got.WAN1Iface != "ppp0" || got.WAN1Mark != 2 || got.WAN2Iface != "nbif1" || got.WAN2Mark != 3 {
		t.Fatalf("usual roles = %+v", got)
	}
}

// 21:24 read-only capture (LAN masked): IF3 = nbif0 (WAN2, 0x2), IF4 =
// ppp0 (main, 0x3), plus the stock "to <LAN> iif br0" rule into IF3.
const realRules = `0:	from all lookup local
10010:	from all oif br0 lookup table.DEV.IP.IF1
10012:	from all fwmark 0x1/0xff lookup table.DEV.IP.IF1
10020:	from all oif nbif0 lookup table.DEV.IP.IF3
10021:	from all to 192.168.0.0/24 iif br0 lookup table.DEV.IP.IF3
10022:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF3
10023:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF3 unreachable
10030:	from all oif ppp0 lookup table.DEV.IP.IF4
10032:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF4
10033:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF4 unreachable
32766:	from all lookup table.main`

// Dual WAN off in the stock UI (or WAN2 deleted): only the LAN table is left.
const offRules = `0:	from all lookup local
10010:	from all oif br0 lookup table.DEV.IP.IF1
10012:	from all fwmark 0x1/0xff lookup table.DEV.IP.IF1
32766:	from all lookup table.main`

// Single broadband that never had dual WAN: one WAN table only.
const singleRules = `10010:	from all oif br0 lookup table.DEV.IP.IF1
10012:	from all fwmark 0x1/0xff lookup table.DEV.IP.IF1
10020:	from all oif ppp0 lookup table.DEV.IP.IF2
10022:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF2
32766:	from all lookup table.main`

type fakeDNSHost struct {
	rules     string
	rolesErr  error
	roleCalls int
	now       time.Time
}

func (h *fakeDNSHost) observer() *DualWANDNSObserver {
	p := stockDualWANDNSProvider(func(context.Context) (string, error) { return h.rules, nil },
		func(context.Context) (string, string, error) {
			h.roleCalls++
			if h.rolesErr != nil {
				return "", "", h.rolesErr
			}
			return "table.DEV.IP.IF4", "table.DEV.IP.IF3", nil
		}, func(string) string { return "" })
	return NewDualWANDNSObserver(p, func() time.Time { return h.now })
}

// snap reads past the cache.
func (h *fakeDNSHost) snap(o *DualWANDNSObserver) DualWANDNSRoute {
	h.now = h.now.Add(2 * dualWANDNSInactiveTTL)
	return o.Snapshot(nil)
}

var errNoRoles = errors.New("读不到原厂双 WAN 管理器（dualwan_mgr），无法确认主副线路，暂停本轮分流更新（输出里没有主副线路）")

func wantRealRoute(t *testing.T, got DualWANDNSRoute) {
	t.Helper()
	if !got.Active || got.WAN1Iface != "ppp0" || got.WAN1Mark != 3 || got.WAN2Iface != "nbif0" || got.WAN2Mark != 2 {
		t.Fatalf("route = %+v", got)
	}
}

func TestDualWANDNSRealLayout(t *testing.T) {
	h := &fakeDNSHost{rules: realRules, now: time.Unix(1000, 0)}
	got := h.snap(h.observer())
	wantRealRoute(t, got)
	if got.PauseReason != "" {
		t.Fatal(got.PauseReason)
	}
}

// Dual WAN turned off after it ran: the manager prints no roles and the
// rules are gone. Inactive, no pause, as the old code did.
func TestDualWANDNSTurnedOffStops(t *testing.T) {
	h := &fakeDNSHost{rules: realRules, now: time.Unix(1000, 0)}
	o := h.observer()
	wantRealRoute(t, h.snap(o))
	h.rules, h.rolesErr = offRules, errNoRoles
	if got := h.snap(o); got.Active || got.PauseReason != "" || got.WAN2Iface != "" {
		t.Fatalf("off: %+v", got)
	}
	// Turned back on: the route comes back.
	h.rules, h.rolesErr = realRules, nil
	wantRealRoute(t, h.snap(o))
}

// The manager cannot be read but the kernel still routes both lines the
// same way: keep the route, say why.
func TestDualWANDNSPauseKeepsUnchangedRoute(t *testing.T) {
	h := &fakeDNSHost{rules: realRules, now: time.Unix(1000, 0)}
	o := h.observer()
	wantRealRoute(t, h.snap(o))
	h.rolesErr = errNoRoles
	got := h.snap(o)
	wantRealRoute(t, got)
	if got.PauseReason != errNoRoles.Error() {
		t.Fatalf("reason = %q", got.PauseReason)
	}
	// It is rechecked at the active pace and recovers.
	h.rolesErr = nil
	h.now = h.now.Add(dualWANDNSActiveTTL)
	if got := o.Snapshot(nil); got.PauseReason != "" || !got.Active {
		t.Fatalf("not rechecked: %+v", got)
	}
}

// The manager cannot be read and the interfaces traded tables: the last
// route is stale. Stop, and do not bring it back while still paused.
func TestDualWANDNSPauseWithSwappedIfacesStops(t *testing.T) {
	h := &fakeDNSHost{rules: realRules, now: time.Unix(1000, 0)}
	o := h.observer()
	wantRealRoute(t, h.snap(o))
	h.rolesErr = errNoRoles
	h.rules = strings.NewReplacer("oif nbif0", "oif ppp0", "oif ppp0", "oif nbif0").Replace(realRules)
	if got := h.snap(o); got.Active || got.PauseReason == "" {
		t.Fatalf("swapped: %+v", got)
	}
	h.rules = realRules
	if got := h.snap(o); got.Active {
		t.Fatalf("stale route came back while paused: %+v", got)
	}
	h.rolesErr = nil
	wantRealRoute(t, h.snap(o))
}

// A single broadband never shows a pause and never asks the manager.
func TestDualWANDNSSingleWANNoPause(t *testing.T) {
	for _, rules := range []string{singleRules, offRules, ""} {
		h := &fakeDNSHost{rules: rules, rolesErr: errNoRoles, now: time.Unix(1000, 0)}
		o := h.observer()
		for range 3 {
			if got := h.snap(o); got.Active || got.PauseReason != "" {
				t.Fatalf("%q: %+v", rules, got)
			}
		}
		if h.roleCalls != 0 {
			t.Fatalf("manager asked %d times on a single WAN", h.roleCalls)
		}
	}
}

func TestRouteStillInRules(t *testing.T) {
	r := DualWANDNSRoute{Active: true, WAN1Iface: "ppp0", WAN1Mark: 3, WAN2Iface: "nbif0", WAN2Mark: 2}
	if !routeStillInRules(r, realRules) {
		t.Fatal("unchanged rules rejected")
	}
	for name, rules := range map[string]string{
		"off":       offRules,
		"marks":     strings.NewReplacer("0x2/0xff", "0x3/0xff", "0x3/0xff", "0x2/0xff").Replace(realRules),
		"no oif":    strings.Replace(realRules, "10030:	from all oif ppp0 lookup table.DEV.IP.IF4\n", "", 1),
		"one table": strings.ReplaceAll(realRules, "table.DEV.IP.IF4", "table.DEV.IP.IF3"),
	} {
		if routeStillInRules(r, rules) {
			t.Fatalf("%s accepted", name)
		}
	}
}
