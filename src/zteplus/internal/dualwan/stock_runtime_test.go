package dualwan

import (
	"slices"
	"strings"
	"testing"
)

// Filtered read-only SR1010 output. The two families had identical rules.
const stockReport = `MainWanLink      : [1] [DEV.IP.IF2]
SecWanLink]      : [1] [DEV.IP.IF3]
IF_ID:         DEV.IP.IF1
IFName:        br0
IF_ID:         DEV.IP.IF2
IFName:        ppp0
IF_ID:         DEV.IP.IF3
IFName:        nbif1`
const stockRules = `10020:	from all oif ppp0 lookup table.DEV.IP.IF2
10022:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF2
10023:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF2 unreachable
10030:	from all oif nbif1 lookup table.DEV.IP.IF3
10032:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF3
10033:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF3 unreachable`

func TestStockRoles(t *testing.T) {
	r := parseRuntime(stockReport, stockReport)
	if !r.MainUp || !r.SecondUp || r.MainIface != "ppp0" || r.SecondIface != "nbif1" {
		t.Fatal(r)
	}
	shuffled := strings.Split(stockRules, "\n")
	slices.Reverse(shuffled)
	other := "from all oif test0 lookup table.DEV.IP.IF5\nfrom all fwmark 0x5/0xff lookup table.DEV.IP.IF5\n"
	for _, sample := range []string{stockRules, other + strings.Join(shuffled, "\n")} {
		w, err := r.resolve(sample, "")
		if err != nil || w.WAN1Iface != "ppp0" || w.WAN2Iface != "nbif1" || w.WAN2Mark != "0x3" {
			t.Fatal(w, err)
		}
	}
	if _, err := r.resolve(stockRules, "ppp0"); err == nil {
		t.Fatal("accepted swapped manual override")
	}
	if _, err := r.resolve(strings.ReplaceAll(stockRules, "nbif1", "test1"), ""); err == nil {
		t.Fatal("accepted interface conflict")
	}
	if _, err := r.resolve(strings.ReplaceAll(stockRules, "0x3", "0x2"), ""); err == nil {
		t.Fatal("accepted duplicate mark")
	}
}
func TestMissingRuntime(t *testing.T) {
	// A host without sendcmd keeps the rule-order fallback.
	r := StockRuntime{state: managerAbsent}
	if _, err := r.resolve(stockRules, ""); err != nil {
		t.Fatal(err)
	}
	// An answer that cannot be parsed is not "no manager".
	if _, err := parseRuntime("unsupported", "").resolve(stockRules, ""); !IsPause(err) {
		t.Fatal(err)
	}
	r = parseRuntime(strings.Replace(stockReport, "[1] [DEV.IP.IF3]", "[0] [DEV.IP.IF3]", 1), stockReport)
	if r.SecondUp || !r.MainUp || r.Second != "DEV.IP.IF3" {
		t.Fatal(r)
	}
	if _, err := r.resolve(strings.Split(stockRules, "10030:")[0], ""); err == nil {
		t.Fatal("missing secondary route")
	}
}

// A family with rules for only one stock table (e.g. WAN2 without IPv6) is
// named in the error and still refused.
func TestResolveNamesMissingTable(t *testing.T) {
	r := parseRuntime(stockReport, stockReport)
	onlyMain := strings.Split(stockRules, "10030:")[0]
	_, err := r.resolve(onlyMain, "")
	if err == nil || !strings.Contains(err.Error(), "table.DEV.IP.IF3") || strings.Contains(err.Error(), "table.DEV.IP.IF2") {
		t.Fatal(err)
	}
	if _, err := r.resolve("", ""); err == nil || !strings.Contains(err.Error(), "table.DEV.IP.IF2（ppp0）、table.DEV.IP.IF3（nbif1）") {
		t.Fatal(err)
	}
	// A fwmark rule without the oif rule is not enough either.
	noOif := strings.ReplaceAll(stockRules, "10030:	from all oif nbif1 lookup table.DEV.IP.IF3\n", "")
	if _, err := r.resolve(noOif, ""); err == nil || !strings.Contains(err.Error(), "table.DEV.IP.IF3") {
		t.Fatal(err)
	}
}

// Read-only capture after a reboot on 2026-12-29 (addresses masked): the
// DHCP WAN2 came up as nbif0 and PPPoE ran over nbif1; the stock tables
// and marks are the reverse of stockReport (main=IF4/0x3, second=IF3/0x2).
const swappedReport = `MainWanLink      : [1] [DEV.IP.IF4]
SecWanLink]      : [1] [DEV.IP.IF3]
IF_ID:         DEV.IP.IF1
IFName:        br0
IF_ID:         DEV.IP.IF3
IFName:        nbif0
IF_ID:         DEV.IP.IF4
IFName:        ppp0`
const swappedRules = `10020:	from all oif nbif0 lookup table.DEV.IP.IF3
10021:	from 10.1.0.2 lookup table.DEV.IP.IF3
10022:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF3
10023:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF3 unreachable
10032:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF4
10033:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF4 unreachable`

