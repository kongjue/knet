package stewards

import (
	"context"
	"net"
	"os/exec"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"zteplus/internal/model"
	"zteplus/internal/stockcmd"
)

const (
	meshCacheTTL       = 25 * time.Second
	meshDisabledCacheT = 60 * time.Second
)

// MeshProvider fetches stock EasyMesh / 1905 topology snapshots on demand.
type MeshProvider func(ctx context.Context) *model.MeshTopology

// DeviceLinkMeta holds per-MAC link and EasyMesh attachment facts parsed from
// stock ZTE LaninfoDev so DeviceRegistry and the UI can distinguish wired LAN
// ports, sub-router wired attachments, and sub-router Wi-Fi clients accurately.
type DeviceLinkMeta struct {
	Active         bool
	ConnectionType string // "wired" | "wifi"
	PortLabel      string // e.g. "LAN2"
	WiFiBand       string // "2.4G" | "5G" | "6G" | "MLO"
	MeshParent     string // sub-router friendly name when attached to a sub-router
	MeshParentMAC  string // sub-router MAC when attached to a sub-router
	BehindMesh     bool   // Parent identity can be absent on a sub-router client.
	IsMeshNode     bool   // true when this MAC is an EasyMesh sub-router itself
	MeshName       string // friendly sub-router name from P1905DeviceInfo when IsMeshNode
	SignalDBm      int    // negative dBm for active Wi-Fi clients when reported
	LinkMbps       float64
	WiFiMode       string // optional Wi-Fi protocol/mode string when reported
	IPv6           string // preferred global unicast (or ULA) IPv6 address
	UptimeSeconds  int64  // real session uptime in seconds for active devices
}

// MeshSnapshotResult bundles EasyMesh topology and per-client link metadata
// gathered from a single stock sendcmd pass.
type MeshSnapshotResult struct {
	Topology    *model.MeshTopology
	ClientLinks map[string]DeviceLinkMeta
	// MeshDisabled is true when MultiAPCfg explicitly reports EasyMesh off
	// (or sendcmd is absent). Single-router installs still return
	// ClientLinks, so this flag — not an empty ClientLinks map — drives
	// the longer disabled-state backoff in MeshObserver.refresh.
	MeshDisabled bool
	// ConfigRead is true when MultiAPCfg itself was read with a valid switch.
	ConfigRead bool
}

// MeshDataProvider fetches both EasyMesh topology and per-client link metadata.
type MeshDataProvider func(ctx context.Context) MeshSnapshotResult

// MeshObserver caches EasyMesh sub-router topology and per-client link metadata
// at a low cadence so high-frequency /api/v1/status, /api/v1/devices, and
// /api/v1/ha/state polls never fork sendcmd per request.
type MeshObserver struct {
	mu          sync.Mutex
	collecting  chan struct{}
	provider    MeshDataProvider
	now         func() time.Time
	cached      *model.MeshTopology
	clientLinks map[string]DeviceLinkMeta
	checkedAt   time.Time
	ttl         time.Duration
	meshSwitch  meshSwitch
}

// NewMeshObserver builds a read-only cached Mesh topology observer.
func NewMeshObserver(provider MeshProvider, now func() time.Time) *MeshObserver {
	var dp MeshDataProvider
	if provider != nil {
		dp = func(ctx context.Context) MeshSnapshotResult {
			return MeshSnapshotResult{Topology: provider(ctx)}
		}
	}
	return NewMeshDataObserver(dp, now)
}

// NewMeshDataObserver builds a cached observer that refreshes both Mesh topology
// and LaninfoDev client link metadata from a single provider pass.
func NewMeshDataObserver(provider MeshDataProvider, now func() time.Time) *MeshObserver {
	if now == nil {
		now = time.Now
	}
	return &MeshObserver{
		provider: provider,
		now:      now,
		ttl:      meshCacheTTL,
	}
}

