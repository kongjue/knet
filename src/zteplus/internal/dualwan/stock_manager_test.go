package dualwan

import (
	"context"
	"errors"
	"os/exec"
	"strings"
	"testing"
)

// fakeManager replaces sendcmd. answer is what dualwan_mgr prints; err is
// returned instead when set. ipif_mgr always prints the swapped names.
func fakeManager(t *testing.T, hasSendcmd bool, answer *string, err *error) {
	t.Helper()
	look, run := stockLookPath, stockRun
	seen := managerSeen.Load()
	t.Cleanup(func() {
		stockLookPath, stockRun = look, run
		managerSeen.Store(seen)
	})
	managerSeen.Store(false)
	stockLookPath = func(string) (string, error) {
		if !hasSendcmd {
			return "", exec.ErrNotFound
		}
		return "/usr/bin/sendcmd", nil
	}
	stockRun = func(_ context.Context, _ string, args ...string) (string, error) {
		if len(args) > 1 && args[1] == "ipif_mgr" {
			return swappedReport, nil
		}
		if *err != nil {
			return "", *err
		}
		return *answer, nil
	}
}

// swappedReady is the 19:24 layout once ppp0 got its oif rule: every rule
// for both lines is present, and WAN2's rules come first.
const swappedReady = swappedRules + "\n10030:	from all oif ppp0 lookup table.DEV.IP.IF4"

func TestManagerReadThenFails(t *testing.T) {
	answer, fail := swappedReport, error(nil)
	fakeManager(t, true, &answer, &fail)
	r := ReadStockRuntime(context.Background())
	if w, err := r.resolve(swappedReady, ""); err != nil || w.WAN1Iface != "ppp0" || w.WAN2Iface != "nbif0" {
		t.Fatal(w, err)
	}
	for _, c := range []struct {
		name   string
		answer string
		fail   error
		why    string
	}{
		{"error", "", errors.New("exit status 1"), "调用失败"},
		{"timeout", "", context.DeadlineExceeded, "调用失败"},
		{"no roles", "dualwan_mgr: busy", nil, "输出里没有主副线路"},
		{"main only", strings.Split(swappedReport, "\nSecWanLink")[0], nil, "主副线路不完整或重复"},
		{"duplicate", swappedReport + "\nMainWanLink      : [1] [DEV.IP.IF3]", nil, "主副线路不完整或重复"},
	} {
		answer, fail = c.answer, c.fail
		r := ReadStockRuntime(context.Background())
		_, err := r.resolve(swappedReady, "")
		if !IsPause(err) || !strings.Contains(err.Error(), c.why) || !strings.Contains(err.Error(), "dualwan_mgr") {
			t.Fatalf("%s: %v", c.name, err)
		}
		if _, _, legacy, err := r.Roles(); legacy || !IsPause(err) {
			t.Fatalf("%s: roles legacy=%v err=%v", c.name, legacy, err)
		}
	}
	// sendcmd vanishing after a successful read is not "no manager".
	answer, fail = swappedReport, nil
	stockLookPath = func(string) (string, error) { return "", exec.ErrNotFound }
	_, err := ReadStockRuntime(context.Background()).resolve(swappedReady, "")
	if !IsPause(err) || !strings.Contains(err.Error(), "sendcmd 已不可用") {
		t.Fatal(err)
	}
}

func TestManagerFirstCallTimesOut(t *testing.T) {
	answer, fail := "", error(context.DeadlineExceeded)
	fakeManager(t, true, &answer, &fail)
	r := ReadStockRuntime(context.Background())
	if _, err := r.resolve(swappedReady, ""); !IsPause(err) {
		t.Fatal(err)
	}
	// The usual layout is paused just the same: never guessed from order.
	if _, err := r.resolve(stockRules, ""); !IsPause(err) {
		t.Fatal(err)
	}
	if managerSeen.Load() {
		t.Fatal("a timeout counted as a successful read")
	}
	// It recovers as soon as the manager answers.
	fail = nil
	answer = swappedReport
	if w, err := ReadStockRuntime(context.Background()).resolve(swappedReady, ""); err != nil || w.WAN1Iface != "ppp0" {
		t.Fatal(w, err)
	}
}

func TestNoSendcmdKeepsRuleOrder(t *testing.T) {
	answer, fail := "", error(nil)
	fakeManager(t, false, &answer, &fail)
	r := ReadStockRuntime(context.Background())
	w, err := r.resolve(stockRules, "")
	if err != nil || w.WAN1Iface != "ppp0" || w.WAN2Iface != "nbif1" {
		t.Fatal(w, err)
	}
	if _, _, legacy, err := r.Roles(); !legacy || err != nil {
		t.Fatal(legacy, err)
	}
}

// With every rule present the rule-order fallback reads the swapped layout
// backwards; only the manager gets it right, so it pauses without one.
func TestSwappedCompleteRulesNeedManager(t *testing.T) {
	guess, err := parseIP6Rules(swappedReady, "")
	if err != nil || guess.WAN1Iface != "nbif0" {
		t.Fatalf("rule order no longer picks nbif0 first, recheck this test: %+v %v", guess, err)
	}
	answer, fail := swappedReport, error(nil)
	fakeManager(t, true, &answer, &fail)
	w, err := ReadStockRuntime(context.Background()).resolve(swappedReady, "")
	if err != nil || w.WAN1Iface != "ppp0" || w.WAN1Mark != "0x3" || w.WAN2Iface != "nbif0" || w.WAN2Mark != "0x2" {
		t.Fatal(w, err)
	}
	fail = errors.New("exit status 1")
	if _, err := ReadStockRuntime(context.Background()).resolve(swappedReady, ""); !IsPause(err) {
		t.Fatal(err)
	}
}

