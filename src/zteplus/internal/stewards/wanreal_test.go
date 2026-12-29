package stewards

import (
	"context"
	"net"
	"testing"
	"time"

	"zteplus/internal/dualwan"
)

// Read-only capture from the owner's SR1010 at 2026-12-29 21:24, both
// broadbands up (addresses masked). Facts the fixture keeps:
//   - WANCPPP IGD.WD1 (PPPoE) -> DEV.IP.IF4; WANCIP IGD.WD2 (DHCP_2) -> DEV.IP.IF3
//   - dualwan_mgr: main IF4, second IF3; ipif_mgr: IF3 = nbif0 (LOW
//     DEV.ETH.LINK3), IF4 = ppp0 (LOW DEV.PPP.IF1), IF1 = br0
//   - /proc/net/pppoe: one session over nbif1
//   - iflink == ifindex everywhere: no physical-port evidence at all
//   - nbif0: IPv4 + a global IPv6 + a ULA; nbif1: nothing; ppp0: IPv4 + IPv6
const (
	realPPP  = `<Tbl name="WANCPPP" RowCount="1"><Row No="0"><DM name="ViewName" val="IGD.WD1.WCD1.WCPPP1"/><DM name="WANCName" val="PPPoE"/><DM name="IPInterface" val="DEV.IP.IF4"/></Row></Tbl>`
	realIP   = `<Tbl name="WANCIP" RowCount="1"><Row No="0"><DM name="ViewName" val="IGD.WD2.WCD1.WCIP1"/><DM name="WANCName" val="DHCP_2"/><DM name="IPInterface" val="DEV.IP.IF3"/></Row></Tbl>`
	realDual = `<Tbl name="dualWan" RowCount="1"><Row No="0"><DM name="Enable" val="1"/><DM name="WanIFID" val="1"/></Row></Tbl>`
	realMgr  = "linkState        : [3] (0:main,1:sec,2:both,3:no link)\nMainWanLink      : [1] [DEV.IP.IF4]\nSecWanLink]      : [1] [DEV.IP.IF3]\n"
	realIpif = "IF_ID:         DEV.IP.IF1\nIFName:        br0\n" +
		"IF_ID:         DEV.IP.IF3\nLOW_IF_ID:     DEV.ETH.LINK3\nIFName:        nbif0\n" +
		"IF_ID:         DEV.IP.IF4\nLOW_IF_ID:     DEV.PPP.IF1\nIFName:        ppp0\n"
	realV4Routes = "default via 10.0.0.1 dev nbif0 table DEV.IP.IF3\ndefault dev ppp0 table DEV.IP.IF4 scope link\n"
	realV6Routes = "default via fe80::1 dev nbif0 table DEV.IP.IF3 proto ra metric 1024\ndefault dev ppp0 table DEV.IP.IF4 metric 1024\n"
)

func realFiles() map[string]string {
	f := map[string]string{
		"/proc/net/route": "Iface\tDestination\tGateway\nppp0\t00000000\t00000000\n",
		"/proc/net/dev": "Inter-| Receive | Transmit\n" +
			" nbif0: 45300000000 0 0 0 0 0 0 0 45300000000 0 0 0 0 0 0 0\n" +
			" nbif1: 900000 0 0 0 0 0 0 0 800000 0 0 0 0 0 0 0\n" +
			"  ppp0: 880000 0 0 0 0 0 0 0 790000 0 0 0 0 0 0 0\n" +
			"  eth0: 910000 0 0 0 0 0 0 0 810000 0 0 0 0 0 0 0\n" +
			"  eth1: 45310000000 0 0 0 0 0 0 0 45310000000 0 0 0 0 0 0 0\n",
		"/proc/net/pppoe": "Id       Address              Device\n00000a1c 02:00:00:00:00:02 nbif1\n",
	}
	for name, idx := range map[string]string{"nbif0": "16", "nbif1": "23", "ppp0": "24", "eth0": "10", "eth1": "11"} {
		f["/sys/class/net/"+name+"/ifindex"] = idx + "\n"
		f["/sys/class/net/"+name+"/iflink"] = idx + "\n" // no lower device named
		if name != "ppp0" {
			f["/sys/class/net/"+name+"/carrier"] = "1\n"
		}
	}
	return f
}

var realAddrs = map[string]IfaceAddrs{
	"nbif0": {V4: true, V6: true, V6Local: true},
	"nbif1": {},
	"ppp0":  {V4: true, V6: true},
}

