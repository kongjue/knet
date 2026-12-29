package stewards

import (
	"context"
	"testing"
	"time"
)

// Two real SR1010 layouts (synthetic addresses). "usual": PPPoE over nbif0,
// DHCP WAN2 on nbif1. "swapped": after a reboot on 2026-12-29 the DHCP WAN2
// came up as nbif0 and PPPoE ran over nbif1; ppp0 existed with carrier 1
// but held no address, while the stock firmware kept an IPv6 default route
// via fe80:: on it.
type wanLayout struct {
	name       string
	files      map[string]string
	addrs      map[string]IfaceAddrs
	v4, v6     string // ip route show table all
	pppoe      string // /proc/net/pppoe
	main, sec  string // stock dualwan_mgr + ipif_mgr
	wan2Iface  string
	wan1State  string
	wan1Reason string
	wan1Fam    []string
	wan2Reason string
	wan2Fam    []string
}

var wanLayouts = []wanLayout{{
	name: "usual",
	files: map[string]string{
		"/proc/net/route": "Iface\tDestination\tGateway\nppp0\t00000000\t01010101\n",
		"/proc/net/dev": "Inter-| Receive | Transmit\n" +
			"  ppp0: 9000 0 0 0 0 0 0 0 4000 0 0 0 0 0 0 0\n" +
			" nbif0: 9500 0 0 0 0 0 0 0 4200 0 0 0 0 0 0 0\n" +
			" nbif1: 7000 0 0 0 0 0 0 0 3000 0 0 0 0 0 0 0\n",
	},
	addrs:      map[string]IfaceAddrs{"ppp0": {V4: true}, "nbif0": {}, "nbif1": {V4: true, V6: true}},
	v4:         "default dev ppp0 table DEV.IP.IF2 scope link\ndefault via 10.0.0.1 dev nbif1 table DEV.IP.IF3\ndefault dev ppp0 scope link\n",
	v6:         "default via fe80::1 dev nbif1 table DEV.IP.IF3 proto ra metric 1024\n",
	pppoe:      "Id       Address              Device\n00000a1b 02:00:00:00:00:01 nbif0\n",
	main:       "ppp0",
	sec:        "nbif1",
	wan2Iface:  "nbif1",
	wan1State:  WANStateUp,
	wan1Reason: reasonDefaultRoute,
	wan1Fam:    []string{"ipv4"},
	wan2Reason: reasonPolicyRoute,
	wan2Fam:    []string{"ipv4", "ipv6"},
}, {
	name: "swapped",
	files: map[string]string{
		// v4 main default goes via the DHCP line; v6 main keeps one via ppp0.
		"/proc/net/route":      "Iface\tDestination\tGateway\nnbif0\t00000000\t0100000A\n",
		"/proc/net/ipv6_route": "00000000000000000000000000000000 00 00000000000000000000000000000000 00 fe800000000000000000000000000001 00000400 00000001 00000000 00000003 ppp0\n",
		"/proc/net/dev": "Inter-| Receive | Transmit\n" +
			"  ppp0: 498 9 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n" +
			" nbif0: 45270000000 0 0 0 0 0 0 0 45270000000 0 0 0 0 0 0 0\n" +
			" nbif1: 96755 1301 0 0 0 0 0 0 96755 1301 0 0 0 0 0 0\n",
		"/sys/class/net/ppp0/carrier": "1\n",
	},
	addrs: map[string]IfaceAddrs{"ppp0": {}, "nbif0": {V4: true, V6: true}, "nbif1": {}},
	v4:    "default via 10.0.0.1 dev nbif0 table DEV.IP.IF3\ndefault via 10.0.0.1 dev nbif0\n",
	v6: "default via fe80::1 dev nbif0 table DEV.IP.IF3 proto ra metric 1024\n" +
		"default via fe80::2 dev ppp0 table DEV.IP.IF4 metric 1024\n" +
		"default via fe80::2 dev ppp0 metric 1024\n",
	pppoe:      "Id       Address              Device\n00000a1b 02:00:00:00:00:02 nbif1\n",
	main:       "ppp0",
	sec:        "nbif0",
	wan2Iface:  "nbif0",
	wan1State:  WANStateDown, // PPPoE interface present, no address
	wan1Reason: reasonNoAddress,
	wan2Reason: reasonDefaultRoute,
	wan2Fam:    []string{"ipv4", "ipv6"},
}}