func TestSwappedLayoutRoles(t *testing.T) {
	r := parseRuntime(swappedReport, swappedReport)
	if r.MainIface != "ppp0" || r.SecondIface != "nbif0" || r.Main != "DEV.IP.IF4" {
		t.Fatal(r)
	}
	// As captured: the main line has no oif rule (ppp0 had no address).
	// Both families looked the same, so this is the IPv4 and the IPv6 case.
	_, err := r.resolve(swappedRules, "")
	if err == nil || !strings.Contains(err.Error(), "table.DEV.IP.IF4（ppp0）") || strings.Contains(err.Error(), "IF3") {
		t.Fatal(err)
	}
	// Once the stock firmware adds the oif rule, roles follow the manager,
	// not rule priority (nbif0's rules come first) and not the old marks.
	ready := swappedRules + "\n10030:	from all oif ppp0 lookup table.DEV.IP.IF4"
	for _, sample := range []string{ready, strings.Join(reverse(strings.Split(ready, "\n")), "\n")} {
		w, err := r.resolve(sample, "")
		if err != nil || w.WAN1Iface != "ppp0" || w.WAN1Mark != "0x3" || w.WAN1Table != "table.DEV.IP.IF4" ||
			w.WAN2Iface != "nbif0" || w.WAN2Mark != "0x2" || w.WAN2Table != "table.DEV.IP.IF3" {
			t.Fatal(w, err)
		}
	}
	if _, err := r.resolve(ready, "nbif0"); err != nil {
		t.Fatal(err)
	}
	if _, err := r.resolve(ready, "nbif1"); err == nil {
		t.Fatal("accepted the old WAN2 name as override")
	}
	if _, err := r.resolve(ready, "ppp0"); err == nil {
		t.Fatal("accepted swapped manual override")
	}
	// A manager still naming the pre-reboot interface must stop the update.
	stale := parseRuntime(swappedReport, strings.Replace(swappedReport, "nbif0", "nbif1", 1))
	if _, err := stale.resolve(ready, ""); err != errRuntimeConflict {
		t.Fatal(err)
	}
}

// Devices sent to WAN2 must get WAN2's mark and egress, whatever its number.
func TestSwappedLayoutRuleMarks(t *testing.T) {
	r := parseRuntime(swappedReport, swappedReport)
	w, err := r.resolve(swappedRules+"\n10030:	from all oif ppp0 lookup table.DEV.IP.IF4", "")
	if err != nil {
		t.Fatal(err)
	}
	c := DefaultConfig()
	c.Manager.Mode = "stock" // no default overlay: only this device's rules
	c.Manager.V4 = map[string]string{testMAC: "wan2"}
	c.Wan1Devices = []string{testMAC}
	var s SyncSnapshot
	s.Manager.Hardware = Hardware{true, true, 1, "设备绑定"}
	for i := range s.Manager.Links {
		s.Manager.Links[i].Ready = true
	}
	p4 := plan(c, s, false, nil)
	mark := strings.Join(p4.rules(w, false, false), " ")
	if !strings.Contains(mark, testMAC+" -j MARK --set-xmark 0x2/0xff") || strings.Contains(mark, "0x3/0xff") {
		t.Fatal(mark)
	}
	if guard := strings.Join(p4.rules(w, false, true), " "); !strings.Contains(guard, testMAC+" ! -o nbif0 -j DROP") {
		t.Fatal(guard)
	}
	v6 := strings.Join(plan(c, s, true, nil).rules(w, true, false), " ")
	if !strings.Contains(v6, testMAC+" -j MARK --set-xmark 0x3/0xff") {
		t.Fatal(v6)
	}
}

func reverse(s []string) []string {
	out := make([]string, len(s))
	for i, v := range s {
		out[len(s)-1-i] = v
	}
	return out
}

// 20:54: the main line switched to DHCP. nbif1 (recreated) is the main line
// in IF4, nbif0 stays second in IF3. IPv6 rules are complete, IPv4 lacks the
// oif rule for IF4.
const dualDHCPReport = `MainWanLink      : [1] [DEV.IP.IF4]
SecWanLink]      : [1] [DEV.IP.IF3]
IF_ID:         DEV.IP.IF3
IFName:        nbif0
IF_ID:         DEV.IP.IF4
IFName:        nbif1`
const dualDHCPv4Rules = `10020:	from all oif nbif0 lookup table.DEV.IP.IF3
10022:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF3
10032:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF4
10033:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF4 unreachable`
const dualDHCPv6Rules = dualDHCPv4Rules + "\n10030:	from all oif nbif1 lookup table.DEV.IP.IF4"

