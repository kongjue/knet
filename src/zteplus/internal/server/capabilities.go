package server

// GET /api/v1/capabilities, see docs/console-contract/README.md. The handler
// only reports what background work already learned: it never logs in to the
// stock admin pages, probes the network or calls a plugin.

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"zteplus/internal/dualwan"
	"zteplus/internal/hwprofile"
	"zteplus/internal/model"
	"zteplus/internal/rpkghost"
)

const (
	contractMajor = model.ContractMajor
	contractMinor = model.ContractMinor

	proxySampleEvery = 30 * time.Second
	proxySampleLimit = 5 * time.Second
	proxySampleAge   = 2 * time.Minute
	dualWANReadAge   = 5 * time.Minute
	inventoryWait    = 250 * time.Millisecond
)

// Capability is one entry of the capabilities answer.
type Capability struct {
	State   string `json:"state"` // available | disabled | unsupported
	V       int    `json:"v"`
	Reason  string `json:"reason,omitempty"`
	Message string `json:"message,omitempty"`
}

// CapabilityOn reports a usable capability.
func CapabilityOn() Capability { return Capability{State: "available", V: 1} }

// CapabilityOff reports why a capability is not usable. The reason decides
// between "disabled" and "unsupported".
func CapabilityOff(reason, message string) Capability {
	state := "disabled"
	switch reason {
	case "hardware", "firmware", "host":
		state = "unsupported"
	}
	return Capability{State: state, V: 1, Reason: reason, Message: message}
}

// CapabilityFacts is what the backend knows without probing anything.
type CapabilityFacts struct {
	Model, Firmware string
	Hardware        hwprofile.Profile
	// StockCommands is false when the router lacks the stock tools that the
	// dual-WAN state is read with.
	StockCommands bool
	// NoDualWAN means the firmware's own table list has no dual-WAN table.
	NoDualWAN bool
	// States holds the capabilities the backend decides itself.
	States map[string]Capability
}

type capabilityBackend interface {
	CapabilityFacts() CapabilityFacts
}

type capabilityDevice struct {
	Model    string           `json:"model"`
	Board    string           `json:"board"`
	Chassis  string           `json:"chassis,omitempty"`
	Firmware string           `json:"firmware"`
	Ports    []capabilityPort `json:"ports"`
}

type capabilityPort struct {
	Name     string `json:"name"`
	Role     string `json:"role"` // wan | wan2 | lan
	MaxSpeed int    `json:"max_speed_mbps"`
	LinkUp   bool   `json:"link_up"`
}

type proxyCapabilityView struct {
	Capability
	Active    string              `json:"active"`
	Providers []proxyProviderView `json:"providers"`
}

type proxyProviderView struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Version   string `json:"version"`
	Revision  int64  `json:"revision"`
	Adapter   string `json:"adapter"`
	Installed bool   `json:"installed"`
	Process   string `json:"process"` // running | starting | stopped | failed
	Traffic   string `json:"traffic"` // active | paused | inactive | unknown
	Health    string `json:"health"`
	Autostart bool   `json:"autostart"`
	APIBase   string `json:"api_base"`
	OpenURL   string `json:"open_url"`
}

// proxySample is the last answer about a plugin's own pause switch. It counts
// only for the process it came from.
type proxySample struct {
	on      bool
	at      time.Time
	started string
}

// capabilityRuntime holds the state other goroutines leave for the handler.
type capabilityRuntime struct {
	mu sync.Mutex

	dualHW   dualwan.Hardware // last good read
	dualAt   time.Time
	dualRuns int
	dualErr  error

	proxies map[string]proxySample

	inv     rpkghost.Inventory
	invAt   time.Time
	invBusy chan struct{}
}

func (c *capabilityRuntime) dualWANFailed(err error) {
	c.mu.Lock()
	c.dualErr = err
	c.mu.Unlock()
}

func (c *capabilityRuntime) dualWANRead(hw dualwan.Hardware, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.dualErr = nil
	c.dualRuns++
	if hw.Known {
		c.dualHW, c.dualAt = hw, now
	}
}