func (o *MeshObserver) refresh() (*model.MeshTopology, map[string]DeviceLinkMeta) {
	if o == nil {
		return nil, nil
	}
	o.mu.Lock()
	if o.provider == nil {
		o.mu.Unlock()
		return nil, nil
	}
	now := o.now()
	ttl := o.ttl
	if ttl <= 0 {
		ttl = meshCacheTTL
	}
	if !o.checkedAt.IsZero() && now.Sub(o.checkedAt) < ttl {
		snap := cloneMeshTopology(o.cached)
		links := cloneDeviceLinks(o.clientLinks)
		o.mu.Unlock()
		return snap, links
	}
	if done := o.collecting; done != nil {
		o.mu.Unlock()
		<-done
		o.mu.Lock()
		snap := cloneMeshTopology(o.cached)
		links := cloneDeviceLinks(o.clientLinks)
		o.mu.Unlock()
		return snap, links
	}
	o.collecting = make(chan struct{})
	provider := o.provider
	o.mu.Unlock()
	fresh := provider(context.Background())
	o.mu.Lock()
	close(o.collecting)
	o.collecting = nil
	o.cached = fresh.Topology
	o.clientLinks = fresh.ClientLinks
	o.checkedAt = o.now()
	o.meshSwitch.record(fresh, o.checkedAt)
	// Keep the 60s backoff whenever EasyMesh is disabled or has no sub-router
	// topology (e.g. MultiAPCfg absent on single-router installs), even though
	// LaninfoDev still yields ClientLinks for /api/v1/devices.
	if fresh.MeshDisabled || fresh.Topology == nil || len(fresh.Topology.Nodes) == 0 {
		o.ttl = meshDisabledCacheT
	} else {
		o.ttl = meshCacheTTL
	}
	snap := cloneMeshTopology(o.cached)
	links := cloneDeviceLinks(o.clientLinks)
	o.mu.Unlock()
	return snap, links
}

// Snapshot returns the latest cached EasyMesh topology, refreshing at most once
// per TTL window. Returns nil when Mesh is disabled or no sub-routers exist.
func (o *MeshObserver) Snapshot() *model.MeshTopology {
	snap, _ := o.refresh()
	return snap
}

// ClientLinks returns the latest cached per-MAC link metadata parsed from
// LaninfoDev without triggering extra sendcmd calls inside the TTL window.
func (o *MeshObserver) ClientLinks() map[string]DeviceLinkMeta {
	_, links := o.refresh()
	return links
}

func cloneDeviceLinks(in map[string]DeviceLinkMeta) map[string]DeviceLinkMeta {
	if len(in) == 0 {
		return nil
	}
	cp := make(map[string]DeviceLinkMeta, len(in))
	for k, v := range in {
		cp[k] = v
	}
	return cp
}

func cloneMeshTopology(in *model.MeshTopology) *model.MeshTopology {
	if in == nil {
		return nil
	}
	cp := *in
	if len(in.Nodes) > 0 {
		cp.Nodes = append([]model.MeshNode(nil), in.Nodes...)
	}
	return &cp
}

// NewZTEStockMeshProvider reads stock ZTE EasyMesh CSP tables (`MultiAPCfg`,
// `P1905DeviceInfo`, `LaninfoDev`) with early-exit and zero fork when sendcmd
// is absent.
func NewZTEStockMeshProvider() MeshProvider {
	dp := NewZTEStockMeshDataProvider()
	return func(ctx context.Context) *model.MeshTopology {
		return dp(ctx).Topology
	}
}

