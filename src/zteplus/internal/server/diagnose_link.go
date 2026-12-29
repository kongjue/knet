package server

import (
	"bytes"
	"context"
	"fmt"
	"net"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"zteplus/internal/diagnose"
	"zteplus/internal/dualwan"
	"zteplus/internal/model"
)

func diagnosticMS(ms float64) string { return fmt.Sprintf("%.1f ms", ms) }

func diagnoseClient(ctx context.Context, d model.Device, e *diagnose.Evidence, send func(diagnosticCheck)) {
	if d.MAC == "" {
		send(diagnosticCheck{"device", "skip", "未识别本机，仅检查路由器", ""})
		return
	}
	e.Offline, e.Paused = !d.Online, d.Paused
	switch {
	case e.Offline:
		send(diagnosticCheck{"device", "bad", "设备离线", ""})
	case e.Paused:
		send(diagnosticCheck{"device", "bad", "已暂停上网", ""})
	default:
		send(diagnosticCheck{"device", "ok", "设备在线", ""})
	}
	if !d.Online {
		return
	}
	ap := d.MeshParent
	if ap == "" {
		ap = d.MeshParentMAC
	}
	if ap == "" {
		ap = d.PortLabel
	}
	details := []string{}
	if ap != "" {
		details = append(details, ap)
	}
	if d.WiFiBand != "" {
		details = append(details, d.WiFiBand)
	}
	if d.Signal < 0 && d.Signal >= -120 {
		e.Weak = d.Signal < -65
		details = append(details, strconv.Itoa(d.Signal)+" dBm")
	}
	if len(details) > 0 {
		check := diagnosticCheck{"ap", "ok", "接入点", strings.Join(details, " · ")}
		if e.Weak {
			check.Status, check.Summary = "warn", "Wi-Fi 信号偏弱"
		}
		send(check)
	}
	if ip, err := netip.ParseAddr(d.IP); err == nil && ip.Is4() && ip.IsPrivate() {
		send(diagnosticCheck{"ping", "running", "正在测试设备延迟", ""})
		if c, ok := diagnosticPing(ctx, net.IP(ip.AsSlice())); ok {
			e.PartialLoss = c.Status == "warn"
			send(c)
		}
	}
}

