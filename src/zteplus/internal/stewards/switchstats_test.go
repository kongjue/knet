package stewards

import (
	"context"
	"fmt"
	"testing"
	"time"

	"zteplus/internal/hwprofile"
	"zteplus/internal/model"
)

func switchOutput(port int, in, out uint64) string {
	return fmt.Sprintf("port = %d\n\nStatistics1.inbytes = %d   \nStatistics1.inpkts = 8\nStatistics1.outbytes = %d   \nClose switch success!\n", port, in, out)
}

type routeReads struct {
	*fakeProc
	v4, v6, ffe int
}

func (r *routeReads) ReadFile(path string) ([]byte, error) {
	switch path {
	case "/proc/net/route":
		r.v4++
	case "/proc/net/ipv6_route":
		r.v6++
	case "/proc/zte/sys/ffe/ffeinfo":
		r.ffe++
	}
	return r.fakeProc.ReadFile(path)
}

func TestSingleWANReadsOnlyNecessaryRoutes(t *testing.T) {
	r := &routeReads{fakeProc: &fakeProc{files: map[string]string{
		"/proc/net/dev":   netdevLine(123, 45),
		"/proc/net/route": "Iface Destination\nppp0 00000000\n",
	}}}
	m := NewMonitor(r, "", nil, nil)
	m.Tick()
	if r.v4 != 1 || r.v6 != 0 || m.WAN().Iface != "ppp0" {
		t.Fatalf("single WAN read IPv4 %d times and IPv6 %d times", r.v4, r.v6)
	}
	if r.ffe != 0 {
		t.Fatal("unrequested FFE diagnostics on every tick")
	}
	r.set("/proc/zte/sys/ffe/ffeinfo", "version:3.6.6\ncurr:17\n")
	if m.FFE()["curr"] != "17" || r.ffe != 1 {
		t.Fatal("missing on-demand FFE snapshot")
	}
}

func TestVerifiedSwitchtstSHA256(t *testing.T) {
	for _, known := range []string{
		"4af2e149453d6759f3720e8e300c4ba50c0e0d80eabbe2a822b0744930e80a8a", // SR7420 2B4
		"c6f3949098d58cd91d185b3cc43e2fd41c009c4b713eb7c8fbc44516ef1e8fd0", // SR7420 3B6
	} {
		if !isVerifiedSwitchtstSHA256(known) {
			t.Fatalf("verified switchtst hash rejected: %s", known)
		}
	}
	if isVerifiedSwitchtstSHA256("") || isVerifiedSwitchtstSHA256("0000000000000000000000000000000000000000000000000000000000000000") {
		t.Fatal("unknown switchtst hash must be rejected")
	}
}

func TestSwitchByCapability(t *testing.T) {
	ports := []hwprofile.EthPort{{Name: "eth0", Role: "wan"}, {Name: "eth3", Role: "lan"}}
	cmd := fakeLinkCmd{out: map[string]string{"/bin/switchtst -gpstatics 0": switchOutput(0, 1234, 555)}}
	if probeSwitch(ports, cmd, nil) == nil {
		t.Fatal("valid stock tool rejected")
	}
	if probeSwitch(ports, fakeLinkCmd{}, nil) != nil {
		t.Fatal("unsupported command accepted")
	}
	badReader := func(byte) (netCounters, bool) { return netCounters{}, false }
	if s := probeSwitch(ports, cmd, badReader); s == nil || s.direct != nil {
		t.Fatal("unavailable native reader did not fall back to stock tool")
	}
	log := newCmdFake()
	direct := func(port byte) (netCounters, bool) {
		return netCounters{Rx: 1<<33 + uint64(port), Tx: 70}, true
	}
	s := probeSwitch(ports, log, direct)
	if s == nil {
		t.Fatal("native reader not enabled")
	}
	if nc, ok := s.read("eth3"); !ok || nc.Rx != 1<<33+3 || nc.Tx != 70 || len(log.calls) != 0 {
		t.Fatalf("native port lookup=%+v, subprocess calls=%v", nc, log.calls)
	}
}

