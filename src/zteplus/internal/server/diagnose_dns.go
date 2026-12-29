package server

import (
	"context"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"zteplus/internal/diagnose"
	"zteplus/internal/model"
)

func (s *Server) diagnoseFilter(ctx context.Context, d model.Device, host string) diagnosticCheck {
	st := s.be.Adblock()
	if !st.Enabled || st.Paused || !st.CaptureActive || d.AdblockBypass {
		return diagnosticCheck{"filter", "skip", "未启用过滤", ""}
	}
	if !s.feedGate.TryLock() {
		return diagnosticCheck{"filter", "skip", "暂时无法检查过滤规则", ""}
	}
	defer s.feedGate.Unlock()
	match, err := s.be.Feed(ctx, "adblock", FeedRequest{Action: "lookup", Domain: host})
	if err != nil {
		return diagnosticCheck{"filter", "skip", "暂时无法检查过滤规则", ""}
	}
	switch match.Decision {
	case "blacklisted":
		return diagnosticCheck{"filter", "bad", "命中手动黑名单", ""}
	case "blocked":
		var sources []string
		for _, n := range match.Matches {
			if n < 1 || n > len(AdKinds) || ctx.Err() != nil {
				continue
			}
			status, _ := s.be.Feed(ctx, AdKinds[n-1], FeedRequest{Action: "status"})
			name := "#" + strconv.Itoa(n)
			// Only display bundled names, never a custom subscription address.
			if id := AdPresetID(status.URL); id != "" {
				name += " " + AdPresetName(id)
			}
			sources = append(sources, name)
		}
		return diagnosticCheck{"filter", "bad", "命中过滤列表", strings.Join(sources, " · ")}
	case "allowed", "whitelisted":
		return diagnosticCheck{"filter", "ok", "未被过滤规则拦截", ""}
	default:
		return diagnosticCheck{"filter", "skip", "未启用过滤", ""}
	}
}

func (s *Server) diagnosticLookup(ctx context.Context, host string, local bool) []string {
	if b, ok := s.be.(interface {
		DiagnoseLocalDNS(context.Context, string) ([]string, error)
	}); ok && local {
		ips, err := b.DiagnoseLocalDNS(ctx, host)
		if err == nil {
			return ips
		}
		return nil
	}
	ips, _ := net.DefaultResolver.LookupNetIP(ctx, "ip4", host+".")
	var out []string
	for _, ip := range ips {
		out = append(out, ip.Unmap().String())
	}
	return out
}

func (s *Server) diagnoseDNS(ctx context.Context, d model.Device, t diagnose.Target, iface string, e *diagnose.Evidence, send func(diagnosticCheck)) []string {
	status := s.be.DNS()
	for _, h := range status.Config.Hosts {
		if h.Enabled && strings.EqualFold(strings.TrimSuffix(h.Domain, "."), t.Host) && !diagnose.PublicAnswers([]string{h.IP}) {
			e.Unsafe = true
			send(diagnosticCheck{"dns", "warn", "本地域名指向非公网地址", ""})
			return nil
		}
	}
	filter := s.diagnoseFilter(ctx, d, t.Host)
	send(filter)
	e.Filtered = filter.Status == "bad"
	if e.Filtered || ctx.Err() != nil {
		return nil
	}

	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	// Compare a single direct upstream with the router, not the complete
	// DNS speed-test catalog. Use the second line's marked dialer if active.
	req := DNSProbeRequest{Domain: t.Host}
	ups := status.Config.Upstreams
	if dw := status.DualWANDNS; dw != nil && dw.Active && iface != "" && iface == dw.WAN2Iface {
		req.WAN = "wan2"
		if dw.Mode == "custom" {
			ups = status.Config.WAN2Upstreams
		}
	}
	upstream := DNSUpstreamView{Address: "223.5.5.5:53", Role: "domestic", Enabled: true}
	for _, u := range ups {
		if u.Enabled && u.Role != "overseas" && u.Address != "" && u.Address != "stock" {
			upstream = u
			break
		}
	}
	req.Upstreams = []DNSUpstreamView{upstream}
	result := make(chan DNSProbeEntry, 1)
	go func() {
		res, err := s.be.ProbeDNS(ctx, req)
		if err == nil && len(res.Results) > 0 {
			result <- res.Results[0]
			return
		}
		result <- DNSProbeEntry{}
	}()
	start := time.Now()
	ips := s.diagnosticLookup(ctx, t.Host, status.Running && status.DNSCaptureActive && !d.AdblockBypass)
	local := diagnosticCheck{"dns", "warn", "本地 DNS 没查到地址", diagnosticMS(float64(time.Since(start).Microseconds()) / 1000)}
	e.LocalOK = diagnose.PublicAnswers(ips)
	e.Unsafe = len(ips) > 0 && !e.LocalOK
	if e.LocalOK {
		local.Status, local.Summary = "ok", "本地 DNS 解析成功"
	}
	if e.Unsafe {
		local.Summary = "本地 DNS 返回非公网地址"
	}
	send(local)
	var entry DNSProbeEntry
	select {
	case entry = <-result:
	case <-ctx.Done():
	}
	up := diagnosticCheck{"upstream", "warn", "上游 DNS 没查到地址", ""}
	if entry.OK {
		up.Value = diagnosticMS(float64(entry.RTTMS))
		e.UpstreamOK = diagnose.PublicAnswers(entry.Answers)
		if e.UpstreamOK {
			up.Status, up.Summary = "ok", "上游 DNS 解析成功"
		} else if len(entry.Answers) > 0 {
			e.Unsafe = true
			up.Summary = "上游 DNS 返回非公网地址"
		}
	}
	send(up)
	if e.Unsafe || !e.LocalOK {
		return nil
	}
	// A public address assigned to the router itself is also a local target.
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return nil
	}
	for _, a := range addrs {
		prefix, err := netip.ParsePrefix(a.String())
		if err != nil {
			continue
		}
		for _, ip := range ips {
			if prefix.Addr().Unmap().String() == ip {
				e.Unsafe = true
				return nil
			}
		}
	}
	return ips
}
