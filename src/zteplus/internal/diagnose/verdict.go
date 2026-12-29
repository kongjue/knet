package diagnose

type Action struct {
	Label string `json:"label"`
	Route string `json:"route"`
}
type Verdict struct {
	Cause   string   `json:"cause"`
	Title   string   `json:"title"`
	Detail  string   `json:"detail"`
	Actions []Action `json:"actions"`
}

// Evidence is intentionally independent of UI strings. Missing measurements
// are distinct from failed ones. Only failures on the selected path count.
type Evidence struct {
	Offline, Paused, Weak, PartialLoss                  bool
	RouteBlocked, LineDown, LineFailed, LineOK, OtherOK bool
	Filtered, Unsafe, LocalOK, UpstreamOK               bool
	SiteTested, SiteOK, Overseas                        bool
	Proxy                                               string // unlisted, direct, rejected, stopped, failed, passed, unknown
}

func (e Evidence) Verdict() Verdict {
	device := []Action{{"查看设备", "/clients"}}
	dns := []Action{{"查看 DNS", "/dns?tab=resolver"}}
	proxy := []Action{{"查看代理", "/proxy"}}
	none := []Action{}
	switch {
	case e.Offline:
		return Verdict{"device", "这台设备不在线", "请先确认设备已开机并连上家里的网络。", device}
	case e.Paused:
		return Verdict{"device", "这台设备已暂停上网", "需要上网时，可以在设备详情里恢复。", device}
	case e.Weak:
		return Verdict{"wifi", "Wi-Fi 信号偏弱", "靠近接入点再试一次，看看网页能不能打开。", []Action{{"查看信号", "/clients"}}}
	case e.PartialLoss:
		return Verdict{"device", "设备到路由器有丢包", "请检查网线或无线连接，再试一次。", device}
	case e.RouteBlocked:
		return Verdict{"line", "这台设备的 IPv4 出口被阻断", "请检查设备的宽带出口规则和线路状态。", device}
	case e.LineDown || (e.LineFailed && !e.SiteOK):
		title := "当前宽带连不上国内测试站"
		if e.LineDown {
			title = "当前宽带已断开"
		}
		if e.OtherOK {
			return Verdict{"line", title, "另一条宽带能用，可以切换出口再试。", []Action{{"查看宽带出口", "/clients"}, {"检查宽带", "/settings?tab=wan"}}}
		}
		return Verdict{"line", title, "请检查光猫和宽带网线，再查看拨号状态。", []Action{{"检查宽带", "/settings?tab=wan"}}}
	case e.Filtered:
		return Verdict{"filter", "这个网站被过滤规则拦截了", "请核对命中的规则，确认可信后再加入白名单。", []Action{{"查看规则与名单", "/dns?tab=lists"}}}
	case e.Unsafe:
		return Verdict{"unknown", "未连接这个地址", "解析结果包含非公网地址，请检查网址或 DNS 设置。", dns}
	case !e.LocalOK && e.UpstreamOK:
		return Verdict{"dns", "路由器没能解析这个网址", "上游 DNS 能查到地址，请检查路由器的 DNS 设置。", dns}
	case e.Proxy == "rejected":
		return Verdict{"proxy", "代理规则拒绝了这个网站", "请核对这台设备的分流策略。", []Action{{"查看分流策略", "/proxy?tab=policy"}}}
	case e.Proxy == "failed" || e.Proxy == "stopped":
		title := "代理节点测试失败"
		if e.Proxy == "stopped" {
			title = "代理没有接管这台设备"
		}
		return Verdict{"proxy", title, "请检查代理是否运行，或换个节点再试。", proxy}
	case e.Overseas && e.Proxy == "unlisted" && !e.SiteOK:
		return Verdict{"proxy", "这台设备没走代理", "这是海外服务，直连没有成功。可以检查代理设备名单。", []Action{{"查看代理设备", "/proxy"}}}
	case !e.LocalOK:
		return Verdict{"unknown", "没能查到网站地址", "请核对域名，或换一个网站再检查。", dns}
	case e.Proxy == "unknown":
		return Verdict{"unknown", "暂时无法判断代理是否可用", "请查看代理状态和分流策略。", proxy}
	case e.Proxy == "passed":
		return Verdict{"ok", "代理节点测试通过", "只验证了节点连通性，网站能否通过代理打开仍需实际访问。", none}
	case e.SiteTested && !e.SiteOK && e.LineOK:
		return Verdict{"site", "只有这个网站没连上", "国内测试站能连通。请核对网址，或稍后再试。", none}
	case e.SiteOK:
		return Verdict{"ok", "没有发现网络问题", "路由器能连到网站。如果网页仍打不开，请换个浏览器试试。", none}
	default:
		return Verdict{"unknown", "暂时无法判断", "没有足够的检查结果，请稍后再试。", none}
	}
}