// NewZTEStockMeshDataProvider reads stock ZTE EasyMesh CSP tables and LaninfoDev
// in a single pass, returning both EasyMesh topology (when enabled with nodes)
// and per-MAC client link metadata (wired port, Wi-Fi band, sub-router parent).
func NewZTEStockMeshDataProvider() MeshDataProvider {
	return func(ctx context.Context) MeshSnapshotResult {
		if _, err := exec.LookPath("sendcmd"); err != nil {
			return MeshSnapshotResult{MeshDisabled: true}
		}
		readTbl := func(name string, timeout time.Duration) string {
			cctx, cancel := context.WithTimeout(ctx, timeout)
			defer cancel()
			out, err := stockcmd.Table(cctx, name)
			if err != nil {
				return ""
			}
			return out
		}
		lanXML := readTbl("LaninfoDev", 2000*time.Millisecond)
		var topo *model.MeshTopology
		meshDisabled, configRead := false, false
		meshNodeNames := map[string]string{}
		cfgXML := readTbl("MultiAPCfg", 1500*time.Millisecond)
		if cfgXML != "" && strings.Contains(cfgXML, "<Tbl") {
			cfg := parseFirstRowFields(cfgXML)
			configRead = cfg["Enable"] == "0" || cfg["Enable"] == "1"
			if cfg["Enable"] != "1" {
				meshDisabled = true
			}
			if cfg["Enable"] == "1" {
				p1905XML := readTbl("P1905DeviceInfo", 1500*time.Millisecond)
				if p1905XML != "" && strings.Contains(p1905XML, "<Row") {
					topo = parseMeshTopology(cfgXML, p1905XML, lanXML, time.Now(), newMeshReachProbe(ctx))
					if topo != nil {
						for _, n := range topo.Nodes {
							meshNodeNames[n.MAC] = n.Name
						}
					}
				}
			}
		}
		links := ParseLaninfoDeviceLinks(lanXML, meshNodeNames, time.Now())
		return MeshSnapshotResult{
			Topology:     topo,
			ClientLinks:  links,
			MeshDisabled: meshDisabled,
			ConfigRead:   configRead,
		}
	}
}

// isEthLANIface reports whether name is a main-router LAN ethernet
// interface (eth1-eth8). eth0 is WAN on stock ZTE firmware and must not
// be labelled as a LAN port. (LinkMeter.isLANPort is switch-aware and
// needs a meter instance; link parsing here is stateless.)
func isEthLANIface(name string) bool {
	n, ok := ethIndex(strings.TrimSpace(name))
	return ok && n >= 1
}

func normalizeMeshMAC(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = strings.ReplaceAll(s, "-", ":")
	if len(s) != 17 || s == "00:00:00:00:00:00" {
		return ""
	}
	return s
}

func parseMeshRole(mode string) string {
	switch strings.TrimSpace(mode) {
	case "2":
		return "master"
	case "1":
		return "slave"
	default:
		return "auto"
	}
}

func normalizeMeshIPv4(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" || s == "0.0.0.0" {
		return ""
	}
	ip := net.ParseIP(s)
	if ip == nil || ip.To4() == nil || ip.IsUnspecified() || ip.IsLoopback() {
		return ""
	}
	return ip.To4().String()
}

func parseNegotiatedMbps(downRaw, upRaw string) int {
	best := 0
	for _, raw := range []string{downRaw, upRaw} {
		n, err := strconv.Atoi(strings.TrimSpace(raw))
		if err != nil || n <= 0 {
			continue
		}
		// ZTE LaninfoDev reports negotiated speeds in kbps (e.g. 2500000 = 2500 Mbps).
		mbps := n
		if n >= 10000 {
			mbps = (n + 500) / 1000
		}
		if mbps > best {
			best = mbps
		}
	}
	return best
}

// normalizeMeshBand maps a descriptive band string to the whitelist
// {"2.4G", "5G", "6G", "MLO"} and returns "" for anything else. Unknown
// placeholders some firmwares write on wired rows (NULL / None / -1 /
// N/A) must not pass through: downstream treats any non-empty band as
// Wi-Fi. Bare digits are rejected too — DirectBand codes ("1"/"2"/"3")
// belong to parseDirectBand and mean something different here.
func normalizeMeshBand(raw string) string {
	up := strings.ToUpper(strings.TrimSpace(raw))
	switch up {
	case "MLO":
		return "MLO"
	case "6G", "6GHZ", "6.0G", "6.0GHZ":
		return "6G"
	case "5G", "5GHZ", "5.0G", "5.0GHZ":
		return "5G"
	case "2.4G", "2.4GHZ", "2.4", "2G", "2GHZ":
		return "2.4G"
	default:
		return ""
	}
}

func parseMeshUptimeSeconds(linkTimeRaw string, now time.Time) int64 {
	v, err := strconv.ParseInt(strings.TrimSpace(linkTimeRaw), 10, 64)
	if err != nil || v <= 0 || now.IsZero() {
		return 0
	}
	var linkSec int64
	switch {
	case v >= 1_000_000_000_000:
		linkSec = v / 1000
	case v >= 1_000_000_000:
		linkSec = v
	default:
		return 0
	}
	diff := now.Unix() - linkSec
	if diff <= 0 {
		return 0
	}
	return diff
}

