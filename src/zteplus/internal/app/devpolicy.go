package app

import (
	"context"
	"errors"
	"math"
	"net/http"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"zteplus/internal/devpolicy"
	"zteplus/internal/server"
	"zteplus/internal/stewards"
	"zteplus/internal/stockweb"
	"zteplus/internal/util"
)

// Device policy ("安全防护 / 设备管控") glue.
//
// Schedule and quota blocks join effectivePausedLocked and are enforced by
// the existing ZTEPLUS_PAUSED sync on the 30-second reconcile tick; no chain
// or timer of their own.  Rate limits are the stock firmware's per-MAC rules,
// read and written only when the policy page asks.
//
// Background cost: RecordDeviceUsage runs on the existing 10-second device
// history tick (a multiply-add per online device).  Usage totals go to tmpfs
// at most every 2 minutes and to flash at most once an hour, only while a
// quota is configured, plus once on a clean shutdown.

const (
	policyRateTTL       = 60 * time.Second
	policyRateMinGap    = 10 * time.Second
	policyRuntimeSave   = 2 * time.Minute
	policyFlashSave     = time.Hour
	policyUsageFileName = "device-usage.json"
	policyFileName      = "device-policy.json"
)

const policyUsageNote = "按每 10 秒的速率估算：子路由上报的 Wi-Fi 设备用实测速率，其余按连接数分摊宽带速率，误差可能较大。"

type devPolicyRuntime struct {
	mu        sync.Mutex
	loaded    bool
	loadErr   string
	file      devpolicy.File
	overrides map[string]time.Time
	meter     devpolicy.Meter

	savedRuntime time.Time
	savedFlash   time.Time
	flashPending bool

	locOnce sync.Once
	loc     *time.Location
	tz      string

	// synced is the policy-blocked set included in the last successful
	// ZTEPLUS_PAUSED sync.  Protected by App.modeMu.
	synced []string

	rateMu sync.Mutex // serialises stock admin logins from this page
	// rates, ratesAt and ratesCred are protected by mu so status reads never
	// wait for a login in progress.
	rates     server.DeviceRateStatus
	ratesAt   time.Time
	ratesCred string
}

func (d *devPolicyRuntime) location() (*time.Location, string) {
	d.locOnce.Do(func() { d.loc, d.tz = devpolicy.Location() })
	return d.loc, d.tz
}

func (a *App) policyDir() string {
	if a.store == nil || a.store.Path() == "" {
		return ""
	}
	return filepath.Dir(a.store.Path())
}

func (a *App) policyUsagePaths() (runtime, flash string) {
	if dir := a.policyDir(); dir != "" {
		flash = filepath.Join(dir, policyUsageFileName)
	}
	if a.store != nil {
		if rt := a.store.Get().RuntimeDir; rt != "" {
			runtime = filepath.Join(rt, policyUsageFileName)
		}
	}
	return runtime, flash
}

// ensurePolicyLoadedLocked reads device-policy.json and restores today's usage.
// Caller holds d.mu.
func (a *App) ensurePolicyLoadedLocked() {
	d := &a.devpol
	if d.loaded {
		return
	}
	d.loaded = true
	d.file = devpolicy.File{Version: devpolicy.FileVersion, Devices: map[string]devpolicy.Policy{}}
	d.overrides = map[string]time.Time{}
	if dir := a.policyDir(); dir != "" {
		f, err := devpolicy.LoadFile(filepath.Join(dir, policyFileName))
		if err != nil {
			d.loadErr = err.Error()
			a.log.Printf("device policy: %v", err)
		}
		d.file = f
	}
	loc, _ := d.location()
	now := a.now()
	rt, fl := a.policyUsagePaths()
	var best devpolicy.Persisted
	for _, p := range []string{rt, fl} {
		if p == "" {
			continue
		}
		if got, ok := devpolicy.LoadPersisted(p); ok && got.SavedAt > best.SavedAt {
			best = got
		}
	}
	if best.SavedAt > 0 {
		d.meter.Restore(best, now, loc)
	}
	// Overrides are deliberately not persisted: after a restart the
	// schedule and quota apply again, which is the safe direction.
}

func (a *App) policyClockOK() bool {
	st := a.clockStatus()
	return !st.Suspect && !(st.Clamped && !st.SNTPOK)
}