func TestSwitchDualWANRouteSelection(t *testing.T) {
	r := &routeReads{fakeProc: &fakeProc{files: map[string]string{
		"/proc/net/dev":        netdevLine(123, 45) + "nbif1: 0 1 0 0 0 0 0 0 0\n",
		"/proc/net/route":      "Iface Destination\nbr0 00000000\nppp0 00000000\n",
		"/proc/net/ipv6_route": "00000000000000000000000000000000 00 0 0 0 0 0 0 0 nbif1\n",
	}}}
	m := NewMonitor(r, "", nil, nil)
	m.Switch = testSwitch(newCmdFake())
	got := m.Tick()
	if r.v4 != 1 || r.v6 != 1 || len(got.WANs) != 2 || !got.WANs[0].Up || !got.WANs[1].Up || m.WAN().Iface != "ppp0" {
		t.Fatalf("dual WAN v4=%d v6=%d status=%+v", r.v4, r.v6, m.WAN())
	}
}

type failedSwitchProbe struct {
	t      *testing.T
	mon    *Monitor
	called bool
}

func (p *failedSwitchProbe) Run(ctx context.Context, _ string, _ ...string) ([]byte, []byte, error) {
	p.called = true
	if _, ok := ctx.Deadline(); !ok {
		p.t.Fatal("missing switchtst deadline")
	}
	if !p.mon.mu.TryLock() {
		p.t.Fatal("switchtst blocks status readers")
	}
	p.mon.mu.Unlock()
	return []byte(switchOutput(0, 10, 20)), nil, context.DeadlineExceeded
}

func TestSwitchCommandFailure(t *testing.T) {
	proc := &fakeProc{files: map[string]string{"/proc/net/dev": "nbif0: 100 0 0 0 0 0 0 0 200\n"}}
	m := NewMonitor(proc, "", nil, nil)
	probe := &failedSwitchProbe{t: t, mon: m}
	m.Switch = testSwitch(probe)
	if got := m.Tick(); !probe.called || got.RxTotal != 100 || got.TxTotal != 200 {
		t.Fatalf("used output from failed switchtst: %+v", got)
	}
}

func TestSwitchPortRoles(t *testing.T) {
	cmd := fakeLinkCmd{out: map[string]string{"/bin/switchtst -gpstatics 3": switchOutput(3, 70, 80)}}
	sw := probeSwitch([]hwprofile.EthPort{
		{Name: "eth3", Role: "wan"}, {Name: "eth0", Role: "lan"},
	}, cmd, nil)
	m := NewMonitor(&fakeProc{files: map[string]string{"/proc/net/dev": netdevLine(100, 200)}}, "", nil, nil)
	m.Switch = sw
	if got := m.Tick(); got.RxTotal != 70 || got.TxTotal != 80 {
		t.Fatalf("did not use mapped WAN port: %+v", got)
	}
	// Policy routing can leave the main route table empty. Never select the
	// LAN port eth0 as WAN solely because it has traffic.
	proc := &fakeProc{files: map[string]string{"/proc/net/dev": "eth0: 22 0 0 0 0 0 0 0 33\neth3: 44 0 0 0 0 0 0 0 55\n"}}
	m = NewMonitor(proc, "", nil, nil)
	m.Switch = sw
	if got := m.Tick(); m.WAN().Iface != "eth3" || got.RxTotal != 70 || got.TxTotal != 80 {
		t.Fatalf("physical WAN fallback: %+v", m.WAN())
	}
	links := LinkMeter{Switch: sw}
	if !links.isLANPort("eth0") {
		t.Fatal("mapped LAN port eth0 excluded")
	}
	for _, name := range []string{"eth1", "eth3", "eth9", "eth03", "eth3.1", "eth-", "wlan0", ""} {
		if links.isLANPort(name) {
			t.Fatalf("accepted unmapped LAN port %q", name)
		}
	}
	devs := []model.Device{{Online: true, Interface: "eth3"}}
	links.update(devs, map[string]int{"eth3": 1}, nil, map[string]netCounters{"eth3": {}}, time.Now())
	if len(links.previous) != 0 {
		t.Fatal("WAN port attributed to client")
	}
}

func testSwitch(cmd CommandRunner) *SwitchStats {
	return switchPorts([]hwprofile.EthPort{
		{Name: "eth0", Role: "wan"}, {Name: "eth3", Role: "lan"},
	}, cmd)
}