// dualWAN returns the capability and the LAN port now used as second WAN, 0
// for none.
func (c *capabilityRuntime) dualWAN(f CapabilityFacts, now time.Time) (Capability, int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	switch {
	case !f.StockCommands:
		return CapabilityOff("host", "这台路由器没有原厂的双 WAN 接口"), 0
	case c.dualErr != nil:
		return CapabilityOff("error", "双 WAN 引擎无法启动："+c.dualErr.Error()), 0
	case !c.dualAt.IsZero() && now.Sub(c.dualAt) < dualWANReadAge:
		if !c.dualHW.Enabled {
			return CapabilityOff("not_enabled", "原厂后台没有打开双 WAN"), 0
		}
		return CapabilityOn(), c.dualHW.Port
	case c.dualRuns == 0:
		return CapabilityOff("starting", "双 WAN 引擎正在启动"), 0
	case c.dualAt.IsZero() && f.NoDualWAN:
		return CapabilityOff("firmware", "这个原厂固件没有双 WAN"), 0
	}
	return CapabilityOff("not_checked", "还没有读到双 WAN 状态"), 0
}

// inventory lists the installed plugins, waiting only briefly: an install in
// progress holds the plugin host for longer. ok is false before the first list.
func (c *capabilityRuntime) inventory(b rpkgBackend, wait time.Duration) (inv rpkghost.Inventory, ok bool) {
	c.mu.Lock()
	if c.invBusy == nil {
		c.invBusy = make(chan struct{})
		go func() {
			got := b.RPKGList()
			c.mu.Lock()
			c.inv, c.invAt = got, time.Now()
			close(c.invBusy)
			c.invBusy = nil
			c.mu.Unlock()
		}()
	}
	busy := c.invBusy
	c.mu.Unlock()
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-busy:
	case <-timer.C:
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.inv, !c.invAt.IsZero()
}

