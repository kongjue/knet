package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"zteplus/internal/diagnose"
	"zteplus/internal/model"
	"zteplus/internal/util"
)

type diagnosticCheck struct {
	ID      string `json:"id"`
	Status  string `json:"status"`
	Summary string `json:"summary"`
	Value   string `json:"value,omitempty"`
}

type diagnosticReport struct {
	Overall string            `json:"overall"`
	Verdict diagnose.Verdict  `json:"verdict"`
	Checks  []diagnosticCheck `json:"checks"`
	Device  string            `json:"device,omitempty"`
	Host    string            `json:"host"`
}

type diagnosticRequest struct {
	Device string `json:"device"`
	Target string `json:"target"`
}

func (s *Server) handleDiagnose(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	var input diagnosticRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	dec.DisallowUnknownFields()
	if dec.Decode(&input) != nil || dec.Decode(new(any)) != io.EOF {
		writeError(w, 400, "invalid_json", "检查参数无效")
		return
	}
	target, valid := diagnose.ParseTarget(input.Target)
	if !valid {
		writeError(w, 400, "invalid_target", "请输入公网域名或网址，仅支持 80 和 443 端口")
		return
	}
	if input.Device != "" {
		mac, err := util.NormalizeMAC(input.Device)
		if err != nil {
			writeError(w, 400, "invalid_device", "设备地址无效")
			return
		}
		input.Device = mac
	}
	if !s.diagnosing.CompareAndSwap(false, true) {
		writeError(w, 409, "busy", "已有网络检查正在进行，请稍后再试")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	stream := strings.Contains(r.Header.Get("Accept"), "application/x-ndjson")
	// The worker also owns the gate while a non-cancellable backend snapshot
	// finishes. It never touches the response or retains the request body.
	updates := make(chan diagnosticCheck, 1)
	done := make(chan diagnose.Evidence, 1)
	remote := clientIP(r)
	var device string
	go func() {
		defer close(updates)
		defer close(done)
		defer s.diagnosing.Store(false)
		devices := s.be.Devices()
		s.ap.apply(devices, time.Now())
		d := diagnosticDevice(devices, input.Device, remote)
		if input.Device != "" && d.MAC == "" {
			return
		}
		device = d.MAC
		send := func(c diagnosticCheck) {
			select {
			case updates <- c:
			case <-ctx.Done():
			}
		}
		result := s.runDiagnosis(ctx, d, target, send)
		done <- result
	}()
	var checks []diagnosticCheck
	for updates != nil {
		select {
		case <-ctx.Done():
			if r.Context().Err() == nil {
				writeError(w, 504, "timeout", "检查超时，请稍后再试")
			}
			return
		case c, ok := <-updates:
			if !ok {
				updates = nil
				break
			}
			if c.Status != "running" {
				checks = append(checks, c)
			}
			if stream {
				w.Header().Set("Content-Type", "application/x-ndjson")
				if json.NewEncoder(w).Encode(c) != nil || http.NewResponseController(w).Flush() != nil {
					return
				}
			}
		}
	}
	evidence, found := <-done
	if !found {
		writeError(w, 404, "not_found", "没有找到这台设备")
		return
	}
	if ctx.Err() != nil {
		writeError(w, 504, "timeout", "检查超时，请稍后再试")
		return
	}
	verdict := evidence.Verdict()
	overall := "bad"
	switch verdict.Cause {
	case "ok":
		overall = "ok"
	case "wifi", "unknown":
		overall = "warn"
	}
	report := diagnosticReport{overall, verdict, checks, device, target.Host}
	if stream {
		_ = json.NewEncoder(w).Encode(report)
		return
	}
	writeJSON(w, 200, report)
}

func diagnosticDevice(devices []model.Device, mac, remote string) model.Device {
	ip, _ := netip.ParseAddr(remote)
	for _, d := range devices {
		if d.Internal {
			continue
		}
		if mac != "" {
			if strings.EqualFold(d.MAC, mac) {
				return d
			}
			continue
		}
		if !ip.IsValid() || !d.Online {
			continue
		}
		for _, addr := range []string{d.IP, d.IPv6} {
			if parsed, err := netip.ParseAddr(addr); err == nil && ip.Unmap() == parsed.Unmap() {
				return d
			}
		}
	}
	return model.Device{}
}

func (s *Server) runDiagnosis(ctx context.Context, d model.Device, t diagnose.Target, send func(diagnosticCheck)) diagnose.Evidence {
	var e diagnose.Evidence
	diagnoseClient(ctx, d, &e, send)
	if ctx.Err() != nil {
		return e
	}
	send(diagnosticCheck{"line", "running", "正在检查宽带", ""})
	iface := s.diagnoseWAN(ctx, d, &e, send)
	if ctx.Err() != nil {
		return e
	}
	send(diagnosticCheck{"dns", "running", "正在检查 DNS 与过滤", ""})
	ips := s.diagnoseDNS(ctx, d, t, iface, &e, send)
	if ctx.Err() != nil {
		return e
	}
	if !e.Unsafe && !e.Filtered && !e.RouteBlocked {
		send(diagnosticCheck{"proxy", "running", "正在检查代理", ""})
		e.Proxy = s.diagnoseProxy(ctx, d, t, send)
		e.Overseas = t.OverseasService()
	}
	if len(ips) == 0 || e.LineDown || e.RouteBlocked || ctx.Err() != nil {
		send(diagnosticCheck{"site", "skip", "未尝试直连", t.Host})
		return e
	}
	e.SiteTested = true
	send(diagnosticCheck{"site", "running", "正在连接网站", t.Host})
	ms, ok := diagnosticConnect(ctx, iface, ips, t.Port)
	e.SiteOK = ok
	if ok {
		send(diagnosticCheck{"site", "ok", "网站端口可达", t.Host + ":" + t.Port + " · " + diagnosticMS(ms)})
	} else {
		status := "bad"
		if e.Proxy == "passed" {
			status = "warn"
		}
		send(diagnosticCheck{"site", status, "网站直连失败", t.Host + ":" + t.Port})
	}
	return e
}