// realMeta builds DualWANMeta the way the provider does, from the captured
// stock outputs. Blank inputs leave that source out.
func realMeta(t *testing.T, mgr, ppp, ip string) DualWANMeta {
	t.Helper()
	meta := ParseDualWANMeta(realDual, "", "", ppp, ip)
	rt := dualwan.ParseStockRuntime(mgr, realIpif)
	applyStockIdentity(&meta, rt, dualwan.ParseIfNames(realIpif), dualwan.ParseWANDevices(ppp, ip))
	return meta
}

func realMonitor(files map[string]string, addrs map[string]IfaceAddrs, meta *DualWANMeta, now *time.Time) *Monitor {
	mon := NewMonitor(&fakeDualProc{files: files}, "", func() time.Time { return *now }, nil)
	mon.SetIfaceAddrProbe(func(iface string) IfaceAddrs { return addrs[iface] })
	mon.SetPolicyRouteReader(func(context.Context) (string, string, error) { return realV4Routes, realV6Routes, nil })
	mon.SetDualWANProvider(func(context.Context) DualWANMeta { return *meta })
	return mon
}

func TestRealLayout2124(t *testing.T) {
	full := realMeta(t, realMgr, realPPP, realIP)
	if full.MainIface != "ppp0" || full.SecondIface != "nbif0" || full.WD1Iface != "ppp0" || full.WD2Iface != "nbif0" || full.WAN2Port != 1 {
		t.Fatalf("stock identity: %+v", full)
	}
	cases := []struct {
		name string
		meta DualWANMeta
	}{
		{"manager and WD agree", full},
		{"manager only", realMeta(t, realMgr, "", "")},
		{"WD only", realMeta(t, "", realPPP, realIP)},
		// Neither: /proc/net/pppoe and the PPPoE/DHCP tables still tell.
		{"pppoe and protos only", realMeta(t, "", "", "")},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			meta := c.meta
			if c.name == "pppoe and protos only" {
				meta.WAN1Proto, meta.WAN2Proto = "PPPoE", "DHCP"
			}
			now := time.Date(2026, 12, 29, 21, 24, 0, 0, time.UTC)
			mon := realMonitor(realFiles(), realAddrs, &meta, &now)
			mon.Tick()
			if n := len(mon.WAN().Interfaces); n != 2 {
				t.Fatalf("%d lines: %+v", n, mon.WAN().Interfaces)
			}
			w1, w2 := wanLink(t, mon, "wan1"), wanLink(t, mon, "wan2")
			if w1.Iface != "ppp0" || w2.Iface != "nbif0" {
				t.Fatalf("wan1=%s wan2=%s", w1.Iface, w2.Iface)
			}
			// iflink == ifindex is "no evidence", never a disagreement.
			wantState(t, w1, WANStateUp, reasonDefaultRoute, "ipv4", "ipv6")
			wantState(t, w2, WANStateUp, reasonPolicyRoute, "ipv4", "ipv6")
		})
	}
}

// A ULA is not IPv6 internet access, but a private IPv4 lease is a line.
func TestULAIsNotIPv6Access(t *testing.T) {
	for _, c := range []struct {
		name   string
		addrs  IfaceAddrs
		state  string
		reason string
		fam    []string
	}{
		{"private v4 + ULA", IfaceAddrs{V4: true, V6Local: true}, WANStateUp, reasonPolicyRoute, []string{"ipv4"}},
		{"ULA only", IfaceAddrs{V6Local: true}, WANStateDown, reasonNoAddress, nil},
		{"global v6 + ULA", IfaceAddrs{V6: true, V6Local: true}, WANStateUp, reasonPolicyRoute, []string{"ipv6"}},
	} {
		t.Run(c.name, func(t *testing.T) {
			addrs := map[string]IfaceAddrs{"nbif0": c.addrs, "nbif1": {}, "ppp0": realAddrs["ppp0"]}
			meta := realMeta(t, realMgr, realPPP, realIP)
			now := time.Date(2026, 12, 29, 21, 24, 0, 0, time.UTC)
			mon := realMonitor(realFiles(), addrs, &meta, &now)
			mon.Tick()
			w2 := wanLink(t, mon, "wan2")
			if w2.Iface != "nbif0" {
				t.Fatal(w2.Iface)
			}
			wantState(t, w2, c.state, c.reason, c.fam...)
		})
	}
	for ip, want := range map[string]bool{"fd12::1": true, "fc00::1": true, "fe80::1": false, "2408::1": false, "10.0.0.1": false} {
		if isULA(net.ParseIP(ip)) != want {
			t.Fatalf("isULA(%s) != %v", ip, want)
		}
	}
}