func TestSwitchExcludesMeshBackhaul(t *testing.T) {
	now := time.Unix(100, 0)
	sw := testSwitch(nil)
	reads := 0
	sw.direct = func(n byte) (netCounters, bool) { reads++; return netCounters{Rx: uint64(reads * 100)}, true }
	meter := LinkMeter{Switch: sw}
	devices := []model.Device{{Online: true, Interface: "eth3", MAC: "02:00:00:00:00:03"}}
	sample := func(meta DeviceLinkMeta) {
		now = now.Add(5 * time.Second)
		ApplyDeviceLinkMeta(devices, map[string]DeviceLinkMeta{devices[0].MAC: meta})
		meter.update(devices, map[string]int{"eth3": 1}, nil, nil, now)
	}
	wired := DeviceLinkMeta{Active: true, ConnectionType: "wired"}
	sample(wired)
	sample(wired)
	if devices[0].RateSource != "port" {
		t.Fatal("missing direct port rate")
	}
	for _, meta := range []DeviceLinkMeta{
		{Active: true, ConnectionType: "wired", MeshParentMAC: "02:00:00:00:00:04"},
		{Active: true, ConnectionType: "wired", MeshParent: "node"},
		{Active: true, ConnectionType: "wired", IsMeshNode: true},
		{Active: true, ConnectionType: "wifi"},
	} {
		sample(meta)
		if devices[0].RateSource != "" || reads != 2 {
			t.Fatalf("attributed backhaul to %+v", meta)
		}
	}
	anonymous := ParseLaninfoDeviceLinks(`<Tbl name="LaninfoDev"><Row No="0"><DM name="MACAddress" val="02:00:00:00:00:03"/><DM name="Active" val="1"/><DM name="DevMeshType" val="3"/><DM name="InterfaceType" val="1"/><DM name="Interface" val="eth3"/></Row></Tbl>`, nil, now)
	sample(anonymous[devices[0].MAC])
	if reads != 2 {
		t.Fatal("unidentified Mesh parent was treated as a direct attachment")
	}
	sample(wired)
	if devices[0].RateSource != "" {
		t.Fatal("roaming reused an old baseline")
	}
	sample(wired)
	if devices[0].RateSource != "port" {
		t.Fatal("did not resume direct port measurement")
	}
}

func TestSwitchTraffic(t *testing.T) {
	now := time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)
	proc := &fakeProc{files: map[string]string{}}
	mon := NewMonitor(proc, "", func() time.Time { return now }, nil)
	cmd := fakeLinkCmd{out: map[string]string{}}
	mon.Switch = testSwitch(cmd)
	links := LinkMeter{Switch: mon.Switch}
	devs := []model.Device{{MAC: "02:00:00:00:00:03", Online: true, Interface: "eth3"}}
	ports := map[string]int{"eth3": 1}
	sample := func(rx, tx uint64) {
		proc.set("/proc/net/dev", netdevLine(rx, tx)+"eth0: 0 0 0 0 0 0 0 0 0\neth3: 100 0 0 0 0 0 0 0 200\n")
		mon.Tick()
		links.update(devs, ports, nil, ParseNetDev([]byte(proc.files["/proc/net/dev"])), now)
	}
	// A 100 MB download and a 2 MB upload over two seconds. Offload
	// doubles PPP RX while the software LAN port sees no packets.
	cmd.out["/bin/switchtst -gpstatics 0"] = switchOutput(0, 9_000_000_000, 20_000_000)
	cmd.out["/bin/switchtst -gpstatics 3"] = switchOutput(3, 15_000_000, 8_000_000_000)
	sample(1_000_000_000, 10_000_000)
	now = now.Add(2 * time.Second)
	cmd.out["/bin/switchtst -gpstatics 0"] = switchOutput(0, 9_100_000_000, 22_000_000)
	cmd.out["/bin/switchtst -gpstatics 3"] = switchOutput(3, 17_000_000, 8_100_000_000)
	sample(1_200_000_000, 12_000_000)
	if w := mon.WAN(); w.Iface != "ppp0" || w.RxBps != 400_000_000 || w.TxBps != 8_000_000 || w.DailyRxBytes != 100_000_000 {
		t.Errorf("WAN %s: rx=%d tx=%d dailyRx=%d", w.Iface, w.RxBps, w.TxBps, w.DailyRxBytes)
	}
	if d := devs[0]; d.RateSource != "port" || d.RxBps != 400_000_000 || d.TxBps != 8_000_000 {
		t.Errorf("client %s: rx=%d tx=%d", d.Interface, d.RxBps, d.TxBps)
	}
	if h := mon.History(); len(h) != 1 || h[0].RxBytes != 100_000_000 || h[0].TxBytes != 2_000_000 {
		t.Errorf("history = %+v", h)
	}
}