// ParseMeshTopology parses stock ZTE MultiAPCfg, P1905DeviceInfo, and LaninfoDev
// XML dumps into a sanitized MeshTopology with per-node online status, backhaul
// link info, management IP, uptime, and attached client counts.
func ParseMeshTopology(cfgXML, p1905XML, lanXML string, now time.Time) *model.MeshTopology {
	return parseMeshTopology(cfgXML, p1905XML, lanXML, now, nil)
}

// parseMeshTopology trusts P1905DeviceInfo.Active=1 and asks probe (when set)
// about every other node: P1905 can stay inactive while a node is connected, and
// LaninfoDev.Active can stay 1 after it lost power, so neither settles it alone.
func parseMeshTopology(cfgXML, p1905XML, lanXML string, now time.Time, probe meshReachProbe) *model.MeshTopology {
	cfg := parseFirstRowFields(cfgXML)
	if cfg["Enable"] != "1" {
		return nil
	}
	p1905Rows := parseAllRowsFields(p1905XML)
	if len(p1905Rows) == 0 {
		return nil
	}

	nodesByMAC := map[string]*model.MeshNode{}
	order := make([]string, 0, len(p1905Rows))

	for _, row := range p1905Rows {
		mac := normalizeMeshMAC(row["MacAddr"])
		modelName := strings.TrimSpace(row["ModelName"])
		if modelName == "" {
			modelName = strings.TrimSpace(row["ProductClass"])
		}
		friendly := strings.TrimSpace(row["Friendlyname"])
		if friendly == "" {
			friendly = modelName
		}
		// Skip empty/unpaired placeholder rows (e.g. Active=0 with no name/model).
		if mac == "" || (friendly == "" && modelName == "") {
			continue
		}
		if _, exists := nodesByMAC[mac]; exists {
			continue
		}
		node := &model.MeshNode{
			ID:     "mesh-" + strings.ReplaceAll(mac, ":", ""),
			Name:   friendly,
			Model:  modelName,
			MAC:    mac,
			Online: strings.TrimSpace(row["Active"]) == "1",
			Hops:   1,
		}
		nodesByMAC[mac] = node
		order = append(order, mac)
	}

	if len(nodesByMAC) == 0 {
		return nil
	}

	lanRows := parseAllRowsFields(lanXML)
	clientCountByParent := map[string]int{}
	mainClients := 0

	for _, row := range lanRows {
		mac := normalizeMeshMAC(row["MACAddress"])
		active := strings.TrimSpace(row["Active"]) == "1"
		devMeshType := strings.TrimSpace(row["DevMeshType"])

		if node, isNode := nodesByMAC[mac]; isNode {
			if ip := normalizeMeshIPv4(row["IPAddress"]); ip != "" {
				node.IP = ip
			}
			if iface := strings.TrimSpace(row["Interface"]); iface != "" {
				node.Interface = iface
			}
			if alias := strings.TrimSpace(row["IFAliasName"]); alias != "" {
				node.PortLabel = alias
			}
			if mbps := parseNegotiatedMbps(row["DownNegorate"], row["UpNegorate"]); mbps > 0 {
				node.LinkMbps = mbps
			}
			band := normalizeMeshBand(row["Band"])
			if band != "" {
				node.Band = band
			}
			if rssi, err := strconv.Atoi(strings.TrimSpace(row["Rssi"])); err == nil && rssi < 0 {
				node.RSSI = rssi
			}
			// ZTE LaninfoDev.OnlineTime records the router's monotonic boot-second at
			// connect time rather than elapsed duration; derive real uptime from
			// LinkTime (Unix epoch ms) relative to now.
			if active {
				if upSec := parseMeshUptimeSeconds(row["LinkTime"], now); upSec > 0 {
					node.UptimeSeconds = upSec
				}
			}
			itype := strings.TrimSpace(row["InterfaceType"])
			switch {
			case itype == "2" || itype == "3" || node.Band != "" || node.RSSI < 0:
				node.Backhaul = "wireless"
			case itype == "1" || strings.HasPrefix(strings.ToLower(node.Interface), "eth") || strings.HasPrefix(strings.ToUpper(node.PortLabel), "LAN"):
				node.Backhaul = "wired"
			case node.Backhaul == "":
				node.Backhaul = "unknown"
			}
			if pmac := normalizeMeshMAC(row["ParentDeviceMac"]); pmac != "" {
				node.ParentMAC = pmac
			}
			if pname := strings.TrimSpace(row["ParentDeviceName"]); pname != "" {
				node.ParentName = pname
			}
			// If LaninfoDev explicitly marks the node active while P1905 was stale,
			// trust P1905 Active when set, otherwise keep active truth consistent.
			continue
		}

		// Skip offline clients and Mesh sub-router entries when counting end clients.
		if !active || devMeshType == "2" {
			continue
		}
		pmac := normalizeMeshMAC(row["ParentDeviceMac"])
		if pmac != "" {
			if _, ok := nodesByMAC[pmac]; ok {
				clientCountByParent[pmac]++
				continue
			}
		}
		if strings.TrimSpace(row["ParentRunningRole"]) == "1" {
			mainClients++
		}
	}

	if probe != nil {
		var unconfirmed []string
		for _, mac := range order {
			if !nodesByMAC[mac].Online {
				unconfirmed = append(unconfirmed, mac)
			}
		}
		if len(unconfirmed) > 0 {
			for mac, ip := range probe(unconfirmed) {
				if node, ok := nodesByMAC[mac]; ok {
					node.Online = true
					if ip != "" {
						node.IP = ip
					}
				}
			}
		}
	}

	nodes := make([]model.MeshNode, 0, len(order))
	onlineCount := 0
	for _, mac := range order {
		n := *nodesByMAC[mac]
		if n.Online {
			onlineCount++
			n.ClientCount = clientCountByParent[mac]
		} else {
			n.ClientCount = 0
			n.UptimeSeconds = 0
		}
		if n.ParentMAC != "" {
			if parent, ok := nodesByMAC[n.ParentMAC]; ok {
				n.Hops = 2
				if parent.Name != "" {
					n.ParentName = parent.Name
				}
			} else {
				// Direct child of main router — avoid redundant parent label.
				n.Hops = 1
				n.ParentName = ""
			}
		}
		if n.Backhaul == "" {
			n.Backhaul = "unknown"
		}
		nodes = append(nodes, n)
	}

	sort.SliceStable(nodes, func(i, j int) bool {
		if nodes[i].Online != nodes[j].Online {
			return nodes[i].Online
		}
		if nodes[i].ClientCount != nodes[j].ClientCount {
			return nodes[i].ClientCount > nodes[j].ClientCount
		}
		if nodes[i].Name != nodes[j].Name {
			return nodes[i].Name < nodes[j].Name
		}
		return nodes[i].MAC < nodes[j].MAC
	})

	return &model.MeshTopology{
		Enabled:     true,
		Role:        parseMeshRole(cfg["Mode"]),
		OnlineCount: onlineCount,
		TotalCount:  len(nodes),
		MainClients: mainClients,
		Nodes:       nodes,
		UpdatedAt:   now,
	}
}

