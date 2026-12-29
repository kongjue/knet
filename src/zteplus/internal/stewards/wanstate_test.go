package stewards

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"zteplus/internal/model"
)

// Synthetic SR1010-like dual WAN: PPPoE ppp0 holds the main default route,
// DHCP nbif1 only has one in the stock policy table.
func dualStateMonitor(t *testing.T, files map[string]string, addrs map[string]IfaceAddrs, routes func() (string, string, error)) (*Monitor, *time.Time, *int) {
	t.Helper()
	now := time.Date(2026, 12, 29, 19, 0, 0, 0, time.UTC)
	base := map[string]string{
		"/proc/net/route": "Iface\tDestination\tGateway\nppp0\t00000000\t01010101\n",
		"/proc/net/dev": "Inter-| Receive | Transmit\n" +
			"  ppp0: 1000 0 0 0 0 0 0 0 200 0 0 0 0 0 0 0\n" +
			" nbif0: 1000 0 0 0 0 0 0 0 200 0 0 0 0 0 0 0\n" +
			" nbif1: 500 0 0 0 0 0 0 0 100 0 0 0 0 0 0 0\n",
		"/sys/class/net/eth1/carrier": "1\n",
		// Usual layout: PPPoE runs over nbif0.
		"/proc/net/pppoe": "Id       Address              Device\n00000a1b 02:00:00:00:00:01 nbif0\n",
	}
	for k, v := range files {
		if v == "" {
			delete(base, k)
			continue
		}
		base[k] = v
	}
	proc := &fakeDualProc{files: base}
	mon := NewMonitor(proc, "", func() time.Time { return now }, nil)
	mon.SetIfaceAddrProbe(func(iface string) IfaceAddrs { return addrs[iface] })
	calls := 0
	if routes != nil {
		mon.SetPolicyRouteReader(func(context.Context) (string, string, error) {
			calls++
			return routes()
		})
	}
	mon.SetDualWANProvider(func(context.Context) DualWANMeta {
		return DualWANMeta{Enabled: true, Mode: "policy_bind", WAN1Proto: "PPPoE", WAN2Proto: "DHCP", WAN2Port: 1}
	})
	return mon, &now, &calls
}

func wanLink(t *testing.T, mon *Monitor, id string) model.WANInterfaceStatus {
	t.Helper()
	for _, l := range mon.WAN().Interfaces {
		if l.ID == id {
			return l
		}
	}
	t.Fatalf("no %s in %+v", id, mon.WAN().Interfaces)
	return model.WANInterfaceStatus{}
}

func wantState(t *testing.T, l model.WANInterfaceStatus, state, reason string, fam ...string) {
	t.Helper()
	if l.State != state || l.StateReason != reason || l.Up != (state == WANStateUp) || !slices.Equal(l.Families, fam) {
		t.Fatalf("%s = state %q reason %q up %v families %v, want %q %q %v", l.ID, l.State, l.StateReason, l.Up, l.Families, state, reason, fam)
	}
}

const policyTables = "default via 100.64.0.1 dev ppp0 table DEV.IP.IF2 proto static\n" +
	"default via 10.0.0.1 dev nbif1 table DEV.IP.IF3 proto dhcp\n" +
	"unreachable default table 200\n" +
	"10.0.0.0/24 dev nbif1 proto kernel scope link src 10.0.0.2\n"

func TestWAN2UpFromPolicyTableOnly(t *testing.T) {
	// WAN2's default route lives only in the stock policy table, never in main.
	mon, _, _ := dualStateMonitor(t, nil,
		map[string]IfaceAddrs{"ppp0": {V4: true}, "nbif1": {V4: true}},
		func() (string, string, error) { return policyTables, "", nil })
	sample := mon.Tick()
	wantState(t, wanLink(t, mon, "wan1"), WANStateUp, reasonDefaultRoute, "ipv4")
	wantState(t, wanLink(t, mon, "wan2"), WANStateUp, reasonPolicyRoute, "ipv4")
	if !sample.WANs[1].Up || sample.WANs[1].State != WANStateUp {
		t.Fatalf("sample wan2 = %+v", sample.WANs[1])
	}
}

func TestWAN2RouteTablesReadyLate(t *testing.T) {
	// Just after boot: no lease yet and the route tables cannot be read.
	addrs := map[string]IfaceAddrs{"ppp0": {V4: true}, "nbif1": {Err: errors.New("netlink busy")}}
	ready := false
	mon, now, calls := dualStateMonitor(t, nil, addrs,
		func() (string, string, error) {
			if !ready {
				return "", "", errors.New("ip: table read failed")
			}
			return policyTables, "", nil
		})
	mon.Tick()
	wantState(t, wanLink(t, mon, "wan2"), WANStateUnknown, reasonReadFailed)

	// The lease arrives; the stock table is filled later.
	addrs["nbif1"] = IfaceAddrs{V4: true}
	ready = true
	*now = now.Add(2 * time.Second)
	mon.Tick()
	if *calls != 1 {
		t.Fatalf("route tables read %d times inside the cache window", *calls)
	}
	wantState(t, wanLink(t, mon, "wan2"), WANStateUp, reasonAddress, "ipv4")

	*now = now.Add(policyRouteTTL)
	mon.Tick()
	wantState(t, wanLink(t, mon, "wan2"), WANStateUp, reasonPolicyRoute, "ipv4")
}

