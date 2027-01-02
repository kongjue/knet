package stewards

import (
	"bytes"
	"context"
	"net"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"zteplus/internal/dualwan"
	"zteplus/internal/model"
	"zteplus/internal/stockcmd"
)

// DualWANMeta captures cached stock dual-WAN topology and policy metadata.
// It is refreshed at a low cadence (e.g. 20 s) to keep sendcmd off the 2 s tick.
type DualWANMeta struct {
	Enabled   bool
	Mode      string   // "load_balance" | "policy_bind" | "failover" | "multi_wan"
	Ratio     string   // e.g. "1:1"
	BoundIPs  []string // LAN IPv4s bound to secondary WAN
	WAN1Proto string   // e.g. "PPPoE" | "DHCP"
	WAN2Proto string   // e.g. "DHCP" | "PPPoE"
	WAN2Port  int      // stock WanIFID: WAN2's physical socket number (1 = eth1); 0 unknown

	// From the stock dual-WAN manager (dualwan_mgr + ipif_mgr): the kernel
	// interface of the main and the second line. Empty when it cannot tell.
	// nbif numbering is not stable across reboots, so these win over names.
	MainIface, SecondIface string

	// From the stock WAN tables: the kernel interface of the IGD.WD1 (WAN1
	// socket) and IGD.WD2 (WAN2 socket) connections, through their
	// IPInterface and ipif_mgr. Empty when the chain cannot be followed.
	WD1Iface, WD2Iface string
}

// DualWANMetaProvider reads stock dual-WAN metadata (nil on non-ZTE or tests).
type DualWANMetaProvider func(ctx context.Context) DualWANMeta

// IfaceIPChecker reports whether a kernel network interface currently holds
// a routable (non-loopback, non-link-local) IPv4 or IPv6 address.
type IfaceIPChecker func(iface string) bool

type wanSlot struct {
	ID    string
	Label string
	Iface string
	Proto string
	Role  string
	Up    bool
	State lineState
}

var (
	dualWanDMRe       = regexp.MustCompile(`<DM\s+name="([^"]+)"\s+val="([^"]*)"`)
	dualWanRowRe      = regexp.MustCompile(`(?s)<Row\b[^>]*>(.*?)</Row>`)
	dualWanIPv4Re     = regexp.MustCompile(`^\d{1,3}(\.\d{1,3}){3}$`)
	dualWanCacheTT    = 20 * time.Second
	dualWanDisabledTT = 60 * time.Second
)

// DefaultIfaceHasIP inspects live kernel addresses via Go's net package.
func DefaultIfaceHasIP(iface string) bool {
	if strings.TrimSpace(iface) == "" {
		return false
	}
	ifi, err := net.InterfaceByName(iface)
	if err != nil || ifi.Flags&net.FlagUp == 0 {
		return false
	}
	addrs, err := ifi.Addrs()
	if err != nil {
		return false
	}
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
		return true
	}
	return false
}

// NewZTEStockDualWANProvider builds a read-only provider backed by stock ZTE
// `sendcmd 1 DB p` tables (dualWan, loadbalance, DualWanPrority, WANCIP, WANCPPP).
func NewZTEStockDualWANProvider() DualWANMetaProvider {
	if _, err := exec.LookPath("sendcmd"); err != nil {
		return func(context.Context) DualWANMeta { return DualWANMeta{} }
	}
	return func(ctx context.Context) DualWANMeta {
		readTbl := func(name string) string {
			cctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
			defer cancel()
			out, err := stockcmd.Table(cctx, name)
			if err != nil {
				return ""
			}
			return out
		}
		dualXML := readTbl("dualWan")
		if dualXML == "" || !strings.Contains(dualXML, "<Tbl") {
			return DualWANMeta{}
		}
		dual := parseFirstRowFields(dualXML)
		if dual["Enable"] == "0" {
			return DualWANMeta{}
		}
		lbXML := readTbl("loadbalance")
		prioXML := readTbl("DualWanPrority")
		if dual["Enable"] != "1" && parseFirstRowFields(lbXML)["Enable"] != "1" && parseFirstRowFields(prioXML)["Enable"] != "1" {
			return DualWANMeta{}
		}
		pppXML, ipXML := readTbl("WANCPPP"), readTbl("WANCIP")
		meta := ParseDualWANMeta(dualXML, lbXML, prioXML, pppXML, ipXML)
		rt, names := dualwan.ReadStockIdentity(ctx)
		applyStockIdentity(&meta, rt, names, dualwan.ParseWANDevices(pppXML, ipXML))
		return meta
	}
}