// policyBlocked returns the MACs that schedule or quota currently take
// offline.  It may run while modeMu is held; d.mu is a leaf lock.
func (a *App) policyBlocked(now time.Time) []string {
	loc, _ := a.devpol.location()
	clockOK := a.policyClockOK()
	d := &a.devpol
	d.mu.Lock()
	defer d.mu.Unlock()
	a.ensurePolicyLoadedLocked()
	for mac, until := range d.overrides {
		if !now.Before(until) {
			delete(d.overrides, mac)
		}
	}
	var out []string
	for mac, p := range d.file.Devices {
		if !p.Restricts() {
			continue
		}
		u := d.meter.Usage(mac, now, loc)
		v := devpolicy.Evaluate(devpolicy.Input{
			Now: now, Loc: loc, ClockOK: clockOK, Policy: p,
			UsageBytes: u.Bytes, UsageKnown: u.Known, OverrideUntil: d.overrides[mac],
		})
		if v.ByPolicy {
			out = append(out, mac)
		}
	}
	sort.Strings(out)
	return out
}

// RecordDeviceUsage implements the server's usage recorder.
func (a *App) RecordDeviceUsage(samples []devpolicy.Sample, now time.Time) {
	loc, _ := a.devpol.location()
	d := &a.devpol
	d.mu.Lock()
	a.ensurePolicyLoadedLocked()
	d.meter.Add(now, loc, samples)
	snap, runtimePath, flashPath, writeRuntime, writeFlash := a.policyUsageSaveLocked(now, false)
	d.mu.Unlock()
	a.writePolicyUsage(snap, runtimePath, flashPath, writeRuntime, writeFlash)
}

// policyUsageSaveLocked decides what to persist.  Only devices with a policy
// are kept; nothing is written when no device has one.
func (a *App) policyUsageSaveLocked(now time.Time, final bool) (devpolicy.Persisted, string, string, bool, bool) {
	d := &a.devpol
	if len(d.file.Devices) == 0 {
		return devpolicy.Persisted{}, "", "", false, false
	}
	hasQuota := false
	for _, p := range d.file.Devices {
		if p.HasQuota() {
			hasQuota = true
			break
		}
	}
	rt, fl := a.policyUsagePaths()
	writeRuntime := rt != "" && d.meter.Dirty() && (final || now.Sub(d.savedRuntime) >= policyRuntimeSave)
	if !writeRuntime && !(final && d.flashPending) {
		return devpolicy.Persisted{}, "", "", false, false
	}
	snap, dirty := d.meter.Snapshot(now, func(mac string) bool { _, ok := d.file.Devices[mac]; return ok })
	if dirty {
		d.flashPending = true
	}
	if writeRuntime {
		d.savedRuntime = now
	}
	writeFlash := fl != "" && hasQuota && d.flashPending && (final || now.Sub(d.savedFlash) >= policyFlashSave)
	if writeFlash {
		d.savedFlash = now
		d.flashPending = false
	}
	return snap, rt, fl, writeRuntime, writeFlash
}

func (a *App) writePolicyUsage(snap devpolicy.Persisted, runtimePath, flashPath string, writeRuntime, writeFlash bool) {
	if writeRuntime {
		if err := devpolicy.SavePersisted(runtimePath, snap); err != nil {
			a.log.Printf("device policy: save usage: %v", err)
		}
	}
	if writeFlash {
		if err := devpolicy.SavePersisted(flashPath, snap); err != nil {
			a.log.Printf("device policy: save usage to flash: %v", err)
		}
	}
}

// flushPolicyUsage writes the totals once on shutdown.
func (a *App) flushPolicyUsage() {
	d := &a.devpol
	d.mu.Lock()
	if !d.loaded {
		d.mu.Unlock()
		return
	}
	snap, rt, fl, wr, wf := a.policyUsageSaveLocked(a.now(), true)
	d.mu.Unlock()
	a.writePolicyUsage(snap, rt, fl, wr, wf)
}

func policyErr(status int, code, msg string) error {
	return &server.DevicePolicyError{Status: status, Code: code, Message: msg}
}

// meshLinks is the stock EasyMesh view of the LAN.  The device registry itself
// does not know which devices are sub-routers.
func (a *App) meshLinks() map[string]stewards.DeviceLinkMeta {
	if a.mesh == nil {
		return nil
	}
	return a.mesh.ClientLinks()
}