// Three individual echoes. pingTime retries silently, which would undercount loss.
func diagnosticPing(ctx context.Context, ip net.IP) (diagnosticCheck, bool) {
	conn, err := (&net.ListenConfig{Control: boundDialer("br0", time.Second).Control}).ListenPacket(ctx, "ip4:icmp", "0.0.0.0")
	if err != nil {
		return diagnosticCheck{}, false
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	var rtt time.Duration
	var replies int
	buf := make([]byte, 256)
	id := uint16(time.Now().UnixNano())
	for seq := range 3 {
		msg := echoRequest(id, uint16(seq))
		start := time.Now()
		_ = conn.SetDeadline(start.Add(600 * time.Millisecond))
		if _, err := conn.WriteTo(msg, &net.IPAddr{IP: ip}); err != nil {
			return diagnosticCheck{}, false
		}
		for {
			n, from, err := conn.ReadFrom(buf)
			if err != nil {
				break
			}
			if a, ok := from.(*net.IPAddr); ok && a.IP.Equal(ip) && n >= 8 && buf[0] == 0 && bytes.Equal(buf[4:8], msg[4:8]) {
				replies++
				rtt += time.Since(start)
				break
			}
		}
	}
	if replies == 0 {
		return diagnosticCheck{"ping", "skip", "设备未回应延迟测试", "0/3"}, true
	}
	status := "ok"
	if replies < 3 {
		status = "warn"
	}
	return diagnosticCheck{"ping", status, "设备延迟与丢包", fmt.Sprintf("%s · %d/3", diagnosticMS(float64(rtt.Microseconds())/1000/float64(replies)), 3-replies)}, true
}

func diagnosticRoute(d model.Device, wan model.WANStatus, m dualwan.Status) string {
	if d.MAC != "" {
		if m.Error == "" && m.PauseUntil <= time.Now().UnixMilli() {
			if route := m.Routes[0][strings.ToLower(d.MAC)]; route != "" {
				return route
			}
			port, _ := strconv.Atoi(strings.TrimPrefix(strings.ToUpper(d.PortLabel), "LAN"))
			rules := m.Rules
			if len(rules.PortRoutes[0]) > 0 || len(rules.BoundPorts) > 0 {
				if port == 0 || d.BehindMesh {
					return ""
				}
				if route := rules.PortRoutes[0][port]; route != "" {
					return route
				}
				if slices.Contains(rules.BoundPorts, port) {
					return "wan2"
				}
			}
			if rules.Defaults[0] != "" {
				return rules.Defaults[0]
			}
			if slices.Contains(rules.BoundIPs, d.IP) {
				return "wan2"
			}
		} else {
			return ""
		}
		if dw := wan.DualWAN; dw != nil && dw.Enabled {
			if slices.Contains(dw.BoundIPs, d.IP) {
				return "wan2"
			}
			if dw.Mode == "policy_bind" {
				return "wan1"
			}
			return ""
		}
	}
	if len(wan.Interfaces) == 1 {
		return wan.Interfaces[0].ID
	}
	return ""
}

func (s *Server) diagnoseWAN(ctx context.Context, d model.Device, e *diagnose.Evidence, send func(diagnosticCheck)) string {
	wan := s.be.Status().WAN
	var m dualwan.Status
	s.dualwan.mu.Lock()
	engine := s.dualwan.engine
	s.dualwan.mu.Unlock()
	if engine != nil && d.MAC != "" {
		m = engine.Snapshot().Manager
	}
	route := diagnosticRoute(d, wan, m)
	e.RouteBlocked = route == "block"
	switch route {
	case "block":
		send(diagnosticCheck{"route", "bad", "IPv4 出口被阻断", ""})
	case "":
		if d.MAC != "" && len(wan.Interfaces) > 1 {
			send(diagnosticCheck{"route", "skip", "无法确定设备出口，使用路由器默认线路", ""})
		}
	default:
		send(diagnosticCheck{"route", "ok", "宽带出口", strings.ToUpper(route)})
	}
	checks := make([]diagnosticCheck, len(wan.Interfaces))
	var wg sync.WaitGroup
	for i, line := range wan.Interfaces {
		wg.Go(func() {
			label := line.Label
			if label == "" {
				label = strings.ToUpper(line.ID)
			}
			c := diagnosticCheck{"line", "bad", "宽带未连接", label}
			unknown := !line.Up && line.State == lineUnknown
			if unknown {
				c.Status, c.Summary = "warn", "线路状态未知"
			}
			if line.Up || unknown {
				// Fixed domestic endpoints also used by doctor and DNS presets. The
				// WAN result must not depend on local DNS working.
				ms, ok := diagnosticConnect(ctx, line.Iface, []string{"223.5.5.5", "1.12.12.12"}, "443")
				if line.Up {
					c.Summary = "国内测试站连接失败"
				} else {
					c.Summary = "线路状态未知，国内测试站连接失败"
				}
				if ok {
					c.Status, c.Summary, c.Value = "ok", "国内测试站可达", label+" · "+diagnosticMS(ms)
				}
			}
			checks[i] = c
		})
	}
	wg.Wait()
	iface := ""
	for i, c := range checks {
		line := wan.Interfaces[i]
		if route != "" && line.ID == route {
			iface = line.Iface
			// An unreadable line is not a confirmed outage.
			e.LineDown = !line.Up && line.State != lineUnknown
			e.LineOK, e.LineFailed = c.Status == "ok", line.Up && c.Status == "bad"
		} else if c.Status == "ok" {
			e.OtherOK = true
		}
		send(c)
	}
	return iface
}

// Dial only validated, pinned numeric addresses. Never re-resolve the host,
// send HTTP data, follow redirects, or try more than two addresses.
func diagnosticConnect(ctx context.Context, iface string, ips []string, port string) (float64, bool) {
	if !diagnose.PublicAnswers(ips) || (port != "80" && port != "443") {
		return 0, false
	}
	dialer := &net.Dialer{Timeout: 2 * time.Second}
	if iface != "" {
		dialer = boundDialer(iface, dialer.Timeout)
	}
	for _, ip := range ips[:min(len(ips), 2)] {
		start := time.Now()
		conn, err := dialer.DialContext(ctx, "tcp4", net.JoinHostPort(ip, port))
		if err == nil {
			ms := float64(time.Since(start).Microseconds()) / 1000
			conn.Close()
			return ms, true
		}
	}
	return 0, false
}