// applyStockIdentity fills the stock role fields of meta, dropping any
// that are incomplete or name one interface twice.
func applyStockIdentity(meta *DualWANMeta, rt dualwan.StockRuntime, names map[string]string, wd map[int]string) {
	if a, b := rt.MainIface, rt.SecondIface; a != "" && b != "" && a != b {
		meta.MainIface, meta.SecondIface = a, b
	}
	if a, b := names[wd[1]], names[wd[2]]; a != "" && b != "" && a != b {
		meta.WD1Iface, meta.WD2Iface = a, b
	}
}

func parseFirstRowFields(xmlText string) map[string]string {
	out := map[string]string{}
	m := dualWanRowRe.FindStringSubmatch(xmlText)
	body := xmlText
	if m != nil {
		body = m[1]
	}
	for _, dm := range dualWanDMRe.FindAllStringSubmatch(body, -1) {
		out[dm[1]] = strings.TrimSpace(dm[2])
	}
	return out
}

func parseAllRowsFields(xmlText string) []map[string]string {
	matches := dualWanRowRe.FindAllStringSubmatch(xmlText, -1)
	rows := make([]map[string]string, 0, len(matches))
	for _, m := range matches {
		row := map[string]string{}
		for _, dm := range dualWanDMRe.FindAllStringSubmatch(m[1], -1) {
			row[dm[1]] = strings.TrimSpace(dm[2])
		}
		if len(row) > 0 {
			rows = append(rows, row)
		}
	}
	return rows
}

func normalizeProto(name, fallback string) string {
	up := strings.ToUpper(strings.TrimSpace(name))
	switch {
	case strings.Contains(up, "PPPOE") || strings.Contains(up, "PPP"):
		return "PPPoE"
	case strings.Contains(up, "DHCP"):
		return "DHCP"
	case strings.Contains(up, "STATIC"):
		return "Static"
	case strings.Contains(up, "BRIDGE"):
		return "Bridge"
	default:
		return fallback
	}
}

// ParseDualWANMeta parses ZTE CSP dualWan / loadbalance / DualWanPrority /
// WANCPPP / WANCIP XML dumps into a sanitized DualWANMeta snapshot.
func ParseDualWANMeta(dualXML, lbXML, prioXML, pppXML, ipXML string) DualWANMeta {
	dual := parseFirstRowFields(dualXML)
	lb := parseFirstRowFields(lbXML)
	prio := parseFirstRowFields(prioXML)

	var meta DualWANMeta
	meta.Enabled = dual["Enable"] == "1" || lb["Enable"] == "1" || prio["Enable"] == "1"
	if n, err := strconv.Atoi(strings.TrimSpace(dual["WanIFID"])); err == nil && n > 0 && n < 10 {
		meta.WAN2Port = n
	}

	var boundIPs []string
	if dual["BindEnable"] == "1" {
		if rawIPs := strings.TrimSpace(dual["BindIpAddress"]); rawIPs != "" {
			seen := map[string]struct{}{}
			for _, part := range strings.Split(rawIPs, ",") {
				ip := strings.TrimSpace(part)
				if dualWanIPv4Re.MatchString(ip) && net.ParseIP(ip) != nil {
					if _, ok := seen[ip]; !ok {
						seen[ip] = struct{}{}
						boundIPs = append(boundIPs, ip)
					}
				}
			}
		}
	}

	if r1, r2 := strings.TrimSpace(lb["FirWanLoadRatio"]), strings.TrimSpace(lb["SecWanLoadRatio"]); r1 != "" && r2 != "" {
		if n1, err1 := strconv.Atoi(r1); err1 == nil && n1 > 0 {
			if n2, err2 := strconv.Atoi(r2); err2 == nil && n2 > 0 {
				meta.Ratio = strconv.Itoa(n1) + ":" + strconv.Itoa(n2)
			}
		}
	}

	switch {
	case lb["Enable"] == "1":
		meta.Mode = "load_balance"
	case dual["BindEnable"] == "1" && len(boundIPs) > 0:
		meta.Mode = "policy_bind"
		meta.BoundIPs = boundIPs
	case prio["Enable"] == "1":
		meta.Mode = "failover"
	case meta.Enabled:
		meta.Mode = "failover"
	}

	for _, row := range parseAllRowsFields(pppXML) {
		vn := strings.ToUpper(row["ViewName"] + " " + row["WANCDViewName"])
		proto := normalizeProto(row["WANCName"], "PPPoE")
		if strings.Contains(vn, "WD2") {
			meta.WAN2Proto = proto
		} else if meta.WAN1Proto == "" {
			meta.WAN1Proto = proto
		}
	}
	for _, row := range parseAllRowsFields(ipXML) {
		vn := strings.ToUpper(row["ViewName"] + " " + row["WANCDViewName"])
		proto := normalizeProto(row["WANCName"]+" "+row["Addressingtype"], "DHCP")
		if strings.Contains(vn, "WD2") || strings.Contains(strings.ToUpper(row["WANCName"]), "_2") {
			if meta.WAN2Proto == "" {
				meta.WAN2Proto = proto
			}
		} else if meta.WAN1Proto == "" {
			meta.WAN1Proto = proto
		}
	}
	return meta
}