// The round-4 switch (PPPoE -> DHCP on the main line, nbif1 recreated)
// on this machine, where iflink gives no physical-port evidence.
func TestAccessTypeSwitchWithoutPortEvidence(t *testing.T) {
	files := realFiles()
	meta := realMeta(t, realMgr, realPPP, realIP)
	meta.WAN1Proto, meta.WAN2Proto = "PPPoE", "DHCP"
	addrs := map[string]IfaceAddrs{"nbif0": realAddrs["nbif0"], "nbif1": {}, "ppp0": realAddrs["ppp0"]}
	now := time.Date(2026, 12, 29, 20, 50, 0, 0, time.UTC)
	calls := 0
	mon := realMonitor(files, addrs, &meta, &now)
	mon.SetDualWANProvider(func(context.Context) DualWANMeta { calls++; return meta })

	// Phase 1, before: PPPoE over nbif1. WAN1 = ppp0 up, WAN2 = nbif0 up.
	mon.Tick()
	w1, w2 := wanLink(t, mon, "wan1"), wanLink(t, mon, "wan2")
	if w1.Iface != "ppp0" || w2.Iface != "nbif0" {
		t.Fatalf("phase 1: %s / %s", w1.Iface, w2.Iface)
	}
	wantState(t, w1, WANStateUp, reasonDefaultRoute, "ipv4", "ipv6")
	wantState(t, w2, WANStateUp, reasonPolicyRoute, "ipv4", "ipv6")

	// Phase 2, the switch, inside the 3 s recheck window: ppp0 and the
	// session are gone, nbif1 has a new ifindex. The cached stock roles are
	// stale and nothing else tells two DHCP nbifs apart: both unknown,
	// never a swap and never WAN2 shown down.
	delete(files, "/sys/class/net/ppp0/ifindex")
	delete(files, "/sys/class/net/ppp0/iflink")
	delete(files, "/proc/net/pppoe")
	files["/proc/net/dev"] = dualDHCPFiles()["/proc/net/dev"]
	files["/proc/net/route"] = "Iface\tDestination\tGateway\nnbif0\t00000000\t0100000A\n"
	files["/sys/class/net/nbif1/ifindex"] = "21\n"
	files["/sys/class/net/nbif1/iflink"] = "21\n"
	meta.WD1Iface, meta.WD2Iface = "nbif0", "nbif1" // a stale answer claiming the old numbering
	now = now.Add(2 * time.Second)
	mon.Tick()
	if calls != 1 {
		t.Fatalf("stock re-read inside the window: %d", calls)
	}
	wantState(t, wanLink(t, mon, "wan1"), WANStateUnknown, reasonIfaceUnconfirmed)
	wantState(t, wanLink(t, mon, "wan2"), WANStateUnknown, reasonIfaceUnconfirmed)

	// Phase 3, re-read, firmware half way: the manager still names ppp0
	// (gone), so its WD1/WD2 from the same read are not trusted. The stock
	// tables still say PPPoE/DHCP: WAN1 is the missing PPPoE line (down),
	// WAN2 the only nbif with an address. Not swapped.
	now = now.Add(dualWanRecheck)
	mon.Tick()
	if calls != 2 {
		t.Fatalf("no re-read after the interfaces changed: %d", calls)
	}
	w1, w2 = wanLink(t, mon, "wan1"), wanLink(t, mon, "wan2")
	if w2.Iface != "nbif0" || w1.Iface == "nbif0" {
		t.Fatalf("phase 3: wan1=%s wan2=%s", w1.Iface, w2.Iface)
	}
	wantState(t, w1, WANStateDown, reasonIfaceMissing)
	wantState(t, w2, WANStateUp, reasonDefaultRoute, "ipv4", "ipv6")

	// Phase 4, the firmware caught up: dual DHCP, main = nbif1 (no lease
	// yet), WD1/WD2 agree. WAN1 = nbif1 down, WAN2 = nbif0 up.
	meta = DualWANMeta{Enabled: true, WAN1Proto: "DHCP", WAN2Proto: "DHCP", WAN2Port: 1,
		MainIface: "nbif1", SecondIface: "nbif0", WD1Iface: "nbif1", WD2Iface: "nbif0"}
	now = now.Add(dualWanCacheTT)
	mon.Tick()
	w1, w2 = wanLink(t, mon, "wan1"), wanLink(t, mon, "wan2")
	if w1.Iface != "nbif1" || w2.Iface != "nbif0" {
		t.Fatalf("phase 4: %s / %s", w1.Iface, w2.Iface)
	}
	wantState(t, w1, WANStateDown, reasonNoAddress)
	wantState(t, w2, WANStateUp, reasonDefaultRoute, "ipv4", "ipv6")
}