func (a *App) isSubRouter(mac string) bool {
	dev, _ := a.devs.Get(mac)
	return dev.IsMeshNode || a.meshLinks()[mac].IsMeshNode
}

// policyTarget checks that mac is an ordinary LAN device.
func (a *App) policyTarget(mac string) (string, error) {
	norm, err := util.NormalizeMAC(mac)
	if err != nil {
		return "", policyErr(http.StatusBadRequest, "invalid_mac", "设备地址无效")
	}
	dev, ok := a.devs.Get(norm)
	if !ok {
		return "", policyErr(http.StatusNotFound, "unknown_device", "设备列表里没有这台设备，请刷新后重试")
	}
	if dev.Internal || a.isSubRouter(norm) {
		return "", policyErr(http.StatusForbidden, "protected", "路由器和子路由不能设置管控，否则整个家里的网络都会受影响")
	}
	return norm, nil
}

// ---- stock rate limits ----

func (a *App) stockRateCred() (string, bool) {
	if !a.StockWebSupported() {
		return "", false
	}
	meta := a.stockWeb.CredMeta()
	return meta.VerifiedAt, meta.Saved
}

func roundMbps(kbps int64) float64 {
	if kbps <= 0 || kbps >= stockweb.UnlimitedMbps*1000 {
		return 0
	}
	return math.Round(float64(kbps)/100) / 10
}

func rateStatusError(err error) server.DeviceRateStatus {
	switch {
	case errors.Is(err, stockweb.ErrLoginRejected):
		return server.DeviceRateStatus{State: "bad_password", Message: "原厂管理密码不对或已经改过，请重新验证", Rules: []server.DeviceRateRule{}}
	case strings.Contains(err.Error(), "尚未验证并保存原厂后台密码"):
		return server.DeviceRateStatus{State: "no_password", Message: "还没保存原厂管理密码", Rules: []server.DeviceRateRule{}}
	default:
		return server.DeviceRateStatus{State: "error", Message: "读取原厂限速失败：" + err.Error(), Rules: []server.DeviceRateRule{}}
	}
}

// readStockRatesLocked logs in once and reads the per-MAC rules.  Caller
// holds d.rateMu.
func (a *App) readStockRatesLocked(ctx context.Context) server.DeviceRateStatus {
	d := &a.devpol
	cred, saved := a.stockRateCred()
	var st server.DeviceRateStatus
	switch {
	case !a.StockWebSupported():
		st = server.DeviceRateStatus{State: "unsupported", Message: "这台路由器不支持原厂限速", Rules: []server.DeviceRateRule{}}
	case !saved:
		st = server.DeviceRateStatus{State: "no_password", Message: "还没保存原厂管理密码", Rules: []server.DeviceRateRule{}}
	default:
		snap, err := a.stockWeb.ReadStatusWithCheck(ctx, []string{"mac_rate_limits"}, nil)
		switch {
		case err != nil:
			st = rateStatusError(err)
		case snap.MACRateLimits == nil || !snap.MACRateLimits.Available:
			msg := "原厂固件没有提供按设备限速"
			if snap.MACRateLimits != nil && snap.MACRateLimits.Error != "" {
				msg += "（" + snap.MACRateLimits.Error + "）"
			}
			st = server.DeviceRateStatus{State: "unsupported", Message: msg, Rules: []server.DeviceRateRule{}}
		default:
			lim := snap.MACRateLimits
			st = server.DeviceRateStatus{State: "ok", Rules: []server.DeviceRateRule{}}
			if lim.QoSKnown() {
				on := lim.QoSEnabled
				st.QoSEnabled = &on
			}
			for _, r := range lim.Rules {
				mac, err := util.NormalizeMAC(r.MAC)
				if err != nil {
					continue
				}
				st.Rules = append(st.Rules, server.DeviceRateRule{MAC: mac, UpMbps: roundMbps(r.UpKbps), DownMbps: roundMbps(r.DownKbps)})
			}
		}
	}
	now := a.now()
	st.CheckedAt = now.Unix()
	d.mu.Lock()
	d.rates, d.ratesAt, d.ratesCred = st, now, cred
	d.mu.Unlock()
	return st
}