// Each layout must come out the same whichever source names the lines.
func TestWANRolesFollowRealOwnership(t *testing.T) {
	sources := []struct {
		name         string
		stock, pppoe bool
	}{{"stock manager", true, false}, {"kernel PPPoE sessions", false, true}, {"addresses only", false, false}}
	for _, l := range wanLayouts {
		for _, src := range sources {
			t.Run(l.name+"/"+src.name, func(t *testing.T) {
				files := map[string]string{"/sys/class/net/eth1/carrier": "1\n"}
				for k, v := range l.files {
					files[k] = v
				}
				if src.pppoe {
					files["/proc/net/pppoe"] = l.pppoe
				}
				now := time.Date(2026, 12, 29, 19, 24, 0, 0, time.UTC)
				mon := NewMonitor(&fakeDualProc{files: files}, "", func() time.Time { return now }, nil)
				mon.SetIfaceAddrProbe(func(iface string) IfaceAddrs { return l.addrs[iface] })
				mon.SetPolicyRouteReader(func(context.Context) (string, string, error) { return l.v4, l.v6, nil })
				meta := DualWANMeta{Enabled: true, Mode: "policy_bind", WAN1Proto: "PPPoE", WAN2Proto: "DHCP", WAN2Port: 1}
				if src.stock {
					meta.MainIface, meta.SecondIface = l.main, l.sec
				}
				mon.SetDualWANProvider(func(context.Context) DualWANMeta { return meta })
				mon.Tick()

				w1, w2 := wanLink(t, mon, "wan1"), wanLink(t, mon, "wan2")
				if w1.Iface != "ppp0" || w1.Proto != "PPPoE" || w2.Iface != l.wan2Iface || w2.Proto != "DHCP" {
					t.Fatalf("roles: wan1=%s/%s wan2=%s/%s", w1.Iface, w1.Proto, w2.Iface, w2.Proto)
				}
				wantState(t, w1, l.wan1State, l.wan1Reason, l.wan1Fam...)
				wantState(t, w2, WANStateUp, l.wan2Reason, l.wan2Fam...)
				if len(mon.WAN().Interfaces) != 2 {
					t.Fatalf("PPPoE underlay reported as a line: %+v", mon.WAN().Interfaces)
				}
				if mon.WAN().Iface != l.wan2Iface && l.wan1State != WANStateUp {
					t.Fatalf("primary iface = %s", mon.WAN().Iface)
				}
			})
		}
	}
}

// The same swapped layout once PPPoE has its address.
func TestWANSwappedPPPoEWithAddress(t *testing.T) {
	l := wanLayouts[1]
	files := map[string]string{"/sys/class/net/eth1/carrier": "1\n", "/proc/net/pppoe": l.pppoe}
	for k, v := range l.files {
		files[k] = v
	}
	files["/proc/net/route"] += "ppp0\t00000000\t00000000\n"
	addrs := map[string]IfaceAddrs{"ppp0": {V4: true}, "nbif0": {V4: true, V6: true}, "nbif1": {}}
	mon := NewMonitor(&fakeDualProc{files: files}, "", nil, nil)
	mon.SetIfaceAddrProbe(func(iface string) IfaceAddrs { return addrs[iface] })
	mon.SetDualWANProvider(func(context.Context) DualWANMeta {
		return DualWANMeta{Enabled: true, WAN1Proto: "PPPoE", WAN2Proto: "DHCP", WAN2Port: 1}
	})
	mon.Tick()
	wantState(t, wanLink(t, mon, "wan1"), WANStateUp, reasonDefaultRoute, "ipv4")
	wantState(t, wanLink(t, mon, "wan2"), WANStateUp, reasonDefaultRoute, "ipv4", "ipv6")
	if wanLink(t, mon, "wan2").Iface != "nbif0" {
		t.Fatal("wan2 is not the DHCP line")
	}
}

