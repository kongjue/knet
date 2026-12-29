package stewards

import (
	"sort"
	"strconv"
	"strings"
)

// Which kernel interface is which broadband line.
//
// A PPPoE line shows up twice: the session (ppp0) and the nbif it runs over.
// The nbif numbers are not stable: after one SR1010 reboot the DHCP line was
// nbif0 and PPPoE ran over nbif1, the reverse of the usual layout. So roles
// are taken, in order, from
//  1. the stock dual-WAN manager (dualwan_mgr + ipif_mgr), via DualWANMeta,
//     cross-checked with the stock WD1/WD2 tables and with the eth socket
//     under each line, when those can be read;
//  2. the kernel's PPPoE sessions in /proc/net/pppoe (which nbif carries one);
//  3. addresses: an nbif under a PPPoE session holds no IP of its own;
//  4. numbering (ppp<i> over nbif<i>), only when 1-3 cannot tell. A line
//     picked this way that shows no address of its own is reported as
//     unknown, never as down.

// reasonIfaceUnconfirmed: the base could not tell which interface is this line.
const reasonIfaceUnconfirmed = "iface_unconfirmed"

// pppoeUnderlaysLocked lists the devices carrying a kernel PPPoE session.
// ok is false when /proc/net/pppoe cannot be read.
func (m *Monitor) pppoeUnderlaysLocked() (map[string]bool, bool) {
	b, err := m.r.ReadFile("/proc/net/pppoe")
	if err != nil {
		return nil, false
	}
	out := map[string]bool{}
	for i, line := range strings.Split(string(b), "\n") {
		f := strings.Fields(line)
		if i == 0 || len(f) < 3 {
			continue // header: Id Address Device
		}
		out[f[2]] = true
	}
	return out, true
}

// hasOwnAddressLocked reports whether the interface itself holds a routable
// address (an L3 line, never a PPPoE underlay). Without any address probe it
// falls back to a default route, as before.
func (m *Monitor) hasOwnAddressLocked(iface string, main4, main6 map[string]bool) bool {
	switch {
	case m.addrProbe != nil:
		a := m.addrProbe(iface)
		return a.Err == nil && (a.V4 || a.V6 || a.V6Local)
	case m.ifaceIPCheck != nil:
		return m.ifaceIPCheck(iface)
	default:
		return main4[iface] || main6[iface] || m.routes.v4[iface] || m.routes.v6[iface]
	}
}

type wanRoles struct {
	wan1, wan2 string
	guessed    map[string]bool // chosen by numbering alone
	// unsure: which line is WAN1 and which is WAN2 is not known (sources
	// disagree, or two lines of one kind with nothing to tell them apart).
	// Both are then reported as unknown rather than risk a swap.
	unsure bool
}

func isPPPProto(p string) bool { return strings.EqualFold(p, "PPPoE") }

// lowerPortLocked names the eth socket an nbif sits on, from its iflink
// (shown by `ip link` as nbif1@eth0). Empty when the kernel does not say.
func (m *Monitor) lowerPortLocked(iface string, nets map[string]netCounters) string {
	link, ok := m.readSysLocked(iface, "iflink")
	if !ok || link == "" {
		return ""
	}
	if own, _ := m.readSysLocked(iface, "ifindex"); own == link {
		return ""
	}
	found := ""
	for name := range nets {
		if !strings.HasPrefix(name, "eth") {
			continue
		}
		if idx, ok := m.readSysLocked(name, "ifindex"); ok && idx == link {
			if found != "" {
				return ""
			}
			found = name
		}
	}
	return found
}

// nbifOnPortLocked reports whether an nbif runs over port. nbif numbers can
// swap after a reboot, so the kernel's iflink decides when it is readable;
// otherwise the long-standing nbif0-on-the-WAN-port assumption stays.
func (m *Monitor) nbifOnPortLocked(iface, port string, nets map[string]netCounters) bool {
	if !strings.HasPrefix(iface, "nbif") {
		return false
	}
	if lower := m.lowerPortLocked(iface, nets); lower != "" {
		return lower == port
	}
	return iface == "nbif0"
}

// portRolesLocked tells WAN1 from WAN2 by the socket each line runs over:
// the stock WAN2 socket (WanIFID) is fixed hardware, unlike nbif numbers.
func (m *Monitor) portRolesLocked(lines []string, under map[string]bool, nets map[string]netCounters, wan1Port, wan2Port string) (string, string, bool) {
	if wan2Port == "" || len(lines) != 2 {
		return "", "", false
	}
	var underlays []string
	for u := range under {
		underlays = append(underlays, u)
	}
	port := func(line string) string {
		if strings.HasPrefix(line, "ppp") {
			if len(underlays) != 1 {
				return "" // which session runs over which nbif is not known
			}
			line = underlays[0]
		}
		return m.lowerPortLocked(line, nets)
	}
	p0, p1 := port(lines[0]), port(lines[1])
	if p0 == "" || p1 == "" || p0 == p1 {
		return "", "", false
	}
	switch {
	case p1 == wan2Port && (wan1Port == "" || p0 == wan1Port):
		return lines[0], lines[1], true
	case p0 == wan2Port && (wan1Port == "" || p1 == wan1Port):
		return lines[1], lines[0], true
	}
	return "", "", false
}