// cachedRates returns the last read, marked unknown when stale credentials
// were used.  It never logs in.
func (a *App) cachedRates() server.DeviceRateStatus {
	d := &a.devpol
	cred, saved := a.stockRateCred()
	d.mu.Lock()
	st, at, used := d.rates, d.ratesAt, d.ratesCred
	d.mu.Unlock()
	if !a.StockWebSupported() {
		return server.DeviceRateStatus{State: "unsupported", Message: "这台路由器不支持原厂限速", Rules: []server.DeviceRateRule{}}
	}
	if !saved {
		return server.DeviceRateStatus{State: "no_password", Message: "还没保存原厂管理密码", Rules: []server.DeviceRateRule{}}
	}
	if at.IsZero() || used != cred {
		return server.DeviceRateStatus{State: "unknown", Rules: []server.DeviceRateRule{}}
	}
	st.Rules = slices.Clone(st.Rules)
	return st
}

// withRateSources labels rules created from this panel.
func (a *App) withRateSources(st server.DeviceRateStatus) server.DeviceRateStatus {
	d := &a.devpol
	d.mu.Lock()
	a.ensurePolicyLoadedLocked()
	for i := range st.Rules {
		st.Rules[i].Source = "stock"
		if d.file.Devices[st.Rules[i].MAC].RateOwned {
			st.Rules[i].Source = "panel"
		}
	}
	d.mu.Unlock()
	return st
}

// DevicePolicyRates implements server.devicePolicyBackend.  It reads the
// stock rules at most once a minute (once per 10 s when refresh is forced).
func (a *App) DevicePolicyRates(ctx context.Context, refresh bool) server.DeviceRateStatus {
	d := &a.devpol
	cred, _ := a.stockRateCred()
	d.rateMu.Lock()
	d.mu.Lock()
	age := a.now().Sub(d.ratesAt)
	fresh := !d.ratesAt.IsZero() && d.ratesCred == cred && d.rates.State != "" && (age < policyRateMinGap || (!refresh && age < policyRateTTL))
	st := d.rates
	d.mu.Unlock()
	if !fresh {
		st = a.readStockRatesLocked(ctx)
	}
	st.Rules = slices.Clone(st.Rules)
	d.rateMu.Unlock()
	return a.withRateSources(st)
}