func TestSwitchCounterSources(t *testing.T) {
	now := time.Unix(1000, 0)
	proc := &fakeProc{files: map[string]string{}}
	mon := NewMonitor(proc, "", func() time.Time { return now }, nil)
	cmd := fakeLinkCmd{out: map[string]string{}}
	mon.Switch = testSwitch(cmd)
	links := LinkMeter{Switch: mon.Switch}
	devs := []model.Device{{MAC: "02:00:00:00:00:03", Online: true, Interface: "eth3"}}
	var total uint64
	for _, step := range []struct {
		name                string
		sw, soft, wantDelta uint64
	}{
		{"first", 500, 1000, 0},
		{"hardware", 550, 1100, 50},
		{"failed", 0, 1200, 0},
		{"software", 0, 1300, 100},
		{"recovered", 5000, 1400, 0},
		{"reset", 10, 1500, 0},
		{"after reset", 45, 1600, 35},
	} {
		now = now.Add(time.Second)
		for _, port := range []int{0, 3} {
			key := fmt.Sprintf("/bin/switchtst -gpstatics %d", port)
			if step.sw == 0 {
				delete(cmd.out, key)
			} else {
				cmd.out[key] = switchOutput(port, step.sw, step.sw)
			}
		}
		proc.set("/proc/net/dev", netdevLine(step.soft, step.soft))
		s := mon.Tick()
		links.update(devs, map[string]int{"eth3": 1}, nil, map[string]netCounters{"eth3": {Rx: step.soft, Tx: step.soft}}, now)
		want := int64(step.wantDelta * 8)
		total += step.wantDelta
		if s.RxBps != want || s.TxBps != want || mon.WAN().DailyRxBytes != total || devs[0].RxBps != want || devs[0].TxBps != want {
			t.Fatalf("%s: WAN=%+v client=%+v", step.name, mon.WAN(), devs[0])
		}
	}
}

func TestSwitchRequiresValidPortAndBytePair(t *testing.T) {
	cmd := fakeLinkCmd{out: map[string]string{}}
	sw := testSwitch(cmd)
	for _, bad := range []string{
		switchOutput(1, 9, 8),
		"port = 0\nStatistics1.inbytes = 7\n",
		"port = 0\nStatistics1.inbytes = -1\nStatistics1.outbytes = 7\n",
		"port = 0\nStatistics1.inbytes = 7\nStatistics1.outbytes = 18446744073709551616\n",
	} {
		cmd.out["/bin/switchtst -gpstatics 0"] = bad
		if got, ok := sw.read("eth0"); ok {
			t.Errorf("accepted malformed counters %q: %+v", bad, got)
		}
	}
	cmd.out["/bin/switchtst -gpstatics 0"] = switchOutput(0, 0, 0)
	if got, ok := sw.read("eth0"); !ok || got != (netCounters{}) {
		t.Errorf("valid zeros lost: %+v", got)
	}
}

