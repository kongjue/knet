package app

import (
	"cmp"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"zteplus/internal/config"
	"zteplus/internal/hwprofile"
	"zteplus/internal/server"
	"zteplus/internal/stocktune"
	"zteplus/internal/usbstore"
)

// CapabilityFacts implements the source of GET /api/v1/capabilities. Hardware()
// and Status() are avoided on purpose: they run stock commands when stale.
func (a *App) CapabilityFacts() server.CapabilityFacts {
	cfg := a.store.Get()
	a.hwMu.Lock()
	hw := a.hw
	hw.Ports, hw.Radios = slices.Clone(a.hw.Ports), slices.Clone(a.hw.Radios)
	a.hwMu.Unlock()
	if a.opts.Plane == nil {
		// The kernel keeps the link state in memory.
		for i := range hw.Ports {
			b, err := os.ReadFile(filepath.Join("/sys/class/net", hw.Ports[i].Name, "carrier"))
			hw.Ports[i].LinkUp = err == nil && strings.TrimSpace(string(b)) == "1"
		}
	}
	var stock stocktune.Capabilities
	if a.StockTuningSupported() {
		stock = a.stock.Capabilities()
	}
	return server.CapabilityFacts{
		Model: a.displayModelName(cfg), Firmware: a.capabilityFirmware(), Hardware: hw,
		StockCommands: stock.HasSendcmd, NoDualWAN: stock.MissingTables["dualWan"],
		States: a.capabilityStates(cfg, hw, stock),
	}
}

// capabilityFirmware reads the firmware name once; it changes only with a reboot.
func (a *App) capabilityFirmware() string {
	if v := a.firmwareName.Load(); v != nil {
		return *v
	}
	name := a.StockTuningStatus().Attestation.CurrentFirmware
	if name != "" {
		a.firmwareName.Store(&name)
	}
	return name
}

func (a *App) capabilityStates(cfg config.Config, hw hwprofile.Profile, stock stocktune.Capabilities) map[string]server.Capability {
	on, off := server.CapabilityOn, server.CapabilityOff
	out := map[string]server.Capability{
		"mesh":          a.meshCapability(stock),
		"wifi_radio":    wifiCapability(hw, stock),
		"device_rate":   rateCapability(a.cachedRates(), a.StockWebSupported()),
		"dns_filter":    a.dnsCapability(cfg.Adblock.Enabled, "去广告没有打开"),
		"dns_optimizer": a.dnsCapability(hasDNSOptimizer(cfg), "还没有启用 DNS 上游"),
		"usb_storage":   a.usbCapability(hw),
		"plugins":       a.pluginCapability(),
		"home_alerts":   on(),
		"ai_mcp":        on(),
		"firewall":      on(),
	}
	// Excluding one device only means something while filtering works.
	out["device_filter"] = out["dns_filter"]
	policy := a.policyCapability()
	out["device_schedule"], out["device_quota"] = policy, policy
	if !anyChannel(cfg.Notifications) {
		out["home_alerts"] = off("not_enabled", "还没有设置通知渠道")
	}
	if !cfg.AI.Enabled {
		out["ai_mcp"] = off("not_enabled", "AI 接入未开启")
	}
	if !stock.HasSendcmd {
		out["firewall"] = off("host", "这台路由器没有原厂的防火墙接口")
	}
	return out
}

func (a *App) meshCapability(stock stocktune.Capabilities) server.Capability {
	checked, known, enabled := a.mesh.PeekMesh()
	switch {
	case !stock.HasSendcmd:
		return server.CapabilityOff("host", "这台路由器没有原厂的 Mesh 接口")
	case known && enabled:
		return server.CapabilityOn()
	case known:
		return server.CapabilityOff("not_enabled", "原厂后台没有打开 Mesh 组网")
	case checked && stock.MissingTables["MultiAPCfg"]:
		return server.CapabilityOff("firmware", "这个原厂固件没有 Mesh 组网")
	}
	return server.CapabilityOff("not_checked", "还没有读到 Mesh 状态")
}

// wifiCapability says "no radio" only when the board was identified and no
// trace of a wireless driver or tool was found.
func wifiCapability(hw hwprofile.Profile, stock stocktune.Capabilities) server.Capability {
	switch {
	case len(hw.Radios) > 0:
		return server.CapabilityOn()
	case hw.BoardType != "" && hw.WiFiVendor == "generic" && !stock.HasIW && !stock.HasApstats && !stock.HasWlanconfig && stock.ReadinessMode != "carrier":
		return server.CapabilityOff("hardware", "这台路由器没有无线")
	}
	return server.CapabilityOff("not_checked", "还没有读到无线状态")
}

