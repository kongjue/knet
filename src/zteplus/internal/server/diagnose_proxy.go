package server

import (
	"context"
	"slices"
	"strconv"
	"strings"
	"time"

	"zteplus/internal/diagnose"
	"zteplus/internal/model"
)

func (s *Server) diagnoseProxy(ctx context.Context, d model.Device, t diagnose.Target, send func(diagnosticCheck)) string {
	b, ok := s.be.(rpkgBackend)
	if !ok || d.MAC == "" || d.IsMeshNode {
		return ""
	}
	report := func(status, summary, state string) string {
		send(diagnosticCheck{"proxy", status, summary, ""})
		return state
	}
	inventory := b.RPKGList()
	if p, ok := activeProxy(proxyProviders(b, inventory)); ok {
		item := p.item
		scope := item.NetworkConfig
		listed := scope.RedirectScope == "lan" || (scope.RedirectScope == "devices" && slices.ContainsFunc(scope.Devices, func(v string) bool { return strings.EqualFold(v, d.MAC) }))
		if !listed {
			return report("skip", "这台设备没走代理", "unlisted")
		}
		if !item.Running || !item.NetworkStatus.RedirectActive {
			return report("bad", "代理未接管流量", "stopped")
		}
		ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		if on, known := p.enabled(ctx); known && !on {
			return report("bad", "代理已暂停", "stopped")
		}
		port, _ := strconv.Atoi(t.Port)
		client := d.IP
		if client == "" {
			client = d.MAC
		}
		rule, ok := p.rule(ctx, client, t.Host, port)
		if !ok {
			return report("warn", "没有查到代理规则", "unknown")
		}
		if strings.EqualFold(rule.Target, "REJECT") || strings.EqualFold(rule.Outbound, "REJECT") {
			return report("bad", "代理规则拒绝访问", "rejected")
		}
		if strings.EqualFold(rule.Target, "DIRECT") || strings.EqualFold(rule.Outbound, "DIRECT") {
			return report("ok", "代理规则选择直连", "direct")
		}
		if rule.Outbound == "" {
			return report("warn", "没有查到代理节点", "unknown")
		}
		send(diagnosticCheck{"proxy", "ok", "规则选择代理", ""})
		switch ms, result := p.node(ctx, rule.Outbound); result {
		case nodeOK:
			send(diagnosticCheck{"node", "ok", "代理节点可用", diagnosticMS(float64(ms))})
			return "passed"
		case nodeFailed:
			send(diagnosticCheck{"node", "bad", "代理节点测试失败", ""})
			return "failed"
		}
		return report("warn", "节点测试没有返回结果", "unknown")
	}
	if inventory.Reason == "" && t.OverseasService() {
		return report("skip", "这台设备没走代理", "unlisted")
	}
	return ""
}