func TestDualDHCPSwitchRoles(t *testing.T) {
	r := parseRuntime(dualDHCPReport, dualDHCPReport)
	if _, err := r.resolve(dualDHCPv4Rules, ""); err == nil || !strings.Contains(err.Error(), "table.DEV.IP.IF4（nbif1）") {
		t.Fatal(err)
	}
	w, err := r.resolve(dualDHCPv6Rules, "")
	if err != nil || w.WAN1Iface != "nbif1" || w.WAN1Mark != "0x3" || w.WAN2Iface != "nbif0" || w.WAN2Mark != "0x2" {
		t.Fatal(w, err)
	}
	// A manager answer from before the switch (main still ppp0) is refused.
	before := parseRuntime(swappedReport, swappedReport)
	if _, err := before.resolve(dualDHCPv6Rules, ""); err != errRuntimeConflict {
		t.Fatal(err)
	}
	// A manager that kept the old numbering for the recreated interface too.
	stale := parseRuntime(dualDHCPReport, strings.NewReplacer("nbif0", "nbif1", "nbif1", "nbif0").Replace(dualDHCPReport))
	if _, err := stale.resolve(dualDHCPv6Rules, ""); err != errRuntimeConflict {
		t.Fatal(err)
	}
}

func TestParseWANDevicesAndNames(t *testing.T) {
	ip := `<Tbl name="WANCIP" RowCount="2"><Row No="0"><DM name="ViewName" val="IGD.WD1.WCD1.WCIP1"/><DM name="WANCName" val="DHCP"/><DM name="IPInterface" val="DEV.IP.IF4"/></Row>` +
		`<Row No="1"><DM name="ViewName" val="IGD.WD2.WCD1.WCIP1"/><DM name="WANCName" val="DHCP_2"/><DM name="IPInterface" val="DEV.IP.IF3"/></Row></Tbl>`
	got := ParseWANDevices(`<Tbl name="WANCPPP" RowCount="0"></Tbl>`, ip)
	if got[1] != "DEV.IP.IF4" || got[2] != "DEV.IP.IF3" || len(got) != 2 {
		t.Fatal(got)
	}
	// A value in another format, a disabled row, or two interfaces for one
	// WAN device are not used.
	odd := strings.Replace(ip, `val="DEV.IP.IF4"`, `val="IGD.WD1.WCD1.WCIP1"`, 1)
	if got := ParseWANDevices(odd); got[1] != "" {
		t.Fatal(got)
	}
	ppp := `<Tbl name="WANCPPP"><Row No="0"><DM name="ViewName" val="IGD.WD1.WCD1.WCPPP1"/><DM name="IPInterface" val="DEV.IP.IF5"/></Row></Tbl>`
	if got := ParseWANDevices(ppp, ip); got[1] != "" || got[2] != "DEV.IP.IF3" {
		t.Fatal(got)
	}
	off := strings.Replace(ppp, `<DM name="IPInterface"`, `<DM name="Enable" val="0"/><DM name="IPInterface"`, 1)
	if got := ParseWANDevices(off, ip); got[1] != "DEV.IP.IF4" {
		t.Fatal(got)
	}
	names := ParseIfNames(dualDHCPReport + "\nIF_ID: DEV.IP.IF1\nIFName: br0")
	if names["DEV.IP.IF3"] != "nbif0" || names["DEV.IP.IF4"] != "nbif1" || names["DEV.IP.IF1"] != "" {
		t.Fatal(names)
	}
}

// 21:00, both lines up again with the main line back on PPPoE (shape of the
// read-only output, values masked). linkState's legend is misleading on this
// firmware and is ignored; each WanLink's own [0/1] is what is parsed.
const bothUpReport = `linkState        : [3] (0:main,1:sec,2:both,3:no link)
MainWanLink      : [1] [DEV.IP.IF4]
SecWanLink]      : [1] [DEV.IP.IF3]
default route    : [DEV.IP.IF4]`
const bothUpIfs = `IF_ID:         DEV.IP.IF3
IFName:        nbif0
LOW:           DEV.ETH.LINK3
IF_ID:         DEV.IP.IF4
IFName:        ppp0
LOW:           DEV.PPP.IF1`

func TestBothUpAfterSwitchBack(t *testing.T) {
	r := parseRuntime(bothUpReport, bothUpIfs)
	if r.Main != "DEV.IP.IF4" || r.Second != "DEV.IP.IF3" || !r.MainUp || !r.SecondUp || r.MainIface != "ppp0" || r.SecondIface != "nbif0" {
		t.Fatal(r)
	}
	rules := swappedRules + "\n10030:	from all oif ppp0 lookup table.DEV.IP.IF4"
	w, err := r.resolve(rules, "")
	if err != nil || w.WAN1Iface != "ppp0" || w.WAN1Mark != "0x3" || w.WAN2Iface != "nbif0" || w.WAN2Mark != "0x2" {
		t.Fatal(w, err)
	}
	if n := ParseIfNames(bothUpIfs); n["DEV.IP.IF4"] != "ppp0" || n["DEV.IP.IF3"] != "nbif0" {
		t.Fatal(n)
	}
}
