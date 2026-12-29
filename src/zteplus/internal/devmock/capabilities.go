package devmock

import (
	"slices"

	"zteplus/internal/server"
	"zteplus/internal/stewards"
)

// CapabilityFacts mirrors the mock's own switches. The missing pieces (plugins
// without a plugin host, device policy) are left to the server to report.
func (b *Backend) CapabilityFacts() server.CapabilityFacts {
	hw := b.Hardware()
	st := b.Status()
	b.mu.Lock()
	defer b.mu.Unlock()
	on, off := server.CapabilityOn, server.CapabilityOff
	states := map[string]server.Capability{
		"mesh": off("not_enabled", "原厂后台没有打开 Mesh 组网"), "wifi_radio": on(),
		"dns_filter": on(), "dns_optimizer": on(), "firewall": on(), "home_alerts": on(), "ai_mcp": on(), "plugins": on(),
		"usb_storage": off("hardware", "这台路由器没有 USB 接口"),
	}
	if st.Mesh != nil {
		states["mesh"] = on()
	}
	if !b.cfg.Adblock.Enabled {
		states["dns_filter"] = off("not_enabled", "去广告没有打开")
	}
	if len(b.cfg.DNS.EnabledUpstreams()) == 0 {
		states["dns_optimizer"] = off("not_enabled", "还没有启用 DNS 上游")
	}
	if b.safeMode {
		for _, key := range []string{"dns_filter", "dns_optimizer", "plugins"} {
			states[key] = off("stopped", "安全模式下已停用")
		}
	}
	states["device_filter"] = states["dns_filter"]
	if !slices.ContainsFunc(b.notifications.Channels, func(c stewards.MaskedChannel) bool { return c.Enabled }) {
		states["home_alerts"] = off("not_enabled", "还没有设置通知渠道")
	}
	if !b.cfg.AI.Enabled {
		states["ai_mcp"] = off("not_enabled", "AI 接入未开启")
	}
	return server.CapabilityFacts{
		Model: st.Model, Firmware: b.stockWebStatusLocked().Firmware,
		Hardware: hw, StockCommands: true, States: states,
	}
}