func (m *Monitor) wanRolesLocked(nets map[string]netCounters, meta DualWANMeta, main4, main6 map[string]bool, wan1Port, wan2Port string) wanRoles {
	var ppps, nbifs []string
	for _, name := range []string{"ppp0", "ppp1"} {
		if _, ok := nets[name]; ok {
			ppps = append(ppps, name)
		}
	}
	for _, name := range []string{"nbif0", "nbif1"} {
		if _, ok := nets[name]; ok {
			nbifs = append(nbifs, name)
		}
	}
	guessed := map[string]bool{}
	var l3 []string // nbifs that are lines of their own
	under, underKnown := m.pppoeUnderlaysLocked()
	if underKnown && len(ppps) > 0 {
		for _, n := range nbifs {
			if !under[n] {
				l3 = append(l3, n)
			}
		}
	} else if len(ppps) == 0 {
		l3 = nbifs
	} else {
		var own, bare []string
		for _, n := range nbifs {
			if m.hasOwnAddressLocked(n, main4, main6) {
				own = append(own, n)
			} else {
				bare = append(bare, n)
			}
		}
		if len(bare) == len(ppps) {
			l3 = own // each addressless nbif carries one session
			under = map[string]bool{}
			for _, n := range bare {
				under[n] = true
			}
		} else {
			// Fall back to ppp<i> over nbif<i>.
			for _, n := range nbifs {
				if !slicesContains(ppps, "ppp"+strings.TrimPrefix(n, "nbif")) {
					l3 = append(l3, n)
					guessed[n] = true
				}
			}
		}
	}
	if len(ppps) == 0 {
		under = nil
	}
	lines := append(append([]string(nil), ppps...), l3...)
	r := wanRoles{guessed: guessed}

	// Sources that name both lines, most direct first. One naming an
	// interface that is not there is stale (or that line is down) and is
	// not used; roles read before the interfaces changed are not used.
	present := func(a, b string) bool {
		_, okA := nets[a]
		_, okB := nets[b]
		return okA && okB && a != b && !isExcludedWAN(a) && !isExcludedWAN(b)
	}
	// The stock manager comes first: the same source internal/dualwan
	// trusts for its rules. Any other source that disagrees makes both
	// lines unknown instead of picking one.
	var named [][2]string
	if !m.dualWANStale && present(meta.MainIface, meta.SecondIface) {
		named = append(named, [2]string{meta.MainIface, meta.SecondIface})
	}
	// A manager answer naming an interface that is gone means the stock
	// state is mid-change (e.g. switching PPPoE to DHCP); WD1/WD2 from the
	// same read are not trusted alone then.
	managerGone := meta.MainIface != "" && meta.SecondIface != "" && !present(meta.MainIface, meta.SecondIface)
	if !m.dualWANStale && !managerGone && present(meta.WD1Iface, meta.WD2Iface) {
		named = append(named, [2]string{meta.WD1Iface, meta.WD2Iface})
	}
	if a, b, ok := m.portRolesLocked(lines, under, nets, wan1Port, wan2Port); ok {
		named = append(named, [2]string{a, b})
	}
	if len(named) > 0 {
		r.wan1, r.wan2 = named[0][0], named[0][1]
		for _, p := range named[1:] {
			if p != named[0] {
				r.unsure = true
			}
		}
		r.guessed = map[string]bool{}
		return r
	}

	if p1, p2 := meta.WAN1Proto, meta.WAN2Proto; !m.dualWANStale && p1 != "" && p2 != "" && isPPPProto(p1) != isPPPProto(p2) {
		// One line is PPPoE and the other is not: the stock WAN tables say which.
		// Never pick by order between two candidates of one kind: keep only
		// those with an address of its own (an idle PPPoE underlay has none),
		// and give up unless exactly one is left.
		pick := func(ppp bool) string {
			var all, own []string
			for _, l := range lines {
				if strings.HasPrefix(l, "ppp") == ppp {
					all = append(all, l)
					if m.hasOwnAddressLocked(l, main4, main6) {
						own = append(own, l)
					}
				}
			}
			switch {
			case len(all) == 1:
				return all[0]
			case len(own) == 1:
				return own[0]
			case len(all) == 0 && ppp:
				return "ppp0" // the session is gone: report the line as missing
			}
			return ""
		}
		r.wan1, r.wan2 = pick(isPPPProto(p1)), pick(isPPPProto(p2))
		if r.wan1 != "" && r.wan2 != "" {
			return r
		}
	}
	if len(lines) == 1 {
		if w := m.detectWANLocked(nets); w != lines[0] && !isExcludedWAN(w) {
			lines = append([]string{w}, lines...)
		}
	}
	if len(lines) >= 2 {
		r.wan1, r.wan2 = lines[0], lines[1]
		// Two DHCP (or two PPPoE) lines: numbers say nothing about roles.
		r.unsure = strings.HasPrefix(r.wan1, "ppp") == strings.HasPrefix(r.wan2, "ppp")
	} else if len(lines) == 1 {
		r.wan1 = lines[0]
	}
	return r
}

