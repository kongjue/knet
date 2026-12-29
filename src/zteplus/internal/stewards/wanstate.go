package stewards

import (
	"context"
	"errors"
	"net"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// Per-line state in dual-WAN mode. "up" and "down" need evidence from the
// kernel; anything the base could not read stays "unknown".
const (
	WANStateUp      = "up"
	WANStateDown    = "down"
	WANStateUnknown = "unknown"
)

// Reasons behind a line state, reported as state_reason.
const (
	reasonDefaultRoute = "default_route" // default route in the main table
	reasonPolicyRoute  = "policy_route"  // default route in a policy table (stock dual WAN)
	reasonAddress      = "address"       // routable address, no default route seen
	reasonCarrier      = "carrier"       // no address probe; carrier only
	reasonNoCarrier    = "no_carrier"    // the interface or its physical port has no link
	reasonIfaceMissing = "iface_missing" // the interface is gone (e.g. PPPoE session ended)
	reasonNoAddress    = "no_address"    // readable, but neither address nor default route
	reasonReadFailed   = "read_failed"   // address or route tables could not be read
)

// IfaceAddrs is what the kernel reports for one interface. Err is set when
// it could not be read; then the flags say nothing. V4 counts private and
// CGNAT addresses too (most WAN leases are one). V6 is a global address;
// a ULA (fd00::/8, fc00::/7) alone reaches no internet and only sets
// V6Local, which still shows the interface is a line of its own.
type IfaceAddrs struct {
	V4, V6  bool
	V6Local bool
	Err     error
}

// isULA reports fc00::/7 (unique local) IPv6 addresses.
func isULA(ip net.IP) bool {
	return ip.To4() == nil && len(ip) == net.IPv6len && ip[0]&0xfe == 0xfc
}

// IfaceAddrProbe reports routable addresses on an interface and whether the
// read worked. It replaces IfaceIPChecker when set.
type IfaceAddrProbe func(iface string) IfaceAddrs

// PolicyRouteReader returns the output of `ip -4 route show table all` and
// `ip -6 route show table all`. Stock dual WAN keeps WAN2's default route in
// its own table, which /proc/net/route (main table only) never shows.
type PolicyRouteReader func(ctx context.Context) (v4, v6 string, err error)

const policyRouteTTL = 10 * time.Second

// DefaultIfaceAddrs reads interface addresses via Go's net package and keeps
// read errors apart from an empty result.
func DefaultIfaceAddrs(iface string) IfaceAddrs {
	if strings.TrimSpace(iface) == "" {
		return IfaceAddrs{Err: errors.New("empty interface")}
	}
	ifi, err := net.InterfaceByName(iface)
	if err != nil {
		return IfaceAddrs{Err: err}
	}
	if ifi.Flags&net.FlagUp == 0 {
		return IfaceAddrs{}
	}
	addrs, err := ifi.Addrs()
	if err != nil {
		return IfaceAddrs{Err: err}
	}
	var out IfaceAddrs
	for _, a := range addrs {
		var ip net.IP
		switch v := a.(type) {
		case *net.IPNet:
			ip = v.IP
		case *net.IPAddr:
			ip = v.IP
		}
		if ip == nil || ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
			continue
		}
		switch {
		case ip.To4() != nil:
			out.V4 = true
		case isULA(ip):
			out.V6Local = true
		default:
			out.V6 = true
		}
	}
	return out
}

// NewIPRouteReader reads every routing table with iproute2. It returns nil
// when `ip` is missing, so the monitor keeps main-table evidence only.
func NewIPRouteReader() PolicyRouteReader {
	if _, err := exec.LookPath("ip"); err != nil {
		return nil
	}
	return func(ctx context.Context) (string, string, error) {
		run := func(family string) (string, error) {
			cctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
			defer cancel()
			out, err := exec.CommandContext(cctx, "ip", family, "route", "show", "table", "all").Output()
			return string(out), err
		}
		v4, err4 := run("-4")
		v6, err6 := run("-6")
		return v4, v6, errors.Join(err4, err6)
	}
}

// policyRoutes lists interfaces that hold a usable default route in any table,
// per family. Unreachable/blackhole/prohibit entries and "linkdown" routes do
// not count.
type policyRoutes struct {
	v4, v6 map[string]bool
	err    error
	ok     bool // a read happened at all
}

func parseDefaultRouteDevs(out string) map[string]bool {
	devs := map[string]bool{}
	for _, line := range strings.Split(out, "\n") {
		f := strings.Fields(line)
		if len(f) < 3 || f[0] != "default" || strings.Contains(line, " linkdown") {
			continue
		}
		for i := 1; i+1 < len(f); i++ {
			if f[i] == "dev" {
				devs[f[i+1]] = true
				break
			}
		}
	}
	return devs
}

func (m *Monitor) refreshPolicyRoutesLocked(now time.Time) {
	if m.routeReader == nil {
		return
	}
	if !m.routesAt.IsZero() && now.Sub(m.routesAt) < policyRouteTTL && now.Sub(m.routesAt) >= 0 {
		return
	}
	reader := m.routeReader
	m.mu.Unlock()
	v4, v6, err := reader(context.Background())
	m.mu.Lock()
	m.routes = policyRoutes{v4: parseDefaultRouteDevs(v4), v6: parseDefaultRouteDevs(v6), err: err, ok: true}
	m.routesAt = now
}