// When nothing tells which nbif carries PPPoE and neither has an address,
// WAN2 is unknown, not disconnected.
func TestWANUnconfirmedInterfaceIsUnknown(t *testing.T) {
	files := map[string]string{
		"/proc/net/route": "Iface\tDestination\tGateway\n",
		"/proc/net/dev": "Inter-| Receive | Transmit\n" +
			"  ppp0: 498 9 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n" +
			" nbif0: 100 0 0 0 0 0 0 0 100 0 0 0 0 0 0 0\n" +
			" nbif1: 96755 0 0 0 0 0 0 0 96755 0 0 0 0 0 0 0\n",
		"/sys/class/net/eth1/carrier": "1\n",
	}
	mon := NewMonitor(&fakeDualProc{files: files}, "", nil, nil)
	mon.SetIfaceAddrProbe(func(string) IfaceAddrs { return IfaceAddrs{} })
	mon.SetDualWANProvider(func(context.Context) DualWANMeta {
		return DualWANMeta{Enabled: true, WAN1Proto: "PPPoE", WAN2Proto: "DHCP", WAN2Port: 1}
	})
	mon.Tick()
	wantState(t, wanLink(t, mon, "wan1"), WANStateDown, reasonNoAddress)
	wantState(t, wanLink(t, mon, "wan2"), WANStateUnknown, reasonIfaceUnconfirmed)

	// A pulled WAN2 cable is still a confirmed disconnect.
	files["/sys/class/net/eth1/carrier"] = "0\n"
	mon.Tick()
	wantState(t, wanLink(t, mon, "wan2"), WANStateDown, reasonNoCarrier)
}

// With stock dual WAN off, the nbif under a PPPoE session must not turn
// into a phantom second line, whichever number it has.
func TestSingleWANSwappedUnderlayNoPhantom(t *testing.T) {
	for _, under := range []string{"nbif0", "nbif1"} {
		dev := "Inter-| Receive | Transmit\n  ppp0: 9000 0 0 0 0 0 0 0 4000 0 0 0 0 0 0 0\n"
		for _, n := range []string{"nbif0", "nbif1"} {
			if n == under {
				dev += " " + n + ": 9500 0 0 0 0 0 0 0 4200 0 0 0 0 0 0 0\n" // carries the session
			} else {
				dev += " " + n + ": 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n"
			}
		}
		files := map[string]string{
			"/proc/net/route": "Iface\tDestination\tGateway\nppp0\t00000000\t00000000\n",
			"/proc/net/dev":   dev,
		}
		mon := NewMonitor(&fakeDualProc{files: files}, "", nil, nil)
		mon.SetIfaceAddrProbe(func(iface string) IfaceAddrs { return IfaceAddrs{V4: iface == "ppp0"} })
		mon.Tick()
		if n := len(mon.WAN().Interfaces); n != 0 {
			t.Fatalf("%s underlay: %d lines reported", under, n)
		}
	}
}

// 20:54 the same day, after the owner switched the main line to DHCP in the
// stock panel: WANCPPP empty, two WANCIP rows (WD1 DHCP, WD2 DHCP_2). nbif1
// (recreated, ifindex 21) is the main line on eth0, up but without any
// address; nbif0 is still WAN2 on eth1 with address and default route.
func dualDHCPFiles() map[string]string {
	return map[string]string{
		"/proc/net/route": "Iface\tDestination\tGateway\nnbif0\t00000000\t0100000A\n",
		"/proc/net/dev": "Inter-| Receive | Transmit\n" +
			" nbif0: 45300000000 0 0 0 0 0 0 0 45300000000 0 0 0 0 0 0 0\n" +
			" nbif1: 2000 0 0 0 0 0 0 0 3000 0 0 0 0 0 0 0\n" +
			"  eth0: 2100 0 0 0 0 0 0 0 3100 0 0 0 0 0 0 0\n" +
			"  eth1: 45310000000 0 0 0 0 0 0 0 45310000000 0 0 0 0 0 0 0\n",
		"/sys/class/net/eth0/ifindex":  "2\n",
		"/sys/class/net/eth1/ifindex":  "3\n",
		"/sys/class/net/eth0/carrier":  "1\n",
		"/sys/class/net/eth1/carrier":  "1\n",
		"/sys/class/net/nbif0/ifindex": "20\n",
		"/sys/class/net/nbif1/ifindex": "21\n",
		"/sys/class/net/nbif1/carrier": "1\n",
	}
}