func TestIsPauseWrapped(t *testing.T) {
	for _, err := range []error{
		StockRuntime{why: "x"}.unreadable(),
		errRuntimeConflict,
		errors.Join(errors.New("ctx"), StockRuntime{}.unreadable()),
	} {
		if !IsPause(err) {
			t.Fatal(err)
		}
	}
	if IsPause(errors.New("IPv6：原厂主副线路对应的路由表尚未就绪")) {
		t.Fatal("a missing table is not a pause")
	}
}

// 21:24 read-only capture (LAN masked). Both families carry the oif rule
// for ppp0 once it has an address; IPv4 also has the stock "to <LAN> iif
// br0" rule into IF3, which must not count as an oif rule.
const realReport = "MainWanLink      : [1] [DEV.IP.IF4]\nSecWanLink]      : [1] [DEV.IP.IF3]\n" +
	"IF_ID:         DEV.IP.IF1\nIFName:        br0\n" +
	"IF_ID:         DEV.IP.IF3\nLOW_IF_ID:     DEV.ETH.LINK3\nIFName:        nbif0\n" +
	"IF_ID:         DEV.IP.IF4\nLOW_IF_ID:     DEV.PPP.IF1\nIFName:        ppp0\n"
const realV4Rules = `0:	from all lookup local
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
const realV6Rules = `0:	from all lookup local
10020:	from all oif nbif0 lookup table.DEV.IP.IF3
10022:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF3
10030:	from all oif ppp0 lookup table.DEV.IP.IF4
10032:	from all fwmark 0x3/0xff lookup table.DEV.IP.IF4
32766:	from all lookup main`

func TestRealLayout2124Rules(t *testing.T) {
	r := parseRuntime(realReport, realReport)
	if r.MainIface != "ppp0" || r.SecondIface != "nbif0" {
		t.Fatal(r)
	}
	for name, rules := range map[string]string{"v4": realV4Rules, "v6": realV6Rules} {
		w, err := r.resolve(rules, "")
		if err != nil || w.WAN1Iface != "ppp0" || w.WAN1Mark != "0x3" || w.WAN1Table != "table.DEV.IP.IF4" ||
			w.WAN2Iface != "nbif0" || w.WAN2Mark != "0x2" || w.WAN2Table != "table.DEV.IP.IF3" {
			t.Fatalf("%s: %+v %v", name, w, err)
		}
	}
	// Without the "iif br0" rule nothing changes.
	noIif := strings.Replace(realV4Rules, "10021:	from all to 192.168.0.0/24 iif br0 lookup table.DEV.IP.IF3\n", "", 1)
	if w, err := r.resolve(noIif, ""); err != nil || w.WAN2Iface != "nbif0" {
		t.Fatal(w, err)
	}
	names := ParseIfNames(realReport)
	if names["DEV.IP.IF3"] != "nbif0" || names["DEV.IP.IF4"] != "ppp0" || names["DEV.IP.IF1"] != "" {
		t.Fatal(names)
	}
	ppp := `<Tbl name="WANCPPP"><Row No="0"><DM name="ViewName" val="IGD.WD1.WCD1.WCPPP1"/><DM name="WANCName" val="PPPoE"/><DM name="IPInterface" val="DEV.IP.IF4"/></Row></Tbl>`
	ip := `<Tbl name="WANCIP"><Row No="0"><DM name="ViewName" val="IGD.WD2.WCD1.WCIP1"/><DM name="WANCName" val="DHCP_2"/><DM name="IPInterface" val="DEV.IP.IF3"/></Row></Tbl>`
	if wd := ParseWANDevices(ppp, ip); wd[1] != "DEV.IP.IF4" || wd[2] != "DEV.IP.IF3" {
		t.Fatal(wd)
	}
}

// Dual WAN turned off in the stock UI: the manager prints no roles and the
// rules are gone. That is "not detected" as before, not a pause, so the
// engine still applies config changes instead of freezing the old chains.
func TestManagerGoneWithRulesIsNotAPause(t *testing.T) {
	off := "0:	from all lookup local\n10010:	from all oif br0 lookup table.DEV.IP.IF1\n10012:	from all fwmark 0x1/0xff lookup table.DEV.IP.IF1\n"
	single := off + "10020:	from all oif ppp0 lookup table.DEV.IP.IF2\n10022:	from all fwmark 0x2/0xff lookup table.DEV.IP.IF2\n"
	unread := StockRuntime{why: "输出里没有主副线路"}
	for name, rules := range map[string]string{"off": off, "single": single, "empty": ""} {
		if HasTwoPolicyLines(rules) {
			t.Fatalf("%s: two lines seen", name)
		}
		if _, err := unread.resolve(rules, ""); err == nil || IsPause(err) {
			t.Fatalf("%s: %v", name, err)
		}
	}
	// Rules still complete: pause.
	if !HasTwoPolicyLines(realV4Rules) {
		t.Fatal("real rules not seen as two lines")
	}
	if _, err := unread.resolve(realV4Rules, ""); !IsPause(err) {
		t.Fatal(err)
	}
}