// setStockRate writes or removes one stock rule and reads it back.  up/down
// of 0 mean unlimited; both 0 removes the rule.  Only this device's rule is
// touched.
func (a *App) setStockRate(ctx context.Context, mac string, up, down float64, enableQoS bool) error {
	if !a.StockWebSupported() {
		return policyErr(http.StatusNotImplemented, "unsupported", "这台路由器不支持原厂限速")
	}
	if _, saved := a.stockRateCred(); !saved {
		return policyErr(http.StatusPreconditionFailed, "no_password", "限速要通过原厂管理页面设置，请先验证原厂管理密码")
	}
	for _, v := range []float64{up, down} {
		if math.IsNaN(v) || v < 0 || v > 1000 || (v > 0 && v < 0.1) {
			return policyErr(http.StatusBadRequest, "invalid_rate", "限速需在 0.1 到 1000 Mbps 之间")
		}
	}
	d := &a.devpol
	d.rateMu.Lock()
	defer d.rateMu.Unlock()
	cred, _ := a.stockRateCred()
	d.mu.Lock()
	cur, at, used := d.rates, d.ratesAt, d.ratesCred
	d.mu.Unlock()
	if at.IsZero() || used != cred || a.now().Sub(at) >= policyRateTTL || cur.State != "ok" {
		cur = a.readStockRatesLocked(ctx)
	}
	switch cur.State {
	case "ok":
	case "bad_password", "no_password":
		return policyErr(http.StatusPreconditionFailed, cur.State, cur.Message)
	case "unsupported":
		return policyErr(http.StatusNotImplemented, "unsupported", cur.Message)
	default:
		return policyErr(http.StatusBadGateway, "stock_failed", cur.Message)
	}
	var existing *server.DeviceRateRule
	for i := range cur.Rules {
		if cur.Rules[i].MAC == mac {
			existing = &cur.Rules[i]
		}
	}
	req := stockweb.ManageRequest{Target: "mac_rate_limit", MAC: mac}
	if up == 0 && down == 0 {
		if existing == nil {
			return nil
		}
		req.Action = "delete"
	} else {
		if existing != nil && existing.UpMbps == up && existing.DownMbps == down {
			return nil
		}
		if cur.QoSEnabled == nil || !*cur.QoSEnabled {
			if !enableQoS {
				return policyErr(http.StatusConflict, "qos_off", "原厂的 QoS 总开关现在是关着的，限速要它打开才生效。确认后会打开这个开关，其他设置不变。")
			}
			if cur.QoSEnabled == nil {
				return policyErr(http.StatusBadGateway, "stock_failed", "读不到原厂 QoS 总开关的状态，为安全起见没有修改")
			}
			on := true
			req.EnableQoS = &on
		}
		upM, downM := up, down
		if upM == 0 {
			upM = stockweb.UnlimitedMbps
		}
		if downM == 0 {
			downM = stockweb.UnlimitedMbps
		}
		req.Action = "set"
		req.UpMbps, req.DownMbps = &upM, &downM
	}
	if _, err := a.stockWeb.ManageWithCheck(ctx, req, nil); err != nil {
		d.mu.Lock()
		d.ratesAt = time.Time{}
		d.mu.Unlock()
		if errors.Is(err, stockweb.ErrLoginRejected) {
			return policyErr(http.StatusPreconditionFailed, "bad_password", "原厂管理密码不对或已经改过，请重新验证")
		}
		return policyErr(http.StatusBadGateway, "stock_failed", "原厂限速没有保存成功："+err.Error())
	}
	back := a.readStockRatesLocked(ctx)
	if back.State != "ok" {
		return policyErr(http.StatusBadGateway, "stock_unverified", "已提交给原厂，但读回失败，请稍后刷新核对")
	}
	var got *server.DeviceRateRule
	for i := range back.Rules {
		if back.Rules[i].MAC == mac {
			got = &back.Rules[i]
		}
	}
	if up == 0 && down == 0 {
		if got != nil {
			return policyErr(http.StatusBadGateway, "stock_unverified", "原厂页面里这台设备的限速还在，请稍后刷新核对")
		}
		return nil
	}
	if got == nil || math.Abs(got.UpMbps-up) > 0.05 || math.Abs(got.DownMbps-down) > 0.05 {
		return policyErr(http.StatusBadGateway, "stock_unverified", "原厂读回的限速和设置的不一致，请稍后刷新核对")
	}
	return nil
}

// ---- status ----

