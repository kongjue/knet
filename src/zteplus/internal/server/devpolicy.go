package server

import (
	"context"
	"errors"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"zteplus/internal/devpolicy"
	"zteplus/internal/model"
	"zteplus/internal/util"
)

// DeviceRateRule is one stock per-MAC rate rule.  0 means no limit in that
// direction.
type DeviceRateRule struct {
	MAC      string  `json:"mac"`
	UpMbps   float64 `json:"up_mbps"`
	DownMbps float64 `json:"down_mbps"`
	// Source is "panel" when this panel created or took over the rule, and
	// "stock" when it was set on the stock admin pages.
	Source string `json:"source"`
}

// DeviceRateStatus is the cached view of the stock rate limiter.  Reading it
// means logging in to the stock admin pages, so it is only refreshed when the
// policy page asks, never on a timer.
type DeviceRateStatus struct {
	// State: ok | unknown (not read yet) | no_password | bad_password |
	// unsupported | error
	State      string           `json:"state"`
	Message    string           `json:"message,omitempty"`
	QoSEnabled *bool            `json:"qos_enabled,omitempty"`
	CheckedAt  int64            `json:"checked_at,omitempty"`
	Rules      []DeviceRateRule `json:"rules"`
}

// DevicePolicyDevice is the live state of one device that has a policy, a
// stock rate rule or a pause.
type DevicePolicyDevice struct {
	MAC      string              `json:"mac"`
	Schedule *devpolicy.Schedule `json:"schedule,omitempty"`
	QuotaGB  float64             `json:"quota_gb,omitempty"`
	Rate     *DeviceRateRule     `json:"rate,omitempty"`
	State    string              `json:"state"`
	Reason   string              `json:"reason,omitempty"`
	Next     int64               `json:"next_change,omitempty"`
	Override int64               `json:"override_until,omitempty"`
	Paused   bool                `json:"paused,omitempty"`
	PauseEnd int64               `json:"pause_until,omitempty"`
	Usage    *DevicePolicyUsage  `json:"usage,omitempty"`
	Access   *DevicePolicyAccess `json:"access,omitempty"`
	Random   bool                `json:"random_mac,omitempty"`
	Updated  int64               `json:"updated_at,omitempty"`
}

// DevicePolicyUsage is today's traffic estimate.
type DevicePolicyUsage struct {
	Bytes int64 `json:"bytes"`
	Known bool  `json:"known"`
	Lossy bool  `json:"lossy,omitempty"`
	Since int64 `json:"since,omitempty"`
}

// DevicePolicyAccess is the result of the last ZTEPLUS_PAUSED sync.
type DevicePolicyAccess struct {
	V4 string `json:"ipv4"`
	V6 string `json:"ipv6"`
}

// DevicePolicyStatus is GET /api/v1/device-policy.  It never logs in to the
// stock admin pages; Rates is whatever was cached by the last explicit read.
type DevicePolicyStatus struct {
	Now       int64                        `json:"now"`
	ClockOK   bool                         `json:"clock_ok"`
	TimeZone  string                       `json:"time_zone"`
	Operator  string                       `json:"operator_mac,omitempty"`
	UsageNote string                       `json:"usage_note"`
	Devices   []DevicePolicyDevice         `json:"devices"`
	Usage     map[string]DevicePolicyUsage `json:"usage"`
	Protected []string                     `json:"protected"`
	Rates     DeviceRateStatus             `json:"rates"`
	Error     string                       `json:"error,omitempty"`
}

// DevicePolicyRate is the requested stock rate; 0 = unlimited, both 0 =
// remove the rule.
type DevicePolicyRate struct {
	UpMbps   float64 `json:"up_mbps"`
	DownMbps float64 `json:"down_mbps"`
}

// DevicePolicyRequest is PUT /api/v1/device-policy/{mac}.  Nil fields are left
// unchanged.
type DevicePolicyRequest struct {
	Schedule    *devpolicy.Schedule `json:"schedule,omitempty"`
	QuotaGB     *float64            `json:"quota_gb,omitempty"`
	Rate        *DevicePolicyRate   `json:"rate,omitempty"`
	EnableQoS   bool                `json:"enable_qos,omitempty"`
	ConfirmSelf bool                `json:"confirm_self,omitempty"`
}

// DevicePolicyError carries an HTTP status and a stable code the panel can
// act on (no_password, bad_password, qos_off, self_block, protected, …).
type DevicePolicyError struct {
	Status  int
	Code    string
	Message string
}

func (e *DevicePolicyError) Error() string { return e.Message }