var dualDHCPAddrs = map[string]IfaceAddrs{"nbif0": {V4: true, V6: true}, "nbif1": {}}

const (
	dualDHCPv4 = "default via 10.0.0.1 dev nbif0 table DEV.IP.IF3\ndefault via 10.0.0.1 dev nbif0\n"
	dualDHCPv6 = "default via fe80::1 dev nbif0 table DEV.IP.IF3 proto ra metric 1024\n"
)

func dualDHCPMonitor(files map[string]string, meta *DualWANMeta, now *time.Time) (*Monitor, *int) {
	calls := 0
	mon := NewMonitor(&fakeDualProc{files: files}, "", func() time.Time { return *now }, nil)
	mon.SetIfaceAddrProbe(func(iface string) IfaceAddrs { return dualDHCPAddrs[iface] })
	mon.SetPolicyRouteReader(func(context.Context) (string, string, error) { return dualDHCPv4, dualDHCPv6, nil })
	mon.SetDualWANProvider(func(context.Context) DualWANMeta { calls++; return *meta })
	return mon, &calls
}

func TestDualDHCPSwappedMainWithoutAddress(t *testing.T) {
	base := DualWANMeta{Enabled: true, Mode: "policy_bind", WAN1Proto: "DHCP", WAN2Proto: "DHCP", WAN2Port: 1}
	links := map[string]string{"/sys/class/net/nbif0/iflink": "3\n", "/sys/class/net/nbif1/iflink": "2\n"}
	cases := []struct {
		name  string
		meta  func(DualWANMeta) DualWANMeta
		links bool
		sure  bool
	}{
		{"stock WD1/WD2", func(m DualWANMeta) DualWANMeta { m.WD1Iface, m.WD2Iface = "nbif1", "nbif0"; return m }, false, true},
		{"socket under each nbif", func(m DualWANMeta) DualWANMeta { return m }, true, true},
		{"WD and socket agree", func(m DualWANMeta) DualWANMeta { m.WD1Iface, m.WD2Iface = "nbif1", "nbif0"; return m }, true, true},
		{"stock manager only", func(m DualWANMeta) DualWANMeta { m.MainIface, m.SecondIface = "nbif1", "nbif0"; return m }, false, true},
		{"nothing tells them apart", func(m DualWANMeta) DualWANMeta { return m }, false, false},
		{"WD names the old numbers", func(m DualWANMeta) DualWANMeta { m.WD1Iface, m.WD2Iface = "nbif0", "nbif1"; return m }, true, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			files := dualDHCPFiles()
			if c.links {
				for k, v := range links {
					files[k] = v
				}
			}
			meta := c.meta(base)
			now := time.Date(2026, 12, 29, 20, 54, 0, 0, time.UTC)
			mon, _ := dualDHCPMonitor(files, &meta, &now)
			mon.Tick()
			w1, w2 := wanLink(t, mon, "wan1"), wanLink(t, mon, "wan2")
			if !c.sure {
				// Never call either line up under a label that may be wrong.
				wantState(t, w1, WANStateUnknown, reasonIfaceUnconfirmed)
				wantState(t, w2, WANStateUnknown, reasonIfaceUnconfirmed)
				return
			}
			if w1.Iface != "nbif1" || w2.Iface != "nbif0" || w1.Proto != "DHCP" || w2.Proto != "DHCP" {
				t.Fatalf("roles swapped: wan1=%s wan2=%s", w1.Iface, w2.Iface)
			}
			wantState(t, w1, WANStateDown, reasonNoAddress)
			wantState(t, w2, WANStateUp, reasonDefaultRoute, "ipv4", "ipv6")
		})
	}
}