func rateCapability(st server.DeviceRateStatus, supported bool) server.Capability {
	switch st.State {
	case "ok":
		return server.CapabilityOn()
	case "no_password":
		return server.CapabilityOff("needs_password", "需要先填写原厂后台密码")
	case "bad_password":
		return server.CapabilityOff("wrong_password", "原厂后台密码不对或已经改过，请重新填写")
	case "unknown":
		return server.CapabilityOff("not_checked", "还没有读取原厂限速")
	case "unsupported":
		if !supported {
			return server.CapabilityOff("host", "这台路由器没有原厂限速接口")
		}
		// The policy page uses this state for every failed read of the rule
		// page. Only a missing page proves that the firmware has no such rules.
		if strings.Contains(st.Message, "HTTP 404") {
			return server.CapabilityOff("firmware", "这个原厂固件不能给单台设备限速")
		}
		return server.CapabilityOff("error", "原厂后台没有返回限速数据，请重试")
	}
	return server.CapabilityOff("error", cmp.Or(st.Message, "读取原厂限速失败"))
}

func (a *App) dnsCapability(enabled bool, offMessage string) server.Capability {
	switch {
	case !enabled:
		return server.CapabilityOff("not_enabled", offMessage)
	case a.safeMode.Load():
		return server.CapabilityOff("stopped", "安全模式下已停用")
	case a.dpBlocked():
		return server.CapabilityOff("error", a.dpEngineBlockedErr().Error())
	case a.dns == nil || !a.dns.Running():
		if msg := a.getAdblockLastErr(); msg != "" {
			return server.CapabilityOff("error", "DNS 服务没有启动："+msg)
		}
		return server.CapabilityOff("starting", "DNS 服务正在启动")
	}
	return server.CapabilityOn()
}

func (a *App) policyCapability() server.Capability {
	a.devpol.mu.Lock()
	loadErr := a.devpol.loadErr
	a.devpol.mu.Unlock()
	switch {
	case a.safeMode.Load():
		return server.CapabilityOff("stopped", "安全模式下已停用")
	case a.dpBlocked():
		return server.CapabilityOff("error", a.dpEngineBlockedErr().Error())
	case loadErr != "":
		return server.CapabilityOff("error", "设备管控配置读取失败："+loadErr)
	}
	return server.CapabilityOn()
}

func (a *App) usbCapability(hw hwprofile.Profile) server.Capability {
	bound := strings.TrimSpace(a.store.Plugins().USBVolumeID)
	c := &a.usbProbe
	c.mu.Lock()
	checked, vols := !c.checked.IsZero(), slices.Clone(c.vols)
	c.mu.Unlock()
	vol, found := usbstore.ResolveBoundVolume(vols, bound)
	switch {
	case bound == "" && hw.BoardType != "" && !hw.USB.Present && len(vols) == 0:
		return server.CapabilityOff("hardware", "这台路由器没有 USB 接口")
	case bound == "":
		return server.CapabilityOff("not_enabled", "没有绑定 USB 存储")
	case !checked:
		return server.CapabilityOff("not_checked", "还没有读到 USB 存储状态")
	case !found:
		return server.CapabilityOff("error", "绑定的 USB 存储没有插好")
	case vol.ReadOnly:
		return server.CapabilityOff("error", "绑定的 USB 存储是只读的")
	}
	return server.CapabilityOn()
}

func (a *App) pluginCapability() server.Capability {
	h := &a.pluginHost
	switch {
	case a.safeMode.Load():
		return server.CapabilityOff("stopped", "安全模式下已停用插件")
	case h.disabled.Load():
		return server.CapabilityOff("stopped", "插件已停用")
	case h.bootFailed.Load():
		return server.CapabilityOff("error", "插件启动失败，请重启主程序")
	case h.signed.Load() == nil && a.UpdatePending():
		return server.CapabilityOff("starting", "新版本试运行中，确认保留后启动插件")
	case h.signed.Load() == nil:
		return server.CapabilityOff("starting", "插件正在等待主程序就绪")
	}
	return server.CapabilityOn()
}

func anyChannel(n config.NotificationConfig) bool {
	return n.PushPlus.Enabled || n.ServerChan.Enabled || n.WeCom.Enabled || n.Bark.Enabled || n.Telegram.Enabled || n.Webhook.Enabled
}