func TestWAN2NoLeaseYetIsDown(t *testing.T) {
	// Tables read fine, the probe worked, nbif1 has neither address nor route.
	mon, _, _ := dualStateMonitor(t, nil,
		map[string]IfaceAddrs{"ppp0": {V4: true}, "nbif1": {}},
		func() (string, string, error) { return "default via 100.64.0.1 dev ppp0 table DEV.IP.IF2\n", "", nil })
	mon.Tick()
	wantState(t, wanLink(t, mon, "wan2"), WANStateDown, reasonNoAddress)
}

func TestWANFamiliesIPv4OnlyAndIPv6Only(t *testing.T) {
	mon, _, _ := dualStateMonitor(t,
		map[string]string{"/proc/net/route": "Iface\tDestination\n", "/proc/net/ipv6_route": "00000000000000000000000000000000 00 0 0 0 0 0 0 0 ppp0\n"},
		map[string]IfaceAddrs{"ppp0": {V6: true}, "nbif1": {V4: true}},
		func() (string, string, error) {
			return "default via 10.0.0.1 dev nbif1 table DEV.IP.IF3\n", "default via fe80::1 dev ppp0 proto ra metric 1024\n", nil
		})
	mon.Tick()
	// WAN1 is up on IPv6 only: the families field must not claim IPv4.
	wantState(t, wanLink(t, mon, "wan1"), WANStateUp, reasonDefaultRoute, "ipv6")
	wantState(t, wanLink(t, mon, "wan2"), WANStateUp, reasonPolicyRoute, "ipv4")
}

func TestWAN2AddressWithoutDefaultRoute(t *testing.T) {
	mon, _, _ := dualStateMonitor(t, nil,
		map[string]IfaceAddrs{"ppp0": {V4: true}, "nbif1": {V4: true}},
		func() (string, string, error) { return "10.0.0.0/24 dev nbif1 scope link\n", "", nil })
	mon.Tick()
	// Same meaning as before: a lease counts as connected.
	wantState(t, wanLink(t, mon, "wan2"), WANStateUp, reasonAddress, "ipv4")
}

func TestWAN2CablePulled(t *testing.T) {
	// The lease and route linger after the cable is pulled; the socket says no link.
	mon, _, _ := dualStateMonitor(t,
		map[string]string{"/sys/class/net/eth1/carrier": "0\n"},
		map[string]IfaceAddrs{"ppp0": {V4: true}, "nbif1": {V4: true}},
		func() (string, string, error) { return policyTables, "", nil })
	mon.Tick()
	wantState(t, wanLink(t, mon, "wan2"), WANStateDown, reasonNoCarrier)
	wantState(t, wanLink(t, mon, "wan1"), WANStateUp, reasonDefaultRoute, "ipv4")

	// Route marked linkdown by the kernel does not count either.
	mon2, _, _ := dualStateMonitor(t,
		map[string]string{"/sys/class/net/nbif1/operstate": "lowerlayerdown\n"},
		map[string]IfaceAddrs{"ppp0": {V4: true}, "nbif1": {}},
		func() (string, string, error) {
			return "default via 10.0.0.1 dev nbif1 table DEV.IP.IF3 linkdown\n", "", nil
		})
	mon2.Tick()
	wantState(t, wanLink(t, mon2, "wan2"), WANStateDown, reasonNoCarrier)
}

func TestWANReadFailureIsUnknown(t *testing.T) {
	mon, _, _ := dualStateMonitor(t, nil,
		map[string]IfaceAddrs{"ppp0": {V4: true}, "nbif1": {Err: errors.New("netlink: operation not permitted")}},
		func() (string, string, error) { return "", "", errors.New("exec: ip not found") })
	mon.Tick()
	wantState(t, wanLink(t, mon, "wan2"), WANStateUnknown, reasonReadFailed)
	// Main-table evidence for WAN1 still stands.
	wantState(t, wanLink(t, mon, "wan1"), WANStateUp, reasonDefaultRoute, "ipv4")

	// A failed route read must not hide a confirmed address.
	mon2, _, _ := dualStateMonitor(t, nil,
		map[string]IfaceAddrs{"ppp0": {V4: true}, "nbif1": {V4: true}},
		func() (string, string, error) { return "", "", errors.New("timeout") })
	mon2.Tick()
	wantState(t, wanLink(t, mon2, "wan2"), WANStateUp, reasonAddress, "ipv4")
}

func TestParseDefaultRouteDevs(t *testing.T) {
	got := parseDefaultRouteDevs(policyTables + "default dev ppp1 scope link\nblackhole default\nprohibit default table 9\n")
	if !got["ppp0"] || !got["nbif1"] || !got["ppp1"] || len(got) != 3 {
		t.Fatalf("devs = %v", got)
	}
}

func TestParseDualWANMetaWAN2Port(t *testing.T) {
	dual := `<Tbl name="dualWan"><Row No="0"><DM name="Enable" val="1"/><DM name="WanIFID" val="1"/></Row></Tbl>`
	if m := ParseDualWANMeta(dual, "", "", "", ""); m.WAN2Port != 1 || wan2PortName(m) != "eth1" {
		t.Fatalf("meta = %+v", m)
	}
	if m := ParseDualWANMeta(`<Tbl><Row><DM name="Enable" val="1"/><DM name="WanIFID" val="x"/></Row></Tbl>`, "", "", "", ""); m.WAN2Port != 0 || wan2PortName(m) != "" {
		t.Fatalf("bad WanIFID accepted: %+v", m)
	}
}