type devicePolicyBackend interface {
	DevicePolicyStatus(operatorMAC string) DevicePolicyStatus
	DevicePolicyRates(ctx context.Context, refresh bool) DeviceRateStatus
	SaveDevicePolicy(ctx context.Context, mac string, req DevicePolicyRequest, operatorMAC string) (DevicePolicyStatus, error)
	ClearDevicePolicy(ctx context.Context, mac string, keepRate bool, operatorMAC string) (DevicePolicyStatus, error)
	OverrideDevicePolicy(ctx context.Context, mac string, operatorMAC string) (DevicePolicyStatus, error)
}

// deviceUsageRecorder receives the 10-second device rates already sampled for
// the device history charts.
type deviceUsageRecorder interface {
	RecordDeviceUsage(samples []devpolicy.Sample, now time.Time)
}

func (s *Server) recordDeviceUsage(devices []model.Device, now time.Time) {
	rec, ok := s.be.(deviceUsageRecorder)
	if !ok {
		return
	}
	samples := make([]devpolicy.Sample, 0, len(devices))
	for i := range devices {
		d := &devices[i]
		if !d.Online || d.Internal || d.IsMeshNode {
			continue
		}
		down, up := deviceRates(d)
		samples = append(samples, devpolicy.Sample{MAC: d.MAC, Down: down, Up: up})
	}
	rec.RecordDeviceUsage(samples, now)
}

// operatorMAC maps the request's source address to a LAN device.
func (s *Server) operatorMAC(r *http.Request) string {
	return s.operatorMACForIP(clientIP(r))
}

// operatorMACForIP maps a LAN source address to a device MAC, or "".
func (s *Server) operatorMACForIP(ip string) string {
	addr, err := netip.ParseAddr(ip)
	if err != nil {
		return ""
	}
	addr = addr.Unmap()
	for _, d := range s.be.Devices() {
		if d.Internal {
			continue
		}
		if ip, err := netip.ParseAddr(d.IP); err == nil && ip.Unmap() == addr {
			return d.MAC
		}
		for _, raw := range strings.FieldsFunc(d.IPv6, func(r rune) bool { return r == ',' || r == ' ' }) {
			if ip, err := netip.ParseAddr(raw); err == nil && ip == addr {
				return d.MAC
			}
		}
	}
	return ""
}

func (s *Server) devicePolicy(w http.ResponseWriter) (devicePolicyBackend, bool) {
	be, ok := s.be.(devicePolicyBackend)
	if !ok {
		writeError(w, http.StatusNotImplemented, "unsupported", "当前版本不支持设备管控")
	}
	return be, ok
}

func writeDevicePolicyError(w http.ResponseWriter, err error) {
	var pe *DevicePolicyError
	if errors.As(err, &pe) {
		writeError(w, pe.Status, pe.Code, pe.Message)
		return
	}
	writeError(w, http.StatusBadRequest, "device_policy_failed", err.Error())
}

func policyMAC(w http.ResponseWriter, r *http.Request) (string, bool) {
	mac, err := util.NormalizeMAC(r.PathValue("mac"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_mac", "设备地址无效")
		return "", false
	}
	return mac, true
}

func (s *Server) handleDevicePolicyGet(w http.ResponseWriter, r *http.Request) {
	be, ok := s.devicePolicy(w)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, be.DevicePolicyStatus(s.operatorMAC(r)))
}

func (s *Server) handleDevicePolicyRates(w http.ResponseWriter, r *http.Request) {
	be, ok := s.devicePolicy(w)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, be.DevicePolicyRates(ctx, r.URL.Query().Get("refresh") == "1"))
}

func (s *Server) handleDevicePolicyPut(w http.ResponseWriter, r *http.Request) {
	be, ok := s.devicePolicy(w)
	if !ok {
		return
	}
	mac, ok := policyMAC(w, r)
	if !ok {
		return
	}
	var req DevicePolicyRequest
	if !decodeJSON(w, r, &req, 4096) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	st, err := be.SaveDevicePolicy(ctx, mac, req, s.operatorMAC(r))
	if err != nil {
		writeDevicePolicyError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleDevicePolicyDelete(w http.ResponseWriter, r *http.Request) {
	be, ok := s.devicePolicy(w)
	if !ok {
		return
	}
	mac, ok := policyMAC(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	st, err := be.ClearDevicePolicy(ctx, mac, r.URL.Query().Get("keep_rate") == "1", s.operatorMAC(r))
	if err != nil {
		writeDevicePolicyError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleDevicePolicyOverride(w http.ResponseWriter, r *http.Request) {
	be, ok := s.devicePolicy(w)
	if !ok {
		return
	}
	mac, ok := policyMAC(w, r)
	if !ok {
		return
	}
	st, err := be.OverrideDevicePolicy(r.Context(), mac, s.operatorMAC(r))
	if err != nil {
		writeDevicePolicyError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}