// DevicePolicyStatus implements server.devicePolicyBackend.
func (a *App) DevicePolicyStatus(operatorMAC string) server.DevicePolicyStatus {
	now := a.now()
	loc, tz := a.devpol.location()
	clockOK := a.policyClockOK()
	rates := a.withRateSources(a.cachedRates())
	cfg := a.store.Get()
	v4, v6 := a.accessStatus()

	a.pauseMu.RLock()
	temp := make(map[string]time.Time, len(a.temporary))
	for mac, until := range a.temporary {
		if now.Before(until) {
			temp[mac] = until
		}
	}
	a.pauseMu.RUnlock()

	devices := a.devs.List()
	links := a.meshLinks()
	byMAC := make(map[string]bool, len(devices))
	st := server.DevicePolicyStatus{
		Now: now.Unix(), ClockOK: clockOK, TimeZone: tz, UsageNote: policyUsageNote,
		Usage: map[string]server.DevicePolicyUsage{}, Protected: []string{}, Rates: rates,
		Operator: operatorMAC,
	}
	d := &a.devpol
	d.mu.Lock()
	defer d.mu.Unlock()
	a.ensurePolicyLoadedLocked()
	st.Error = d.loadErr
	usage := func(mac string) *server.DevicePolicyUsage {
		u := d.meter.Usage(mac, now, loc)
		if !u.Known && u.Bytes == 0 {
			return nil
		}
		out := server.DevicePolicyUsage{Bytes: u.Bytes, Known: u.Known, Lossy: u.Lossy}
		if !u.Since.IsZero() {
			out.Since = u.Since.Unix()
		}
		return &out
	}
	for _, dev := range devices {
		byMAC[dev.MAC] = true
		if dev.Internal || dev.IsMeshNode || links[dev.MAC].IsMeshNode {
			st.Protected = append(st.Protected, dev.MAC)
			continue
		}
		if u := usage(dev.MAC); u != nil {
			st.Usage[dev.MAC] = *u
		}
	}
	macs := map[string]bool{}
	for mac := range d.file.Devices {
		macs[mac] = true
	}
	ruleOf := map[string]server.DeviceRateRule{}
	for _, r := range rates.Rules {
		macs[r.MAC] = true
		ruleOf[r.MAC] = r
	}
	for mac, ov := range cfg.Devices {
		if ov.Paused {
			macs[mac] = true
		}
	}
	for mac := range temp {
		macs[mac] = true
	}
	list := make([]string, 0, len(macs))
	for mac := range macs {
		list = append(list, mac)
	}
	sort.Strings(list)
	for _, mac := range list {
		p := d.file.Devices[mac]
		u := d.meter.Usage(mac, now, loc)
		rule, limited := ruleOf[mac]
		v := devpolicy.Evaluate(devpolicy.Input{
			Now: now, Loc: loc, ClockOK: clockOK,
			ManualPaused: cfg.Devices[mac].Paused, TempPauseUntil: temp[mac],
			Policy: p, UsageBytes: u.Bytes, UsageKnown: u.Known,
			OverrideUntil: d.overrides[mac], RateLimited: limited,
		})
		row := server.DevicePolicyDevice{
			MAC: mac, Schedule: p.Schedule, QuotaGB: p.QuotaGB, State: v.State, Reason: v.Reason,
			Paused: cfg.Devices[mac].Paused, Random: devpolicy.IsRandomMAC(mac), Updated: p.UpdatedAt,
			Usage: usage(mac),
		}
		if limited {
			r := rule
			row.Rate = &r
		}
		if !v.Next.IsZero() {
			row.Next = v.Next.Unix()
		}
		if until, ok := d.overrides[mac]; ok && now.Before(until) {
			row.Override = until.Unix()
		}
		if until, ok := temp[mac]; ok {
			row.PauseEnd = until.Unix()
		}
		if v.Block {
			row.Access = &server.DevicePolicyAccess{V4: v4, V6: v6}
		}
		st.Devices = append(st.Devices, row)
	}
	if st.Devices == nil {
		st.Devices = []server.DevicePolicyDevice{}
	}
	return st
}

// ---- writes ----

func (a *App) savePolicyFileLocked(f devpolicy.File) error {
	dir := a.policyDir()
	if dir == "" {
		a.devpol.file = f
		return nil
	}
	if err := devpolicy.SaveFile(filepath.Join(dir, policyFileName), f); err != nil {
		return policyErr(http.StatusInternalServerError, "save_failed", "设备管控设置没有保存成功："+err.Error())
	}
	a.devpol.file = f
	a.devpol.loadErr = ""
	return nil
}

// applyPolicyNow pushes the new blocked set through the normal access sync.
func (a *App) applyPolicyNow() {
	a.syncAccess(context.Background(), false)
}

