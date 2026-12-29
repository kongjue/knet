package dualwan

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"regexp"
	"strings"
	"sync/atomic"
	"time"
)

// SR1010 emits "SecWanLink]" (including the unmatched bracket).
var stockRole = regexp.MustCompile(`(?m)^[ \t]*(MainWanLink|SecWanLink)\]?[ \t]*:[ \t]*\[([01])\][ \t]*\[(DEV\.IP\.IF[0-9]+)\][ \t\r]*$`)

type StockRuntime struct {
	Main, Second           string
	MainUp, SecondUp       bool
	MainIface, SecondIface string

	state managerState // how the manager answered; not part of the status JSON
	why   string       // what went wrong when it could not be read
}

// managerState records whether roles may come from anything but the stock
// manager. The zero value never allows guessing.
type managerState uint8

const (
	managerUnread managerState = iota // failed, timed out, incomplete, or not asked
	managerOK
	managerAbsent // no sendcmd on this host: other models keep the rule-order fallback
)

// errManagerUnreadable pauses rule updates. Without the manager, rule
// priority is all that is left, and after one SR1010 reboot the second
// line's rules came first: guessing from it would send devices out of the
// wrong line.
var errManagerUnreadable = errors.New("读不到原厂双 WAN 管理器（dualwan_mgr），无法确认主副线路，暂停本轮分流更新")

// IsPause reports whether err means "keep what is in place, change nothing
// this round": the manager disagrees with the kernel, or cannot be read.
func IsPause(err error) bool {
	return errors.Is(err, errRuntimeConflict) || errors.Is(err, errManagerUnreadable)
}

func (r StockRuntime) unreadable() error {
	if r.why == "" {
		return errManagerUnreadable
	}
	return fmt.Errorf("%w（%s）", errManagerUnreadable, r.why)
}

// HasTwoPolicyLines reports whether `ip rule` output holds at least two
// WAN policy tables, each with an oif and a fwmark lookup (br0 and other LAN
// tables excluded). Without that, stock dual WAN is not running.
func HasTwoPolicyLines(raw string) bool {
	_, err := parseIP6Rules(raw, "")
	return err == nil
}

// Roles returns the manager's main and second policy tables
// ("table.DEV.IP.IFn"). legacy is true only on a host without sendcmd,
// where rule order is still used. err is set when the manager could not be
// read: callers must pause rather than guess.
func (r StockRuntime) Roles() (main, second string, legacy bool, err error) {
	switch {
	case r.Main != "" && r.Second != "":
		return "table." + r.Main, "table." + r.Second, false, nil
	case r.state == managerAbsent:
		return "", "", true, nil
	}
	return "", "", false, r.unreadable()
}

// Hooks for tests; managerSeen is per process. Once the manager has answered,
// a later failure is never taken for a host without one.
var (
	stockLookPath = exec.LookPath
	stockRun      = runCmd
	managerSeen   atomic.Bool
)

func parseRuntime(status, interfaces string) StockRuntime {
	var r StockRuntime
	for _, row := range stockRole.FindAllStringSubmatch(status, -1) {
		if row[1] == "MainWanLink" {
			if r.Main != "" {
				return StockRuntime{}
			}
			r.Main, r.MainUp = row[3], row[2] == "1"
		} else {
			if r.Second != "" {
				return StockRuntime{}
			}
			r.Second, r.SecondUp = row[3], row[2] == "1"
		}
	}
	if r.Main == "" || r.Second == "" || r.Main == r.Second {
		return StockRuntime{}
	}
	var id string
	for _, line := range strings.Split(interfaces, "\n") {
		k, v, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		v = strings.TrimSpace(v)
		switch strings.TrimSpace(k) {
		case "IF_ID":
			id = v
		case "IFName":
			if ifaceRE.MatchString(v) && v != "lo" && v != "br0" {
				switch id {
				case r.Main:
					r.MainIface = v
				case r.Second:
					r.SecondIface = v
				}
			}
			id = ""
		}
	}
	r.state = managerOK
	return r
}