// readSysLocked returns a trimmed /sys/class/net attribute and whether it was readable.
func (m *Monitor) readSysLocked(iface, attr string) (string, bool) {
	b, err := m.r.ReadFile("/sys/class/net/" + iface + "/" + attr)
	if err != nil {
		return "", false
	}
	return strings.TrimSpace(string(b)), true
}

// linkDownLocked reports whether the kernel says the interface has no link.
func (m *Monitor) linkDownLocked(iface string) bool {
	if iface == "" {
		return false
	}
	if c, ok := m.readSysLocked(iface, "carrier"); ok && c == "0" {
		return true
	}
	if s, ok := m.readSysLocked(iface, "operstate"); ok {
		switch s {
		case "down", "lowerlayerdown", "notpresent":
			return true
		}
	}
	return false
}

type lineState struct {
	State    string
	Reason   string
	Families []string
}

// lineStateLocked judges one WAN interface. port is its physical socket when
// known (e.g. eth1 for WAN2), which tells a pulled cable apart.
//
// A default route alone proves nothing: after a reboot the stock firmware
// kept "default via fe80::... dev ppp0" while ppp0 had no address at all.
// So a line is up only with an address of its own; the route only names why.
func (m *Monitor) lineStateLocked(iface, port string, nets map[string]netCounters, main4, main6 map[string]bool) lineState {
	if _, ok := nets[iface]; !ok {
		return lineState{State: WANStateDown, Reason: reasonIfaceMissing}
	}
	if m.linkDownLocked(iface) || (port != "" && port != iface && m.linkDownLocked(port)) {
		return lineState{State: WANStateDown, Reason: reasonNoCarrier}
	}
	pol4 := m.routes.ok && m.routes.v4[iface]
	pol6 := m.routes.ok && m.routes.v6[iface]
	route := func(v4, v6 bool) string {
		switch {
		case v4 && main4[iface] || v6 && main6[iface]:
			return reasonDefaultRoute
		case v4 && pol4 || v6 && pol6:
			return reasonPolicyRoute
		}
		return reasonAddress
	}
	switch {
	case m.addrProbe != nil:
		a := m.addrProbe(iface)
		if a.Err != nil {
			return lineState{State: WANStateUnknown, Reason: reasonReadFailed}
		}
		if !a.V4 && !a.V6 {
			// Nothing routable; a ULA alone does not make a line up.
			return lineState{State: WANStateDown, Reason: reasonNoAddress}
		}
		var fam []string
		if a.V4 {
			fam = append(fam, "ipv4")
		}
		if a.V6 {
			fam = append(fam, "ipv6")
		}
		return lineState{State: WANStateUp, Reason: route(a.V4, a.V6), Families: fam}
	case m.ifaceIPCheck != nil:
		// Legacy checker: an address of either family, no detail.
		if !m.ifaceIPCheck(iface) {
			return lineState{State: WANStateDown, Reason: reasonNoAddress}
		}
		return lineState{State: WANStateUp, Reason: route(true, true)}
	}
	// No address probe at all (hosts without one): keep the old evidence.
	switch {
	case main4[iface] || main6[iface]:
		return lineState{State: WANStateUp, Reason: reasonDefaultRoute}
	case pol4 || pol6:
		return lineState{State: WANStateUp, Reason: reasonPolicyRoute}
	}
	if c, ok := m.readSysLocked(iface, "carrier"); ok && c == "1" {
		return lineState{State: WANStateUp, Reason: reasonCarrier}
	}
	return lineState{State: WANStateUnknown, Reason: reasonReadFailed}
}

// wan2PortName turns the stock WanIFID (1-based socket number) into its netdev.
func wan2PortName(meta DualWANMeta) string {
	if meta.WAN2Port < 1 || meta.WAN2Port > 9 {
		return ""
	}
	return "eth" + strconv.Itoa(meta.WAN2Port)
}

// mainDefaultsLocked lists interfaces with a default route in the main table,
// per family, from /proc (no exec).
func (m *Monitor) mainDefaultsLocked() (v4, v6 map[string]bool) {
	v4, v6 = map[string]bool{}, map[string]bool{}
	if b, err := m.r.ReadFile("/proc/net/route"); err == nil {
		for i, line := range strings.Split(string(b), "\n") {
			f := strings.Fields(line)
			if i == 0 || len(f) < 2 || f[1] != "00000000" || isExcludedWAN(f[0]) {
				continue
			}
			v4[f[0]] = true
		}
	}
	if b, err := m.r.ReadFile("/proc/net/ipv6_route"); err == nil {
		for _, line := range strings.Split(string(b), "\n") {
			f := strings.Fields(line)
			if len(f) < 10 || f[0] != "00000000000000000000000000000000" || f[1] != "00" || isExcludedWAN(f[9]) {
				continue
			}
			v6[f[9]] = true
		}
	}
	return v4, v6
}