// Switching the main line from PPPoE to DHCP while running: ppp0 goes away,
// nbif1 is recreated with a new ifindex. Roles read before must not be
// reused, and the lines must never trade places.
func TestAccessTypeSwitchWhileRunning(t *testing.T) {
	files := dualDHCPFiles()
	// Before: the 19:24 layout, PPPoE over nbif1.
	files["/proc/net/dev"] += "  ppp0: 498 9 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n"
	files["/sys/class/net/nbif1/ifindex"] = "9\n"
	files["/sys/class/net/ppp0/ifindex"] = "12\n"
	files["/sys/class/net/nbif0/iflink"] = "3\n"
	files["/sys/class/net/nbif1/iflink"] = "2\n"
	files["/proc/net/pppoe"] = "Id Address Device\n00000a1b 02:00:00:00:00:02 nbif1\n"
	meta := DualWANMeta{Enabled: true, WAN1Proto: "PPPoE", WAN2Proto: "DHCP", WAN2Port: 1,
		MainIface: "ppp0", SecondIface: "nbif0", WD1Iface: "ppp0", WD2Iface: "nbif0"}
	now := time.Date(2026, 12, 29, 20, 50, 0, 0, time.UTC)
	mon, calls := dualDHCPMonitor(files, &meta, &now)
	mon.Tick()
	if w1, w2 := wanLink(t, mon, "wan1"), wanLink(t, mon, "wan2"); w1.Iface != "ppp0" || w2.Iface != "nbif0" {
		t.Fatalf("before: %s / %s", w1.Iface, w2.Iface)
	}

	// The switch. The stock tables are not re-read yet (inside 3 s), and the
	// cached roles still name ppp0, and even claim the old numbering.
	meta.WD1Iface, meta.WD2Iface = "nbif0", "nbif1"
	delete(files, "/sys/class/net/ppp0/ifindex")
	delete(files, "/proc/net/pppoe")
	files["/proc/net/dev"] = dualDHCPFiles()["/proc/net/dev"]
	files["/sys/class/net/nbif1/ifindex"] = "21\n"
	now = now.Add(2 * time.Second)
	mon.Tick()
	if *calls != 1 {
		t.Fatalf("stock roles re-read %d times inside the recheck window", *calls)
	}
	w1, w2 := wanLink(t, mon, "wan1"), wanLink(t, mon, "wan2")
	if w1.Iface != "nbif1" || w2.Iface != "nbif0" {
		t.Fatalf("during switch: wan1=%s wan2=%s", w1.Iface, w2.Iface)
	}
	wantState(t, w1, WANStateDown, reasonNoAddress)
	wantState(t, w2, WANStateUp, reasonDefaultRoute, "ipv4", "ipv6")

	// Re-read after the recheck delay. The manager still names ppp0, which
	// is gone: the stock read is mid-change, so its WD1/WD2 (old numbering)
	// are not trusted and the sockets decide. Nothing swapped.
	now = now.Add(dualWanRecheck)
	mon.Tick()
	if *calls != 2 {
		t.Fatalf("changed interfaces did not force a re-read: %d", *calls)
	}
	w1, w2 = wanLink(t, mon, "wan1"), wanLink(t, mon, "wan2")
	if w1.Iface != "nbif1" || w2.Iface != "nbif0" {
		t.Fatalf("after re-read: wan1=%s wan2=%s", w1.Iface, w2.Iface)
	}
	wantState(t, w1, WANStateDown, reasonNoAddress)
	wantState(t, w2, WANStateUp, reasonDefaultRoute, "ipv4", "ipv6")

	// The firmware catches up.
	meta = DualWANMeta{Enabled: true, WAN1Proto: "DHCP", WAN2Proto: "DHCP", WAN2Port: 1,
		MainIface: "nbif1", SecondIface: "nbif0", WD1Iface: "nbif1", WD2Iface: "nbif0"}
	now = now.Add(dualWanCacheTT)
	mon.Tick()
	wantState(t, wanLink(t, mon, "wan1"), WANStateDown, reasonNoAddress)
	wantState(t, wanLink(t, mon, "wan2"), WANStateUp, reasonDefaultRoute, "ipv4", "ipv6")
	if wanLink(t, mon, "wan1").Iface != "nbif1" {
		t.Fatal("wan1 is not nbif1")
	}
}