func parseDirectBand(raw string) string {
	switch strings.TrimSpace(raw) {
	case "1":
		return "2.4G"
	case "2":
		return "5G"
	case "3":
		return "6G"
	default:
		return ""
	}
}

func inferBandFromSSIDAlias(alias string) string {
	up := strings.ToUpper(strings.TrimSpace(alias))
	if !strings.HasPrefix(up, "SSID") || len(up) <= 4 {
		return ""
	}
	n, err := strconv.Atoi(up[4:])
	if err != nil || n <= 0 {
		return ""
	}
	switch {
	case n <= 4:
		return "2.4G"
	case n <= 8:
		return "5G"
	case n <= 12:
		return "6G"
	default:
		return ""
	}
}

func normalizePortLabel(alias, iface, port string, allowMainPortFallback bool) string {
	up := strings.ToUpper(strings.TrimSpace(alias))
	if strings.HasPrefix(up, "LAN") && len(up) > 3 {
		if n, err := strconv.Atoi(up[3:]); err == nil && n >= 1 && n <= 16 {
			return "LAN" + strconv.Itoa(n)
		}
	}
	if !allowMainPortFallback {
		return ""
	}
	if n, err := strconv.Atoi(strings.TrimSpace(port)); err == nil && n >= 1 && n <= 16 {
		return "LAN" + strconv.Itoa(n)
	}
	if isEthLANIface(strings.TrimSpace(iface)) {
		return "LAN" + strings.TrimSpace(iface)[3:]
	}
	return ""
}