// SaveDevicePolicy implements server.devicePolicyBackend.
func (a *App) SaveDevicePolicy(ctx context.Context, mac string, req server.DevicePolicyRequest, operatorMAC string) (server.DevicePolicyStatus, error) {
	norm, err := a.policyTarget(mac)
	if err != nil {
		return server.DevicePolicyStatus{}, err
	}
	now := a.now()
	loc, _ := a.devpol.location()
	d := &a.devpol
	d.mu.Lock()
	a.ensurePolicyLoadedLocked()
	if d.loadErr != "" {
		d.mu.Unlock()
		return server.DevicePolicyStatus{}, policyErr(http.StatusConflict, "load_failed", "设备管控配置读取失败，为避免覆盖已停止保存："+d.loadErr)
	}
	if _, ok := d.file.Devices[norm]; !ok && len(d.file.Devices) >= devpolicy.MaxDevices {
		d.mu.Unlock()
		return server.DevicePolicyStatus{}, policyErr(http.StatusConflict, "too_many", "最多为 128 台设备设置管控")
	}
	next := d.file.Devices[norm]
	if next.Schedule != nil {
		s := *next.Schedule
		next.Schedule = &s
	}
	if req.Schedule != nil {
		s := *req.Schedule
		next.Schedule = &s
		if !s.Enabled && s.Days == 0 {
			next.Schedule = nil
		}
	}
	if req.QuotaGB != nil {
		next.QuotaGB = math.Round(*req.QuotaGB*10) / 10
		next.QuotaAction = ""
		if next.QuotaGB > 0 {
			next.QuotaAction = devpolicy.QuotaActionBlock
		}
	}
	if err := next.Validate(); err != nil {
		d.mu.Unlock()
		return server.DevicePolicyStatus{}, policyErr(http.StatusBadRequest, "invalid_policy", err.Error())
	}
	if operatorMAC != "" && operatorMAC == norm && !req.ConfirmSelf {
		u := d.meter.Usage(norm, now, loc)
		v := devpolicy.Evaluate(devpolicy.Input{Now: now, Loc: loc, ClockOK: a.policyClockOK(), Policy: next, UsageBytes: u.Bytes, UsageKnown: u.Known, OverrideUntil: d.overrides[norm]})
		if v.ByPolicy {
			d.mu.Unlock()
			return server.DevicePolicyStatus{}, policyErr(http.StatusConflict, "self_block", "这是你正在用的设备。保存后它会马上断网，这个页面也会打不开。确定要继续吗？")
		}
	}
	d.mu.Unlock()

	// The stock write happens first and outside d.mu: it logs in over HTTP.
	rateTouched := false
	if req.Rate != nil {
		if err := a.setStockRate(ctx, norm, req.Rate.UpMbps, req.Rate.DownMbps, req.EnableQoS); err != nil {
			return server.DevicePolicyStatus{}, err
		}
		rateTouched = true
	}

	d.mu.Lock()
	f := d.file.Clone()
	if rateTouched {
		next.RateOwned = req.Rate.UpMbps > 0 || req.Rate.DownMbps > 0
	} else {
		next.RateOwned = f.Devices[norm].RateOwned
	}
	next.UpdatedAt = now.Unix()
	if next.Empty() {
		delete(f.Devices, norm)
	} else {
		f.Devices[norm] = next
	}
	err = a.savePolicyFileLocked(f)
	d.mu.Unlock()
	if err != nil {
		return server.DevicePolicyStatus{}, err
	}
	a.applyPolicyNow()
	return a.DevicePolicyStatus(operatorMAC), nil
}

// ClearDevicePolicy implements server.devicePolicyBackend.  It removes only
// what this panel set: the schedule, the quota, a running override and a
// stock rate rule the panel owns.  A manual pause is left to the device page.
func (a *App) ClearDevicePolicy(ctx context.Context, mac string, keepRate bool, operatorMAC string) (server.DevicePolicyStatus, error) {
	norm, err := util.NormalizeMAC(mac)
	if err != nil {
		return server.DevicePolicyStatus{}, policyErr(http.StatusBadRequest, "invalid_mac", "设备地址无效")
	}
	d := &a.devpol
	d.mu.Lock()
	a.ensurePolicyLoadedLocked()
	p, ok := d.file.Devices[norm]
	d.mu.Unlock()
	if ok && p.RateOwned && !keepRate {
		if err := a.setStockRate(ctx, norm, 0, 0, false); err != nil {
			return server.DevicePolicyStatus{}, err
		}
	}
	d.mu.Lock()
	delete(d.overrides, norm)
	if ok {
		f := d.file.Clone()
		delete(f.Devices, norm)
		err = a.savePolicyFileLocked(f)
	}
	d.mu.Unlock()
	if err != nil {
		return server.DevicePolicyStatus{}, err
	}
	a.applyPolicyNow()
	return a.DevicePolicyStatus(operatorMAC), nil
}

// OverrideDevicePolicy implements server.devicePolicyBackend: schedule and
// quota are lifted for 30 minutes, a manual pause is not.
func (a *App) OverrideDevicePolicy(_ context.Context, mac string, operatorMAC string) (server.DevicePolicyStatus, error) {
	norm, err := a.policyTarget(mac)
	if err != nil {
		return server.DevicePolicyStatus{}, err
	}
	d := &a.devpol
	d.mu.Lock()
	a.ensurePolicyLoadedLocked()
	p := d.file.Devices[norm]
	if !p.Restricts() {
		d.mu.Unlock()
		return server.DevicePolicyStatus{}, policyErr(http.StatusConflict, "nothing_to_lift", "这台设备没有定时断网或流量配额，不需要放行")
	}
	d.overrides[norm] = a.now().Add(devpolicy.OverrideMinutes * time.Minute)
	d.mu.Unlock()
	a.applyPolicyNow()
	return a.DevicePolicyStatus(operatorMAC), nil
}