func readRuntime(ctx context.Context) StockRuntime {
	r, _ := readIdentity(ctx)
	return r
}

// readIdentity asks dualwan_mgr for the roles and ipif_mgr for interface
// names. Only a missing sendcmd counts as "no manager": what a firmware
// without the dualwan_mgr module prints has never been seen, so any other
// failure or unparsable answer is treated as unreadable.
func readIdentity(ctx context.Context) (StockRuntime, map[string]string) {
	if _, err := stockLookPath("sendcmd"); err != nil {
		if managerSeen.Load() {
			return StockRuntime{why: "sendcmd 已不可用"}, nil
		}
		return StockRuntime{state: managerAbsent}, nil
	}
	out, err := stockRun(ctx, "sendcmd", "1", "dualwan_mgr", "show")
	if err != nil {
		return StockRuntime{why: "调用失败：" + err.Error()}, nil
	}
	if !stockRole.MatchString(out) {
		return StockRuntime{why: "输出里没有主副线路"}, nil
	}
	names, _ := stockRun(ctx, "sendcmd", "1", "ipif_mgr", "show", "ipif")
	r := parseRuntime(out, names)
	if r.Main == "" {
		return StockRuntime{why: "主副线路不完整或重复"}, ParseIfNames(names)
	}
	r.state = managerOK
	managerSeen.Store(true)
	return r, ParseIfNames(names)
}

// Exclude other policy tables before selecting roles. A running manager's
// positive identification must agree with both the kernel and any override.
func (r StockRuntime) resolve(raw, override string) (WANInfo, error) {
	if r.Main == "" {
		// Pause only while the kernel still has two complete lines. With
		// fewer, dual WAN is off (or a line was removed): report it as not
		// detected, as before, so config changes still apply.
		if r.state != managerAbsent && HasTwoPolicyLines(raw) {
			return WANInfo{}, r.unreadable()
		}
		return parseIP6Rules(raw, override)
	}
	var rows [2][]string
	for _, line := range strings.Split(raw, "\n") {
		f := strings.Fields(line)
		for i := 0; i+1 < len(f); i++ {
			if f[i] != "lookup" {
				continue
			}
			switch f[i+1] {
			case "table." + r.Main:
				rows[0] = append(rows[0], line)
			case "table." + r.Second:
				rows[1] = append(rows[1], line)
			}
			break
		}
	}
	w, err := parseIP6Rules(strings.Join(append(rows[0], rows[1]...), "\n"), "")
	if err != nil {
		// Name the table that lacks rules, so a family without them (e.g. a
		// WAN2 without IPv6) is not read as a slow boot.
		var missing []string
		for k, name := range []string{r.Main, r.Second} {
			if !complete(rows[k]) {
				if iface := []string{r.MainIface, r.SecondIface}[k]; iface != "" {
					name += "（" + iface + "）"
				}
				missing = append(missing, "table."+name)
			}
		}
		if len(missing) == 0 {
			return WANInfo{}, fmt.Errorf("原厂主副线路对应的路由表尚未就绪")
		}
		return WANInfo{}, fmt.Errorf("原厂主副线路对应的路由表尚未就绪：%s 缺少 oif/fwmark 规则", strings.Join(missing, "、"))
	}
	if w.WAN1Iface == w.WAN2Iface || w.WAN1Mark == w.WAN2Mark ||
		(override != "" && override != w.WAN2Iface) || (r.MainIface != "" && r.MainIface != w.WAN1Iface) || (r.SecondIface != "" && r.SecondIface != w.WAN2Iface) {
		return WANInfo{}, errRuntimeConflict
	}
	return w, nil
}

// complete reports whether rows hold both an oif and a fwmark lookup.
func complete(rows []string) bool {
	var oif, mark bool
	for _, line := range rows {
		if strings.Contains(line, "unreachable") || strings.Contains(line, "prohibit") {
			continue
		}
		f := strings.Fields(line)
		for i := 0; i+2 < len(f); i++ {
			if f[i+2] == "lookup" {
				oif = oif || f[i] == "oif"
				mark = mark || f[i] == "fwmark"
			}
		}
	}
	return oif && mark
}