func parseLaninfoRSSI(directRaw, rssiRaw, mloRaw string) int {
	for _, raw := range []string{directRaw, rssiRaw} {
		if v, err := strconv.Atoi(strings.TrimSpace(raw)); err == nil && v < 0 {
			return v
		}
	}
	for _, part := range strings.FieldsFunc(mloRaw, func(r rune) bool { return r == ',' || r == ';' || r == '/' || r == ' ' }) {
		if v, err := strconv.Atoi(strings.TrimSpace(part)); err == nil && v < 0 {
			return v
		}
	}
	return 0
}

func parseLaninfoIPv6(raw string) string {
	ula := ""
	for _, part := range strings.FieldsFunc(raw, func(r rune) bool { return r == ';' || r == ',' || r == ' ' }) {
		s := strings.TrimSpace(part)
		if s == "" || s == "::" {
			continue
		}
		ip := net.ParseIP(s)
		if ip == nil || ip.To4() != nil || ip.IsUnspecified() || ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsMulticast() {
			continue
		}
		if ip.IsGlobalUnicast() && !ip.IsPrivate() {
			return ip.String()
		}
		if ula == "" && ip.IsPrivate() {
			ula = ip.String()
		}
	}
	return ula
}

func parseLaninfoWiFiMode(modeRaw, protoRaw string) string {
	for _, raw := range []string{modeRaw, protoRaw} {
		s := strings.TrimSpace(raw)
		if s == "" || s == "0" || strings.EqualFold(s, "null") {
			continue
		}
		return s
	}
	return ""
}