func slicesContains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

// resolveWANSlotsLocked discovers the independent logical WAN lines without
// double-counting a PPPoE session and its nbif. Returns nil when single-WAN
// mode applies so callers keep the legacy shape.
func (m *Monitor) resolveWANSlotsLocked(nets map[string]netCounters, meta DualWANMeta) []wanSlot {
	if m.pinnedIface != "" {
		return nil
	}
	_, hasPPP0 := nets["ppp0"]
	_, hasPPP1 := nets["ppp1"]
	_, hasNBIF0 := nets["nbif0"]
	_, hasNBIF1 := nets["nbif1"]

	// A single WAN needs no per-link route map. Let detectWANLocked read
	// just the first usable default route on the common path.
	checkNBIF := !meta.Enabled && !hasPPP1
	if checkNBIF && (!hasNBIF1 || (!hasPPP0 && !hasNBIF0)) {
		return nil
	}
	main4, main6 := m.mainDefaultsLocked()
	wan1Port := ""
	if m.Switch != nil {
		wan1Port = m.Switch.wan
	}
	roles := m.wanRolesLocked(nets, meta, main4, main6, wan1Port, wan2PortName(meta))
	if roles.wan1 == "" || roles.wan2 == "" || roles.wan1 == roles.wan2 {
		return nil
	}
	// Without stock dual WAN, a second line must show an address of its own;
	// an nbif under a PPPoE session never does.
	if checkNBIF && !m.hasOwnAddressLocked(roles.wan2, main4, main6) {
		return nil
	}

	proto := func(iface, stock string) string {
		if stock != "" {
			return stock
		}
		if strings.HasPrefix(iface, "ppp") {
			return "PPPoE"
		}
		if strings.HasPrefix(iface, "nbif") {
			return "DHCP"
		}
		return ""
	}
	wan1Proto, wan2Proto := meta.WAN1Proto, meta.WAN2Proto
	if wan1Proto != "" && isPPPProto(wan1Proto) != strings.HasPrefix(roles.wan1, "ppp") {
		wan1Proto = "" // the stock table and the interface disagree; say what the interface is
	}
	if wan2Proto != "" && isPPPProto(wan2Proto) != strings.HasPrefix(roles.wan2, "ppp") {
		wan2Proto = ""
	}
	slots := []wanSlot{
		m.slotLocked(wanSlot{ID: "wan1", Label: "WAN1", Iface: roles.wan1, Proto: proto(roles.wan1, wan1Proto), Role: "primary"}, wan1Port, nets, main4, main6),
		m.slotLocked(wanSlot{ID: "wan2", Label: "WAN2", Iface: roles.wan2, Proto: proto(roles.wan2, wan2Proto), Role: "secondary"}, wan2PortName(meta), nets, main4, main6),
	}
	for i := range slots {
		sl := &slots[i]
		if roles.unsure && sl.State.Reason != reasonNoCarrier {
			sl.State = lineState{State: WANStateUnknown, Reason: reasonIfaceUnconfirmed}
			sl.Up = false
			continue
		}
		// A pulled cable on the line's socket stands whichever nbif it is.
		if roles.guessed[sl.Iface] && sl.State.State != WANStateUp && sl.State.Reason != reasonNoCarrier {
			sl.State = lineState{State: WANStateUnknown, Reason: reasonIfaceUnconfirmed}
			sl.Up = false
		}
	}

	// Also pick up any additional active ppp2+ interfaces cleanly.
	used := map[string]bool{roles.wan1: true, roles.wan2: true}
	var extras []string
	for name := range nets {
		if !used[name] && strings.HasPrefix(name, "ppp") && name != "ppp0" && name != "ppp1" {
			extras = append(extras, name)
		}
	}
	sort.Strings(extras)
	for _, ex := range extras {
		idx := len(slots) + 1
		slots = append(slots, m.slotLocked(wanSlot{
			ID:    "wan" + strconv.Itoa(idx),
			Label: "WAN" + strconv.Itoa(idx),
			Iface: ex,
			Proto: "PPPoE",
			Role:  "secondary",
		}, "", nets, main4, main6))
	}
	return slots
}