// runCapabilities samples the proxy plugins. A plugin that hangs costs this
// goroutine a few seconds and its sample; no request waits for it.
func (s *Server) runCapabilities(ctx context.Context) {
	b, ok := s.be.(rpkgBackend)
	if !ok {
		return
	}
	t := time.NewTicker(proxySampleEvery)
	defer t.Stop()
	for {
		inv, _ := s.caps.inventory(b, proxySampleLimit)
		s.caps.sampleProxies(ctx, proxyProviders(b, inv))
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func (c *capabilityRuntime) sampleProxies(ctx context.Context, list []proxyProvider) {
	next := map[string]proxySample{}
	for _, p := range list {
		if p.proxyAdapter == nil || proxyProcess(p.item) != "running" || !takesTraffic(p.item) {
			continue
		}
		ask, cancel := context.WithTimeout(ctx, proxySampleLimit)
		on, known := p.enabled(ask)
		cancel()
		if known {
			next[p.item.ID] = proxySample{on: on, at: time.Now(), started: p.item.StartedAt}
		}
	}
	c.mu.Lock()
	c.proxies = next
	c.mu.Unlock()
}

func takesTraffic(item rpkghost.Item) bool {
	return item.NetworkStatus.RedirectActive || item.NetworkStatus.DNSActive
}

func proxyProcess(item rpkghost.Item) string {
	switch item.State {
	case "running":
		return "running"
	case "starting", "backoff":
		return "starting"
	case "failed":
		return "failed"
	}
	return "stopped"
}

func (c *capabilityRuntime) proxyTraffic(p proxyProvider, now time.Time) string {
	if proxyProcess(p.item) != "running" || !takesTraffic(p.item) {
		return "inactive"
	}
	c.mu.Lock()
	got, ok := c.proxies[p.item.ID]
	c.mu.Unlock()
	switch {
	case !ok || got.started != p.item.StartedAt || now.Sub(got.at) >= proxySampleAge:
		return "unknown"
	case got.on:
		return "active"
	}
	return "paused"
}

func (c *capabilityRuntime) proxy(b rpkgBackend, now time.Time) proxyCapabilityView {
	view := proxyCapabilityView{Providers: []proxyProviderView{}}
	if b == nil {
		view.Capability = CapabilityOff("host", "这个基座不能安装插件")
		return view
	}
	inv, ok := c.inventory(b, inventoryWait)
	if !ok {
		view.Capability = CapabilityOff("not_checked", "还没有读到插件列表")
		return view
	}
	best := ""
	for _, p := range proxyProviders(b, inv) {
		item := p.item
		v := proxyProviderView{
			ID: item.ID, Name: item.Manifest.Name, Version: item.Manifest.Version, Revision: item.Manifest.Revision,
			Adapter: p.adapter, Installed: true, Process: proxyProcess(item), Traffic: c.proxyTraffic(p, now),
			Health: item.HealthState, Autostart: item.Autostart,
			APIBase: "/api/v1/rpkg-ui/" + item.ID + "/api/", OpenURL: "/api/v1/rpkg-ui/" + item.ID + "/",
		}
		if v.Health == "" {
			v.Health = "unknown"
		}
		view.Providers = append(view.Providers, v)
		if view.Active == "" && v.Traffic == "active" {
			view.Active = item.ID
		}
		// The best provider speaks for the capability as a whole.
		order := []string{"", "stopped", "failed", "starting", "running"}
		if slices.Index(order, v.Process) > slices.Index(order, best) {
			best = v.Process
		}
	}
	switch best {
	case "running":
		view.Capability = CapabilityOn()
	case "starting":
		view.Capability = CapabilityOff("starting", "代理插件正在启动")
	case "failed":
		view.Capability = CapabilityOff("error", "代理插件启动失败，请查看插件日志")
	case "stopped":
		view.Capability = CapabilityOff("stopped", "代理插件没有运行")
	default:
		view.Capability = CapabilityOff("not_installed", "还没有安装代理插件")
		if len(inv.Items) == 0 && inv.Reason != "" {
			// The host could not read its registry yet.
			view.Capability = CapabilityOff("not_checked", inv.Reason)
		}
	}
	return view
}

func capabilityPorts(hw hwprofile.Profile, wan2 int) []capabilityPort {
	out := make([]capabilityPort, 0, len(hw.Ports))
	for _, p := range hw.Ports {
		role := "lan"
		if p.Role == "wan" {
			role = "wan"
		} else if wan2 > 0 && p.Name == "eth"+string(rune('0'+wan2)) {
			role = "wan2"
		}
		out = append(out, capabilityPort{Name: p.Name, Role: role, MaxSpeed: p.MaxSpeedMbps, LinkUp: p.LinkUp})
	}
	return out
}

// chassisOf names the panel drawing the console has for this case.
func chassisOf(board string) string {
	if b := strings.ToUpper(strings.TrimSpace(board)); b == "SR1010" || b == "SR1010_P" {
		return "sr1010"
	}
	return ""
}

func (s *Server) registerCapabilities(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/capabilities", s.authRead(s.handleCapabilities))
}

func (s *Server) handleCapabilities(w http.ResponseWriter, _ *http.Request) {
	fb, ok := s.be.(capabilityBackend)
	if !ok {
		writeError(w, http.StatusNotImplemented, "unsupported", "这个基座没有能力接口")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	facts, now := fb.CapabilityFacts(), time.Now()
	dual, wan2 := s.caps.dualWAN(facts, now)
	plugins, _ := s.be.(rpkgBackend)

	states := map[string]any{
		"dual_wan": dual, "proxy": s.caps.proxy(plugins, now), "console_ui": s.consoleCapability(),
		"diagnose": CapabilityOn(), "speedtest": CapabilityOn(), "wol": CapabilityOn(), "history": CapabilityOn(),
	}
	if s.history.store == nil {
		states["history"] = CapabilityOff("starting", "历史记录还没有打开")
	}
	for _, key := range []string{
		"mesh", "wifi_radio", "device_schedule", "device_quota", "device_rate", "device_filter", "home_alerts",
		"dns_filter", "dns_optimizer", "firewall", "usb_storage", "ai_mcp", "plugins",
	} {
		c, ok := facts.States[key]
		if !ok {
			c = CapabilityOff("not_checked", "还没有读到状态")
		}
		states[key] = c
	}
	if plugins == nil {
		states["plugins"] = CapabilityOff("host", "这个基座不能安装插件")
	}
	if _, ok := s.be.(devicePolicyBackend); !ok {
		for _, key := range []string{"device_schedule", "device_quota", "device_rate"} {
			states[key] = CapabilityOff("host", "这个基座没有设备管控")
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"contract": map[string]int{"major": contractMajor, "minor": contractMinor},
		"base": map[string]string{
			"name": "zteplus", "version": model.Version, "product_version": model.ProductVersion, "upstream": model.UpstreamVersion(model.Version), "api_version": model.APIVersion,
		},
		"device": capabilityDevice{
			Model: facts.Model, Board: facts.Hardware.BoardType, Chassis: chassisOf(facts.Hardware.BoardType),
			Firmware: facts.Firmware, Ports: capabilityPorts(facts.Hardware, wan2),
		},
		"capabilities": states,
	})
}

func (s *Server) consoleCapability() Capability {
	b, ok := s.be.(interface {
		ConsoleHost() (*rpkghost.Manager, bool)
	})
	if !ok {
		return CapabilityOff("host", "这个基座不能更换界面")
	}
	if _, safe := b.ConsoleHost(); safe {
		return CapabilityOff("stopped", "安全模式下只使用原版界面")
	}
	return CapabilityOn()
}