func TestSwitchScope(t *testing.T) {
	cmd := newCmdFake()
	wan := hwprofile.EthPort{Name: "eth0", Role: "wan"}
	lan := hwprofile.EthPort{Name: "eth1", Role: "lan"}
	for _, hw := range []hwprofile.Profile{
		{BoardType: "SR7100", ExplicitWANPort: true, Ports: []hwprofile.EthPort{wan, lan}},
		{BoardType: "SR7011", ExplicitWANPort: true, Ports: []hwprofile.EthPort{wan, lan}},
		{BoardType: "SR7110", ExplicitWANPort: true, Ports: []hwprofile.EthPort{wan, lan}},
		{BoardType: "SR7310", ExplicitWANPort: true, Ports: []hwprofile.EthPort{wan, lan}},
		{BoardType: "SR7410", ExplicitWANPort: true, Ports: []hwprofile.EthPort{wan, lan}},
		{BoardType: "SR1010", ExplicitWANPort: true, Ports: []hwprofile.EthPort{wan, lan}},
		{BoardType: "SR7420", Ports: []hwprofile.EthPort{wan, lan}}, // implicit eth0
		{BoardType: "SR7420", ExplicitWANPort: true, Ports: []hwprofile.EthPort{lan}},
		{BoardType: "SR7420", ExplicitWANPort: true, Ports: []hwprofile.EthPort{wan, lan, {Name: wan.Name, Role: "lan"}}},
		{BoardType: "SR7420", ExplicitWANPort: true, Ports: []hwprofile.EthPort{wan, lan, {Name: "eth2", Role: "wan"}}},
	} {
		probeCmd := newCmdFake()
		if NewZTESwitchStats(hw, probeCmd) != nil {
			t.Fatalf("unexpected switch mapping for %s: %+v", hw.BoardType, hw.Ports)
		}
		if len(probeCmd.calls) != 0 {
			t.Fatalf("unverified or invalid board %s forked switchtst: %v", hw.BoardType, probeCmd.calls)
		}
	}
	// Verified board with neither native direct reader nor /proc/laninfo/portspeed
	// must return nil rather than forking /bin/switchtst in 2s/5s hot loops.
	sr7420Cmd := fakeLinkCmd{out: map[string]string{"/bin/switchtst -gpstatics 0": switchOutput(0, 1234, 555)}}
	if NewZTESwitchStats(hwprofile.Profile{BoardType: "SR7420", ExplicitWANPort: true, Ports: []hwprofile.EthPort{wan, lan}}, sr7420Cmd) != nil {
		t.Fatal("SR7420 without native direct reader or portspeed cache must not enable subprocess polling")
	}
	sw := testSwitch(cmd)
	for _, tc := range []struct {
		iface, pinned string
		dual          bool
	}{
		{"br0", "", false}, {"wwan0", "", false}, {"ppp0", "ppp0", false}, {"nbif0", "", true},
	} {
		proc := &fakeProc{files: map[string]string{"/proc/net/dev": tc.iface + ": 20 0 0 0 0 0 0 0 30\n"}}
		m := NewMonitor(proc, tc.pinned, nil, nil)
		m.Switch = sw
		m.dualWANMeta.Enabled = tc.dual
		if got := m.Tick(); got.RxTotal != 20 || got.TxTotal != 30 {
			t.Fatalf("%+v lost original counters: %+v", tc, got)
		}
	}
	links := LinkMeter{Switch: sw}
	devs := []model.Device{{Online: true, Interface: "eth3"}, {Online: true, Interface: "eth0"}}
	links.update(devs, map[string]int{"eth3": 2, "eth0": 1}, nil, map[string]netCounters{"eth3": {}, "eth0": {}}, time.Now())
	if len(cmd.calls) != 0 || len(links.previous) != 0 {
		t.Fatalf("queried or attributed an ineligible port: %v %+v", cmd.calls, links.previous)
	}
}

func TestSwitchToDualWAN(t *testing.T) {
	now := time.Unix(1000, 0)
	proc := &fakeProc{files: map[string]string{"/proc/net/dev": netdevLine(100, 100)}}
	m := NewMonitor(proc, "", func() time.Time { return now }, nil)
	cmd := fakeLinkCmd{out: map[string]string{"/bin/switchtst -gpstatics 0": switchOutput(0, 10, 20)}}
	m.Switch = testSwitch(cmd)
	m.Tick()
	now = now.Add(time.Second)
	proc.set("/proc/net/dev", netdevLine(2000, 2000)+"ppp1: 500 0 0 0 0 0 0 0 500\n")
	if got := m.Tick(); len(got.WANs) != 2 || got.RxBps != 0 || got.TxBps != 0 || got.RxTotal != 2500 {
		t.Fatalf("physical baseline leaked into dual WAN: %+v", got)
	}
	now = now.Add(time.Second)
	cmd.out["/bin/switchtst -gpstatics 0"] = switchOutput(0, 4000, 4000)
	proc.set("/proc/net/dev", netdevLine(2100, 2100))
	if got := m.Tick(); len(got.WANs) != 0 || got.RxBps != 0 || got.TxBps != 0 || got.RxTotal != 4000 {
		t.Fatalf("logical baseline leaked into single WAN: %+v", got)
	}
}