// dualWanRecheck bounds how often a change of WAN interfaces forces an
// early re-read of the stock roles.
const dualWanRecheck = 3 * time.Second

// wanSigLocked fingerprints the WAN-side interfaces: switching the stock
// access type removes and recreates them, often with new ifindexes.
func (m *Monitor) wanSigLocked(nets map[string]netCounters) string {
	var parts []string
	for name := range nets {
		if strings.HasPrefix(name, "ppp") || strings.HasPrefix(name, "nbif") {
			idx, _ := m.readSysLocked(name, "ifindex")
			parts = append(parts, name+":"+idx)
		}
	}
	slices.Sort(parts)
	return strings.Join(parts, ",")
}

func (m *Monitor) refreshDualWANMetaLocked(now time.Time, nets map[string]netCounters) DualWANMeta {
	if m.dualWANProvider == nil {
		return m.dualWANMeta
	}
	sig := m.wanSigLocked(nets)
	ttl := dualWanCacheTT
	if !m.dualWANMeta.Enabled {
		ttl = dualWanDisabledTT
	}
	age := now.Sub(m.dualWANCheckedAt)
	changed := !m.dualWANCheckedAt.IsZero() && sig != m.dualWANSig
	if m.dualWANAsync {
		m.dualWANStale = changed
		if changed && age >= dualWanRecheck && m.dualWANWake != nil {
			select {
			case m.dualWANWake <- struct{}{}:
			default:
			}
		}
		return m.dualWANMeta
	}
	if !m.dualWANCheckedAt.IsZero() && age >= 0 && age < ttl && (!changed || age < dualWanRecheck) {
		// Roles read before the interfaces changed must not be trusted.
		m.dualWANStale = changed
		return m.dualWANMeta
	}
	provider := m.dualWANProvider
	// Release lock while running bounded sendcmd read so Tick never stalls readers.
	m.mu.Unlock()
	meta := provider(context.Background())
	m.mu.Lock()
	m.dualWANMeta = meta
	m.dualWANCheckedAt = now
	m.dualWANSig = sig
	m.dualWANStale = false
	return meta
}

// RefreshDualWAN refreshes cached dual-WAN metadata outside Tick() when the
// cache TTL has expired (or before the first check, or when WAN interfaces
// changed). Safe to call concurrently with Tick(); honors ctx cancellation so
// shutdown never waits on sendcmd.
func (m *Monitor) RefreshDualWAN(ctx context.Context) DualWANMeta {
	if m == nil {
		return DualWANMeta{}
	}
	if ctx == nil {
		ctx = context.Background()
	}
	m.mu.Lock()
	provider := m.dualWANProvider
	if provider == nil {
		meta := m.dualWANMeta
		m.mu.Unlock()
		return meta
	}
	nets := m.readNetDevLocked()
	sig := m.wanSigLocked(nets)
	ttl := dualWanCacheTT
	if !m.dualWANMeta.Enabled {
		ttl = dualWanDisabledTT
	}
	now := m.now()
	age := now.Sub(m.dualWANCheckedAt)
	changed := !m.dualWANCheckedAt.IsZero() && sig != m.dualWANSig
	if !m.dualWANCheckedAt.IsZero() && age >= 0 && age < ttl && (!changed || age < dualWanRecheck) {
		m.dualWANStale = changed
		meta := m.dualWANMeta
		m.mu.Unlock()
		return meta
	}
	m.mu.Unlock()
	if ctx.Err() != nil {
		m.mu.Lock()
		meta := m.dualWANMeta
		m.mu.Unlock()
		return meta
	}
	meta := provider(ctx)
	if ctx.Err() != nil {
		m.mu.Lock()
		cached := m.dualWANMeta
		m.mu.Unlock()
		return cached
	}
	m.mu.Lock()
	if m.dualWANProvider != nil {
		m.dualWANMeta = meta
		m.dualWANCheckedAt = m.now()
		m.dualWANSig = sig
		m.dualWANStale = false
	}
	out := m.dualWANMeta
	m.mu.Unlock()
	return out
}