func TestApplyStockIdentity(t *testing.T) {
	names := map[string]string{"DEV.IP.IF3": "nbif0", "DEV.IP.IF4": "nbif1"}
	var m DualWANMeta
	applyStockIdentity(&m, dualwanRuntime("nbif1", "nbif0"), names, map[int]string{1: "DEV.IP.IF4", 2: "DEV.IP.IF3"})
	if m.WD1Iface != "nbif1" || m.WD2Iface != "nbif0" || m.MainIface != "nbif1" || m.SecondIface != "nbif0" {
		t.Fatalf("%+v", m)
	}
	m = DualWANMeta{}
	applyStockIdentity(&m, dualwanRuntime("", ""), names, map[int]string{1: "DEV.IP.IF4", 2: "DEV.IP.IF9"})
	if m.WD1Iface != "" || m.WD2Iface != "" || m.MainIface != "" {
		t.Fatalf("incomplete chain used: %+v", m)
	}
}

// 21:00: main line back on PPPoE (ppp0 over nbif1, ifindex 23) with IPv4 and
// IPv6; nbif0 is WAN2. The old base still reported wan2=nbif1 up:false here.
func TestBothUpAfterSwitchBackUsesStockManager(t *testing.T) {
	files := dualDHCPFiles()
	files["/proc/net/dev"] += "  ppp0: 880000 0 0 0 0 0 0 0 990000 0 0 0 0 0 0 0\n"
	files["/proc/net/route"] += "ppp0\t00000000\t00000000\n"
	files["/sys/class/net/nbif1/ifindex"] = "23\n"
	files["/sys/class/net/ppp0/carrier"] = "1\n"
	addrs := map[string]IfaceAddrs{"ppp0": {V4: true, V6: true}, "nbif0": {V4: true, V6: true}, "nbif1": {}}
	rt := dualwanParse(t)
	var meta DualWANMeta
	meta.Enabled, meta.WAN1Proto, meta.WAN2Proto, meta.WAN2Port = true, "PPPoE", "DHCP", 1
	applyStockIdentity(&meta, rt, map[string]string{"DEV.IP.IF3": "nbif0", "DEV.IP.IF4": "ppp0"}, nil)
	for _, withPPPoE := range []bool{false, true} {
		f := map[string]string{}
		for k, v := range files {
			f[k] = v
		}
		if withPPPoE {
			f["/proc/net/pppoe"] = "Id Address Device\n00000a1c 02:00:00:00:00:02 nbif1\n"
		}
		now := time.Date(2026, 12, 29, 21, 0, 0, 0, time.UTC)
		mon := NewMonitor(&fakeDualProc{files: f}, "", func() time.Time { return now }, nil)
		mon.SetIfaceAddrProbe(func(iface string) IfaceAddrs { return addrs[iface] })
		mon.SetDualWANProvider(func(context.Context) DualWANMeta { return meta })
		mon.Tick()
		w1, w2 := wanLink(t, mon, "wan1"), wanLink(t, mon, "wan2")
		if w1.Iface != "ppp0" || w2.Iface != "nbif0" || len(mon.WAN().Interfaces) != 2 {
			t.Fatalf("pppoe=%v: %+v", withPPPoE, mon.WAN().Interfaces)
		}
		wantState(t, w1, WANStateUp, reasonDefaultRoute, "ipv4", "ipv6")
		wantState(t, w2, WANStateUp, reasonDefaultRoute, "ipv4", "ipv6")
	}
}

func TestNbifOnPortFollowsIflink(t *testing.T) {
	files := dualDHCPFiles()
	mon := NewMonitor(&fakeDualProc{files: files}, "", nil, nil)
	nets := ParseNetDev([]byte(files["/proc/net/dev"]))
	// No iflink: the old assumption.
	if !mon.nbifOnPortLocked("nbif0", "eth0", nets) || mon.nbifOnPortLocked("nbif1", "eth0", nets) {
		t.Fatal("fallback changed")
	}
	// Swapped: nbif1 sits on eth0, nbif0 on eth1.
	files["/sys/class/net/nbif0/iflink"] = "3\n"
	files["/sys/class/net/nbif1/iflink"] = "2\n"
	if mon.nbifOnPortLocked("nbif0", "eth0", nets) || !mon.nbifOnPortLocked("nbif1", "eth0", nets) {
		t.Fatal("iflink ignored")
	}
}