// ParseLaninfoDeviceLinks extracts per-MAC connection type ("wired"/"wifi"),
// physical LAN port labels, Wi-Fi band, signal/link rate, IPv6, uptime, and
// EasyMesh sub-router attachment from stock ZTE LaninfoDev XML.
func ParseLaninfoDeviceLinks(lanXML string, meshNodeNames map[string]string, now time.Time) map[string]DeviceLinkMeta {
	if lanXML == "" || !strings.Contains(lanXML, "<Row") {
		return nil
	}
	rows := parseAllRowsFields(lanXML)
	if len(rows) == 0 {
		return nil
	}
	out := make(map[string]DeviceLinkMeta, len(rows))
	for _, row := range rows {
		mac := normalizeMeshMAC(row["MACAddress"])
		if mac == "" {
			continue
		}
		active := strings.TrimSpace(row["Active"]) == "1"
		// Prefer active rows over dormant historical entries for the same MAC.
		if prev, exists := out[mac]; exists && prev.Active && !active {
			continue
		}

		devMeshType := strings.TrimSpace(row["DevMeshType"])
		prole := strings.TrimSpace(row["ParentRunningRole"])
		pmac := normalizeMeshMAC(row["ParentDeviceMac"])
		pname := strings.TrimSpace(row["ParentDeviceName"])
		iface := strings.TrimSpace(row["Interface"])
		ifAlias := strings.TrimSpace(row["IFAliasName"])
		itype := strings.TrimSpace(row["InterfaceType"])

		nodeFriendly, knownNode := meshNodeNames[mac]
		isMeshNode := devMeshType == "2" || knownNode
		meshName := ""
		if isMeshNode {
			meshName = strings.TrimSpace(nodeFriendly)
		}

		parentIsSubRouter := false
		meshParent := ""
		meshParentMAC := ""
		if !isMeshNode {
			if pmac != "" {
				if friendly, ok := meshNodeNames[pmac]; ok {
					parentIsSubRouter = true
					meshParent = friendly
					meshParentMAC = pmac
				}
			}
			if !parentIsSubRouter && (devMeshType == "3" || prole == "0") {
				parentIsSubRouter = true
				meshParent = pname
				if meshParent == "" {
					meshParent = pmac
				}
				meshParentMAC = pmac
			}
		} else if pmac != "" {
			if friendly, ok := meshNodeNames[pmac]; ok {
				// Daisy-chained (2-hop) sub-router: its Interface/Port
				// describe the upstream sub-router, not the main router,
				// so don't let it inherit the main router's eth* label.
				parentIsSubRouter = true
				meshParent = friendly
				meshParentMAC = pmac
			}
		}

		directBand := parseDirectBand(row["DirectBand"])
		wifiBand := ""
		if parentIsSubRouter && !isMeshNode && directBand != "" {
			// Sub-router client rows can inherit the sub-router's wireless
			// backhaul MLO/Band attributes from the main router; prefer the
			// client's own DirectBand when present.
			wifiBand = directBand
		}
		if wifiBand == "" && (strings.TrimSpace(row["MLOEnable"]) == "1" || normalizeMeshBand(row["Mloband"]) == "MLO") {
			wifiBand = "MLO"
		}
		if wifiBand == "" {
			wifiBand = normalizeMeshBand(row["Band"])
		}
		if wifiBand == "" {
			wifiBand = directBand
		}
		if wifiBand == "" {
			wifiBand = inferBandFromSSIDAlias(ifAlias)
		}

		rssi := parseLaninfoRSSI(row["DirectRssi"], row["Rssi"], row["Mlorssi"])
		isSSIDAlias := strings.HasPrefix(strings.ToUpper(ifAlias), "SSID")
		isWiFi := wifiBand != "" || rssi < 0 || itype == "2" || itype == "3" || isWirelessDeviceIface(iface) || isSSIDAlias

		// Wireless-backhaul sub-routers leak their backhaul radio into the
		// main router's Interface/InterfaceType/Band fields. A client
		// plugged into that sub-router's physical LAN port still reports
		// an explicit LAN* IFAliasName with no DirectBand/DirectRssi of
		// its own — that explicit wired evidence wins over the inherited
		// backhaul attributes.
		subRouterWired := parentIsSubRouter &&
			normalizePortLabel(ifAlias, "", "", false) != "" &&
			parseDirectBand(row["DirectBand"]) == "" &&
			parseLaninfoRSSI(row["DirectRssi"], "", "") == 0

		connType := ""
		portLabel := ""
		if subRouterWired {
			connType = "wired"
			wifiBand = ""
			portLabel = normalizePortLabel(ifAlias, iface, row["Port"], false)
		} else if isWiFi {
			connType = "wifi"
		} else if itype == "1" || isEthLANIface(iface) || strings.HasPrefix(strings.ToUpper(ifAlias), "LAN") || strings.TrimSpace(row["Port"]) != "" && strings.TrimSpace(row["Port"]) != "0" {
			connType = "wired"
			// For sub-router wired clients, row["Interface"] and row["Port"] reflect the
			// main router's backhaul port rather than the sub-router's LAN port; only
			// trust an explicit LAN* IFAliasName on sub-router clients.
			portLabel = normalizePortLabel(ifAlias, iface, row["Port"], !parentIsSubRouter)
		}

		meta := DeviceLinkMeta{
			Active:         active,
			ConnectionType: connType,
			PortLabel:      portLabel,
			WiFiBand:       wifiBand,
			MeshParent:     meshParent,
			MeshParentMAC:  meshParentMAC,
			BehindMesh:     parentIsSubRouter,
			IsMeshNode:     isMeshNode,
			MeshName:       meshName,
			IPv6:           parseLaninfoIPv6(row["IPV6Addr"]),
		}
		if active {
			// Only LinkTime (Unix epoch ms) yields a trustworthy session uptime;
			// OnlineTime/OnlineTimes use firmware-specific bases and are ignored.
			meta.UptimeSeconds = parseMeshUptimeSeconds(row["LinkTime"], now)
			if mbps := parseNegotiatedMbps(row["DownNegorate"], row["UpNegorate"]); mbps > 0 {
				meta.LinkMbps = float64(mbps)
			}
			if connType == "wifi" {
				meta.SignalDBm = rssi
				meta.WiFiMode = parseLaninfoWiFiMode(row["WifiMode"], row["WifiProtocol"])
			}
		}
		out[mac] = meta
	}
	return out
}