// StartDualWANWatcher moves periodic dual-WAN metadata refreshes off the 2 s
// Tick() critical path onto a ctx-scoped goroutine. Call once after
// SetDualWANProvider; returns a closed channel if no provider is configured.
func (m *Monitor) StartDualWANWatcher(ctx context.Context) <-chan struct{} {
	done := make(chan struct{})
	if m == nil {
		close(done)
		return done
	}
	if ctx == nil {
		ctx = context.Background()
	}
	m.mu.Lock()
	if m.dualWANProvider == nil || m.dualWANAsync {
		m.mu.Unlock()
		close(done)
		return done
	}
	wake := make(chan struct{}, 1)
	m.dualWANAsync = true
	m.dualWANWake = wake
	m.mu.Unlock()
	go func() {
		defer func() {
			m.mu.Lock()
			m.dualWANAsync = false
			m.dualWANWake = nil
			m.mu.Unlock()
			close(done)
		}()
		if ctx.Err() != nil {
			return
		}
		t := time.NewTicker(dualWanCacheTT)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				m.RefreshDualWAN(ctx)
			case <-wake:
				m.RefreshDualWAN(ctx)
			}
		}
	}()
	return done
}

// slotLocked fills one WAN slot with its evidence-based state.
func (m *Monitor) slotLocked(sl wanSlot, port string, nets map[string]netCounters, main4, main6 map[string]bool) wanSlot {
	sl.State = m.lineStateLocked(sl.Iface, port, nets, main4, main6)
	sl.Up = sl.State.State == WANStateUp
	return sl
}

// defaultRouteLocked returns the first usable default route. Dual WAN passes
// a set to collect every default route for per-link status.
func (m *Monitor) defaultRouteLocked(nets map[string]netCounters, all map[string]bool) string {
	for i, path := range [...]string{"/proc/net/route", "/proc/net/ipv6_route"} {
		b, err := m.r.ReadFile(path)
		if err != nil {
			continue
		}
		ipv6 := i == 1
		if !ipv6 {
			_, b, _ = bytes.Cut(b, []byte{'\n'}) // Skip the IPv4 header.
		}
		for line := range bytes.Lines(b) {
			f := strings.Fields(string(line))
			var iface string
			if ipv6 {
				if len(f) < 10 || f[0] != "00000000000000000000000000000000" || f[1] != "00" {
					continue
				}
				iface = f[9]
			} else {
				if len(f) < 2 || f[1] != "00000000" {
					continue
				}
				iface = f[0]
			}
			if isExcludedWAN(iface) {
				continue
			}
			if all != nil {
				all[iface] = true
				continue
			}
			if _, ok := nets[iface]; ok || (!ipv6 && len(nets) == 0) {
				return iface
			}
		}
	}
	return ""
}

func buildDualWANInfo(meta DualWANMeta, slots []wanSlot) *model.DualWANInfo {
	if len(slots) < 2 && !meta.Enabled {
		return nil
	}
	mode := meta.Mode
	if mode == "" {
		mode = "multi_wan"
	}
	var bound []string
	if len(meta.BoundIPs) > 0 {
		bound = append([]string(nil), meta.BoundIPs...)
	}
	return &model.DualWANInfo{
		Enabled:  true,
		Mode:     mode,
		Ratio:    meta.Ratio,
		BoundIPs: bound,
	}
}