var errRuntimeConflict = errors.New("原厂接口、指定网卡或路由标记不一致，暂停本轮分流更新")

// ReadStockRuntime asks the stock dual-WAN manager which policy tables and
// interfaces are the main and the second line. Zero when it cannot tell.
func ReadStockRuntime(ctx context.Context) StockRuntime {
	cctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	return readRuntime(cctx)
}

// ParseStockRuntime parses `sendcmd 1 dualwan_mgr show` and
// `sendcmd 1 ipif_mgr show ipif`.
func ParseStockRuntime(status, interfaces string) StockRuntime {
	return parseRuntime(status, interfaces)
}

// ParseIfNames maps stock IP interface IDs (DEV.IP.IFn) to kernel names from
// `sendcmd 1 ipif_mgr show ipif`. br0 and lo are left out.
func ParseIfNames(interfaces string) map[string]string {
	out := map[string]string{}
	var id string
	for _, line := range strings.Split(interfaces, "\n") {
		k, v, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		v = strings.TrimSpace(v)
		switch strings.TrimSpace(k) {
		case "IF_ID":
			id = v
		case "IFName":
			if id != "" && ifaceRE.MatchString(v) && v != "lo" && v != "br0" {
				if old, dup := out[id]; dup && old != v {
					out[id] = "" // ambiguous
				} else {
					out[id] = v
				}
			}
			id = ""
		}
	}
	for k, v := range out {
		if v == "" {
			delete(out, k)
		}
	}
	return out
}

var (
	wanDeviceRE = regexp.MustCompile(`^IGD\.WD([0-9]+)\.`)
	ipIfIDRE    = regexp.MustCompile(`^DEV\.IP\.IF[0-9]+$`)
	tblRowRE    = regexp.MustCompile(`(?s)<Row\b[^>]*>(.*?)</Row>`)
	tblDMRE     = regexp.MustCompile(`<DM\s+name="([^"]+)"\s+val="([^"]*)"`)
)

// ParseWANDevices maps the stock WAN device number (IGD.WD1 = the WAN1
// socket's connection, IGD.WD2 = WAN2's) to its IP interface ID, from the
// WANCPPP and WANCIP tables. Only rows whose IPInterface looks like
// DEV.IP.IFn count; a device with two different interfaces is left out.
// Format confirmed read-only on an SR1010 (2026-12-29 21:24): WANCPPP
// ViewName=IGD.WD1.WCD1.WCPPP1 IPInterface=DEV.IP.IF4, WANCIP
// ViewName=IGD.WD2.WCD1.WCIP1 IPInterface=DEV.IP.IF3. Callers still
// cross-check it with the stock manager.
func ParseWANDevices(tables ...string) map[int]string {
	out := map[int]string{}
	bad := map[int]bool{}
	for _, t := range tables {
		for _, row := range tblRowRE.FindAllStringSubmatch(t, -1) {
			f := map[string]string{}
			for _, dm := range tblDMRE.FindAllStringSubmatch(row[1], -1) {
				f[dm[1]] = strings.TrimSpace(dm[2])
			}
			m := wanDeviceRE.FindStringSubmatch(f["ViewName"])
			id := f["IPInterface"]
			if m == nil || !ipIfIDRE.MatchString(id) || f["Enable"] == "0" {
				continue
			}
			wd := int(m[1][0] - '0')
			if len(m[1]) != 1 || wd < 1 {
				continue
			}
			if old, ok := out[wd]; ok && old != id {
				bad[wd] = true
			}
			out[wd] = id
		}
	}
	for wd := range bad {
		delete(out, wd)
	}
	return out
}

// ReadStockIdentity runs dualwan_mgr and ipif_mgr once and returns the
// manager's roles and the full interface name map.
func ReadStockIdentity(ctx context.Context) (StockRuntime, map[string]string) {
	cctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	return readIdentity(cctx)
}
