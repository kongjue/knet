package server

import (
	"bytes"
	"crypto/ed25519"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
	"time"

	"zteplus/internal/config"
	"zteplus/internal/model"
	"zteplus/internal/rpkg"
	"zteplus/internal/rpkghost"
	"zteplus/web"
)

var (
	xzStreamMagic = []byte{0xfd, '7', 'z', 'X', 'Z', 0x00}
	gzipMagic     = []byte{0x1f, 0x8b}
	tarUstarMagic = []byte("ustar")
)

func isXZMagic(head []byte) bool {
	return len(head) >= len(xzStreamMagic) && bytes.Equal(head[:len(xzStreamMagic)], xzStreamMagic)
}

func isRPKGMagic(head []byte) bool {
	if len(head) >= len(gzipMagic) && bytes.Equal(head[:len(gzipMagic)], gzipMagic) {
		return true
	}
	if len(head) >= 262 && bytes.Equal(head[257:262], tarUstarMagic) {
		return true
	}
	return false
}

func isSystemConsoleManifest(m rpkg.Manifest) bool {
	if m.Kind == rpkg.KindPage && m.Console != nil {
		return true
	}
	id := strings.ToLower(strings.TrimSpace(m.ID))
	return id == "knet-console" || id == "homelab-ui"
}

func isProxyPluginManifest(m rpkg.Manifest) bool {
	id := strings.ToLower(strings.TrimSpace(m.ID))
	if id == "knet-proxy" || id == "zteclash" {
		return true
	}
	return slices.ContainsFunc(m.Provides, func(p rpkg.ProvidedSpec) bool {
		return strings.EqualFold(strings.TrimSpace(p.Capability), "proxy")
	})
}

// SystemPackageInspect is returned by POST /api/v1/system/update/inspect-package.
// Package type is determined strictly from verified magic bytes, ELF/package
// headers, signature verification, and manifest metadata — never from filename.
type SystemPackageInspect struct {
	Kind             string         `json:"kind"` // base | console_ui | proxy_plugin | plugin
	DetectedFormat   string         `json:"detected_format"`
	DisplayName      string         `json:"display_name"`
	PackageID        string         `json:"package_id,omitempty"`
	AlreadyInstalled bool           `json:"already_installed,omitempty"`
	CurrentVersion   string         `json:"current_version,omitempty"`
	TargetVersion    string         `json:"target_version,omitempty"`
	StorageLocation  string         `json:"storage_location,omitempty"`
	RequiresRestart  bool           `json:"requires_restart"`
	RestartNotice    string         `json:"restart_notice,omitempty"`
	Compatible       bool           `json:"compatible"`
	Blocked          bool           `json:"blocked"`
	Checks           []rpkg.Check   `json:"checks,omitempty"`
	CorePreview      *UpdatePreview `json:"core_preview,omitempty"`
	RpkgReport       *rpkg.Report   `json:"rpkg_report,omitempty"`
}

// SystemUpdateTx persists the staged system update state across daemon restarts
// and browser reloads without fabricating cross-process atomicity.
type SystemUpdateTx struct {
	ID        string   `json:"id,omitempty"`
	Channel   string   `json:"channel,omitempty"`
	Plan      []string `json:"plan,omitempty"`    // ordered: ["base"], ["console_ui"], or ["base", "console_ui"]
	Applied   []string `json:"applied,omitempty"` // actually confirmed components in this tx
	Phase     string   `json:"phase"`             // idle | base_pending | base_done_ui_pending | ui_pending | ui_trial | completed | base_failed | ui_failed | rolled_back
	BaseFrom  string   `json:"base_from,omitempty"`
	BaseTo    string   `json:"base_to,omitempty"`
	UIFrom    string   `json:"ui_from,omitempty"`
	UITo      string   `json:"ui_to,omitempty"`
	Error     string   `json:"error,omitempty"`
	UpdatedAt string   `json:"updated_at,omitempty"`
}

// SystemUpdateTxRequest updates the persisted system update transaction journal.
type SystemUpdateTxRequest struct {
	Action   string   `json:"action"` // start | advance | fail | clear | rolled_back
	ID       string   `json:"id,omitempty"`
	Channel  string   `json:"channel,omitempty"`
	Plan     []string `json:"plan,omitempty"`
	Applied  []string `json:"applied,omitempty"`
	Phase    string   `json:"phase,omitempty"`
	BaseFrom string   `json:"base_from,omitempty"`
	BaseTo   string   `json:"base_to,omitempty"`
	UIFrom   string   `json:"ui_from,omitempty"`
	UITo     string   `json:"ui_to,omitempty"`
	Error    string   `json:"error,omitempty"`
}

// SystemComponentStatus describes one system component (base or console_ui).
type SystemComponentStatus struct {
	Installed          bool   `json:"installed"`
	Embedded           bool   `json:"embedded,omitempty"`
	ID                 string `json:"id,omitempty"`
	CurrentVersion     string `json:"current_version,omitempty"`
	CurrentBuild       string `json:"current_build,omitempty"`
	IsPrerelease       bool   `json:"is_prerelease,omitempty"`
	LatestVersion      string `json:"latest_version,omitempty"`
	LatestIsPrerelease bool   `json:"latest_is_prerelease,omitempty"`
	HasUpdate          bool   `json:"has_update"`
	Comparison         int    `json:"comparison,omitempty"`
	CheckState         string `json:"check_state,omitempty"`
	BackupAvailable    bool   `json:"backup_available"`
	BackupVersion      string `json:"backup_version,omitempty"`
	Pending            bool   `json:"pending,omitempty"`
	TrialActive        bool   `json:"trial_active,omitempty"`
	TrialExpiresAt     int64  `json:"trial_expires_at,omitempty"`
	UnconfirmedVersion string `json:"unconfirmed_version,omitempty"`
	LastError          string `json:"last_error,omitempty"`
	Notes              string `json:"notes,omitempty"`
	ChannelFallback    bool   `json:"channel_fallback,omitempty"`
}

// SystemUpdateActionPlan summarizes what a unified "立即更新" action will do.
type SystemUpdateActionPlan struct {
	HasUpdate            bool     `json:"has_update"`
	Components           []string `json:"components,omitempty"` // ordered: ["base"], ["console_ui"], ["base", "console_ui"]
	Staged               bool     `json:"staged,omitempty"`
	RequiresRestart      bool     `json:"requires_restart"`
	Summary              string   `json:"summary"`
	RestartNotice        string   `json:"restart_notice,omitempty"`
	CompatibilityWarning string   `json:"compatibility_warning,omitempty"`
}

// SystemRollbackPlan describes the trusted "恢复上一版" target computed from the
// actual persisted transaction intersected with verified live backups.
type SystemRollbackPlan struct {
	Available         bool     `json:"available"`
	Components        []string `json:"components,omitempty"` // reverse order when both: ["console_ui", "base"]
	Staged            bool     `json:"staged,omitempty"`
	RequiresRestart   bool     `json:"requires_restart"`
	BaseTargetVersion string   `json:"base_target_version,omitempty"`
	UITargetVersion   string   `json:"ui_target_version,omitempty"`
	Reason            string   `json:"reason,omitempty"`
	RestartNotice     string   `json:"restart_notice,omitempty"`
}

// SystemUpdatePlan is returned by GET /api/v1/system/update/plan.
type SystemUpdatePlan struct {
	Channel           string                 `json:"channel"`
	AvailableChannels []string               `json:"available_channels"`
	ChannelFallback   bool                   `json:"channel_fallback,omitempty"`
	ChannelMessage    string                 `json:"channel_message,omitempty"`
	Base              SystemComponentStatus  `json:"base"`
	UI                SystemComponentStatus  `json:"ui"`
	UpdatePlan        SystemUpdateActionPlan `json:"update_plan"`
	RollbackPlan      SystemRollbackPlan     `json:"rollback_plan"`
	Transaction       SystemUpdateTx         `json:"transaction"`
}

type systemUpdateTxBackend interface {
	ReadSystemUpdateTx() (SystemUpdateTx, error)
	SaveSystemUpdateTx(SystemUpdateTx) error
}

func (s *Server) readSystemUpdateTx() SystemUpdateTx {
	if b, ok := s.be.(systemUpdateTxBackend); ok {
		if tx, err := b.ReadSystemUpdateTx(); err == nil {
			if tx.Phase == "" {
				tx.Phase = "idle"
			}
			return tx
		}
	}
	return SystemUpdateTx{Phase: "unavailable", Error: "更新记录不可读，已停止系统更新"}
}

func (s *Server) saveSystemUpdateTx(tx SystemUpdateTx) error {
	if b, ok := s.be.(systemUpdateTxBackend); ok {
		return b.SaveSystemUpdateTx(tx)
	}
	return nil
}

func baseShownVersion(st UpdateStatus) string {
	if strings.TrimSpace(st.ProductVersion) != "" {
		return strings.TrimSpace(st.ProductVersion)
	}
	return strings.TrimSpace(st.Version)
}

func baseBackupVersion(st UpdateStatus) string {
	if st.Backup == nil || !st.Backup.Exists {
		return ""
	}
	if strings.TrimSpace(st.Backup.ProductVersion) != "" {
		return strings.TrimSpace(st.Backup.ProductVersion)
	}
	if strings.TrimSpace(st.Backup.Version) != "" {
		return strings.TrimSpace(st.Backup.Version)
	}
	if strings.TrimSpace(st.State.PreviousProductVersion) != "" {
		return strings.TrimSpace(st.State.PreviousProductVersion)
	}
	return strings.TrimSpace(st.State.PreviousVersion)
}

func findConsoleUIItem(items []rpkghost.Item) *rpkghost.Item {
	for i := range items {
		if isSystemConsoleManifest(items[i].Manifest) {
			return &items[i]
		}
	}
	return nil
}

func normalizeComponentList(in []string) []string {
	var out []string
	for _, c := range in {
		c = strings.TrimSpace(c)
		if (c == "base" || c == "console_ui") && !slices.Contains(out, c) {
			out = append(out, c)
		}
	}
	return out
}

func legacyBatch(tx SystemUpdateTx) bool {
	return len(tx.Plan) > 1 || len(tx.Applied) > 1 || tx.Phase == "base_done_ui_pending"
}

func reconcileSystemTx(tx SystemUpdateTx, core UpdateStatus, curUI string, trialActive bool, fallbackMsg string) (SystemUpdateTx, bool) {
	if legacyBatch(tx) {
		return tx, false
	}
	changed := false
	if tx.Phase == "" {
		tx.Phase = "idle"
	}
	curBase := baseShownVersion(core)
	switch tx.Phase {
	case "base_pending":
		if strings.TrimSpace(core.State.LastRollbackReason) != "" {
			tx.Phase = "base_failed"
			tx.Error = strings.TrimSpace(core.State.LastRollbackReason)
			tx.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
			changed = true
		} else if !core.Pending && tx.BaseTo != "" && strings.EqualFold(strings.TrimPrefix(curBase, "v"), strings.TrimPrefix(tx.BaseTo, "v")) {
			if !slices.Contains(tx.Applied, "base") {
				tx.Applied = append(tx.Applied, "base")
			}
			tx.Phase = "completed"
			tx.Error = ""
			tx.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
			changed = true
		}
	case "ui_trial":
		if fallbackMsg != "" {
			tx.Phase = "ui_failed"
			tx.Error = fallbackMsg
			tx.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
			changed = true
		} else if !trialActive && tx.UITo != "" && strings.EqualFold(strings.TrimPrefix(curUI, "v"), strings.TrimPrefix(tx.UITo, "v")) {
			if !slices.Contains(tx.Applied, "console_ui") {
				tx.Applied = append(tx.Applied, "console_ui")
			}
			tx.Phase = "completed"
			tx.Error = ""
			tx.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
			changed = true
		}
	}
	return tx, changed
}

func (s *Server) buildSystemUpdatePlan(r *http.Request) SystemUpdatePlan {
	s.systemTxGate.Lock()
	defer s.systemTxGate.Unlock()
	core := s.be.UpdateStatus()
	channel := core.Channel
	if ch, ok := config.NormalizeUpdateChannel(channel); ok {
		channel = ch
	} else {
		channel = config.UpdateChannelStable
	}
	availChannels := core.AvailableChannels
	if len(availChannels) == 0 {
		availChannels = []string{config.UpdateChannelStable, config.UpdateChannelBeta}
	}

	var uiItem *rpkghost.Item
	if rb, ok := s.be.(rpkgBackend); ok {
		uiItem = findConsoleUIItem(rb.RPKGList().Items)
	}

	var (
		trialActive    bool
		trialExpiresAt int64
		unconfirmedVer string
		fallbackMsg    string
		activeUIVer    string
		confirmedUIVer string
	)
	if cb, ok := s.be.(consoleBackend); ok {
		c := &s.consoleUI
		c.Lock()
		page, t, safe := c.resolve(cb, r)
		m, _ := cb.ConsoleHost()
		st := c.statusLocked(m, page, safe)
		c.Unlock()
		if t != nil {
			trialActive = true
			trialExpiresAt = t.Expires
		}
		if act, ok := st["active"].(map[string]any); ok {
			if v, ok := act["version"].(string); ok {
				activeUIVer = v
			}
		}
		if fb, ok := st["last_fallback"].(*consoleFallback); ok && fb != nil && !fb.awaitingTrial && uiItem != nil && fb.ID == uiItem.ID {
			fallbackMsg = fb.Message
			if fallbackMsg == "" {
				fallbackMsg = fb.Reason
			}
		}
		opts, _ := st["options"].([]rpkghost.ConsolePage)
		for _, o := range opts {
			if uiItem == nil || o.ID != uiItem.ID || !o.Compatible {
				continue
			}
			// Confirmation is bound to the installed digest, not just the version label.
			if o.Confirmed {
				confirmedUIVer = o.Version
			} else {
				unconfirmedVer = o.Version
			}
		}
	}

	baseLatest := ""
	baseLatestPre := false
	baseCmp := 0
	baseNotes := ""
	baseHasUpdate := false
	if core.LastCheck != nil {
		baseLatest = core.LastCheck.LatestProductVersion
		if baseLatest == "" {
			baseLatest = core.LastCheck.LatestVersion
		}
		baseLatestPre = core.LastCheck.LatestIsPrerelease
		baseCmp = core.LastCheck.Comparison
		baseNotes = core.LastCheck.Notes
		baseHasUpdate = core.CheckState == "update_available" && core.LastCheck.HasUpdate
	}
	baseComp := SystemComponentStatus{
		Installed:          true,
		ID:                 "knet-base",
		CurrentVersion:     baseShownVersion(core),
		CurrentBuild:       core.ProductBuild,
		IsPrerelease:       core.IsPrerelease,
		LatestVersion:      baseLatest,
		LatestIsPrerelease: baseLatestPre,
		HasUpdate:          baseHasUpdate,
		Comparison:         baseCmp,
		CheckState:         core.CheckState,
		BackupAvailable:    core.Backup != nil && core.Backup.Exists,
		BackupVersion:      baseBackupVersion(core),
		Pending:            core.Pending,
		LastError:          core.State.LastRollbackReason,
		Notes:              baseNotes,
		ChannelFallback:    core.ChannelFallback,
	}

	embeddedMeta, embeddedConsole := web.EmbeddedConsoleMeta()
	uiComp := SystemComponentStatus{Installed: uiItem != nil}
	if embeddedConsole {
		uiComp = SystemComponentStatus{
			Installed:       true,
			Embedded:        true,
			ID:              embeddedMeta.ID,
			CurrentVersion:  embeddedMeta.Version,
			IsPrerelease:    rpkghost.IsPrereleaseVersion(embeddedMeta.Version),
			HasUpdate:       false,
			CheckState:      "embedded",
			BackupAvailable: baseComp.BackupAvailable,
			BackupVersion:   baseComp.BackupVersion,
		}
		trialActive = false
		fallbackMsg = ""
	} else if uiItem != nil {
		curUI := activeUIVer
		if curUI == "" {
			curUI = uiItem.Manifest.Version
		}
		uiComp.ID = uiItem.ID
		uiComp.CurrentVersion = curUI
		uiComp.IsPrerelease = rpkghost.IsPrereleaseVersion(curUI)
		uiComp.LatestVersion = uiItem.LatestVersion
		uiComp.LatestIsPrerelease = uiItem.LatestIsPrerelease
		uiComp.HasUpdate = uiItem.MarketRepo != "" && (uiItem.UpdateStatus == "available" || uiItem.UpdateStatus == "manual")
		uiComp.Comparison = uiItem.UpdateComparison
		uiComp.CheckState = uiItem.UpdateStatus
		uiComp.BackupAvailable = uiItem.RollbackAvailable
		uiComp.BackupVersion = uiItem.PreviousVersion
		uiComp.TrialActive = trialActive
		uiComp.TrialExpiresAt = trialExpiresAt
		uiComp.UnconfirmedVersion = unconfirmedVer
		uiComp.LastError = fallbackMsg
		uiComp.ChannelFallback = uiItem.ChannelFallback
	}

	tx := s.readSystemUpdateTx()
	if nextTx, changed := reconcileSystemTx(tx, core, confirmedUIVer, trialActive, fallbackMsg); changed {
		if err := s.saveSystemUpdateTx(nextTx); err == nil {
			tx = nextTx
		} else {
			tx.Phase = "unavailable"
			tx.Error = "更新记录保存失败"
		}
	}

	var updateComponents []string
	if baseComp.HasUpdate {
		updateComponents = append(updateComponents, "base")
	}
	if uiComp.HasUpdate && !baseComp.HasUpdate {
		updateComponents = append(updateComponents, "console_ui")
	}

	channelFallback := core.ChannelFallback || uiComp.ChannelFallback
	channelMsg := core.ChannelMessage
	if channelMsg == "" && channelFallback {
		channelMsg = "测试渠道暂时不可用，当前仅检查正式版更新"
	}
	aheadStable := channel == config.UpdateChannelStable &&
		((baseComp.IsPrerelease && baseComp.Comparison < 0) || (uiComp.IsPrerelease && uiComp.Comparison < 0))
	if channelMsg == "" && aheadStable {
		channelMsg = "当前运行测试版（高于稳定版），切回稳定版不会自动降级，后续将在更高正式版发布后提示更新"
	}

	actionPlan := SystemUpdateActionPlan{
		HasUpdate:       len(updateComponents) > 0,
		Components:      updateComponents,
		Staged:          len(updateComponents) > 1,
		RequiresRestart: slices.Contains(updateComponents, "base"),
	}
	switch {
	case legacyBatch(tx) || tx.Phase == "unavailable" || tx.Phase == "base_pending" || tx.Phase == "ui_pending" || tx.Phase == "ui_trial" || core.Pending || trialActive:
		actionPlan = SystemUpdateActionPlan{Summary: "上次更新状态待核对，已停止后续更新"}
	case baseComp.HasUpdate && uiComp.HasUpdate:
		actionPlan.Summary = "基座和界面均有更新，本次仅更新基座"
		actionPlan.RestartNotice = "基座重启确认后会回收旧包。请重新检查并单独更新界面，两者不能一起回退。"
	case len(updateComponents) == 1 && updateComponents[0] == "base":
		actionPlan.Summary = "有可用系统更新"
		actionPlan.RestartNotice = "更新期间后台会重启，代理会停约 1 分钟，普通上网不断。"
	case len(updateComponents) == 1 && updateComponents[0] == "console_ui":
		actionPlan.Summary = "有可用系统更新（无需重启，更新后进入试用确认）"
	case aheadStable:
		actionPlan.Summary = "当前运行测试版，高于当前稳定版（不会自动降级）"
	case core.CheckState == "up_to_date" || uiComp.CheckState == "current":
		actionPlan.Summary = "系统已是当前渠道最新版本"
	case core.CheckState == "no_release" && (uiComp.CheckState == "" || uiComp.CheckState == "no_release"):
		actionPlan.Summary = "当前渠道还没有发布可用更新"
	default:
		actionPlan.Summary = "尚未检查更新"
	}

	// Build trusted rollback plan strictly from actual transaction + verified live backups.
	rollback := SystemRollbackPlan{}
	if embeddedConsole {
		if baseComp.BackupAvailable {
			rollback.Available = true
			rollback.Components = []string{"base"}
			rollback.RequiresRestart = true
			rollback.BaseTargetVersion = baseComp.BackupVersion
			rollback.Reason = "按上一版系统备份恢复（含基座与内置界面）"
			rollback.RestartNotice = "恢复期间后台会重启，代理会停约 1 分钟，普通上网不断。"
		}
		return SystemUpdatePlan{
			Channel:           channel,
			AvailableChannels: availChannels,
			ChannelFallback:   channelFallback,
			ChannelMessage:    channelMsg,
			Base:              baseComp,
			UI:                uiComp,
			UpdatePlan:        actionPlan,
			RollbackPlan:      rollback,
			Transaction:       tx,
		}
	}
	applied := normalizeComponentList(tx.Applied)
	var rbComps []string
	if legacyBatch(tx) || tx.Phase == "unavailable" {
		rollback.Reason = "请核对当前版本和备份，必要时使用救援页单独恢复"
	} else if tx.Phase == "ui_trial" || tx.Phase == "ui_pending" {
		rollback.Reason = "界面更新尚未确认，请先核对试用结果"
	} else if len(applied) > 0 {
		// Reverse order: always roll back console_ui before base to avoid newer UI on older base.
		if slices.Contains(applied, "console_ui") && uiComp.BackupAvailable {
			rbComps = append(rbComps, "console_ui")
		}
		if slices.Contains(applied, "base") && baseComp.BackupAvailable {
			rbComps = append(rbComps, "base")
		}
		if len(rbComps) != len(applied) ||
			(slices.Contains(applied, "base") && tx.BaseFrom != "" && strings.TrimPrefix(tx.BaseFrom, "v") != strings.TrimPrefix(baseComp.BackupVersion, "v")) ||
			(slices.Contains(applied, "console_ui") && tx.UIFrom != "" && strings.TrimPrefix(tx.UIFrom, "v") != strings.TrimPrefix(uiComp.BackupVersion, "v")) {
			rbComps = nil
			rollback.Reason = "上次更新的备份缺失或版本不匹配，已停止统一恢复"
		} else if len(rbComps) > 0 {
			rollback.Reason = "按上次系统更新记录恢复上一版"
		}
	}
	if len(rbComps) == 0 && tx.Phase == "idle" {
		switch {
		case baseComp.BackupAvailable && !uiComp.BackupAvailable:
			rbComps = []string{"base"}
			rollback.Reason = "当前仅基座保留了上一版备份"
		case uiComp.BackupAvailable && !baseComp.BackupAvailable:
			rbComps = []string{"console_ui"}
			rollback.Reason = "当前仅界面保留了上一版备份"
		case baseComp.BackupAvailable && uiComp.BackupAvailable:
			// Compare timestamps when no explicit tx exists; pick the most recently updated component
			// rather than blindly rolling back an unrelated older slot. Single-component restore stays
			// available in advanced/rescue views.
			rbComps = []string{"console_ui"}
			if core.Backup != nil && core.Backup.ModTime != "" && uiItem != nil && uiItem.InstalledAt != "" {
				bt, berr := time.Parse(time.RFC3339, core.Backup.ModTime)
				ut, uerr := time.Parse(time.RFC3339, uiItem.InstalledAt)
				if berr == nil && uerr == nil && bt.After(ut) {
					rbComps = []string{"base"}
				}
			}
			rollback.Reason = "按最近一次更新备份恢复（可在高级选项或救援页单独选择另一组件）"
		}
	}
	if len(rbComps) > 0 {
		rollback.Available = true
		rollback.Components = rbComps
		rollback.Staged = len(rbComps) > 1
		rollback.RequiresRestart = slices.Contains(rbComps, "base")
		if slices.Contains(rbComps, "base") {
			rollback.BaseTargetVersion = baseComp.BackupVersion
			rollback.RestartNotice = "恢复期间后台会重启，代理会停约 1 分钟，普通上网不断。"
		}
		if slices.Contains(rbComps, "console_ui") {
			rollback.UITargetVersion = uiComp.BackupVersion
		}
	}

	return SystemUpdatePlan{
		Channel:           channel,
		AvailableChannels: availChannels,
		ChannelFallback:   channelFallback,
		ChannelMessage:    channelMsg,
		Base:              baseComp,
		UI:                uiComp,
		UpdatePlan:        actionPlan,
		RollbackPlan:      rollback,
		Transaction:       tx,
	}
}

func (s *Server) handleSystemUpdatePlan(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, s.buildSystemUpdatePlan(r))
}

func (s *Server) handleSystemUpdateTx(w http.ResponseWriter, r *http.Request) {
	var req SystemUpdateTxRequest
	if !decodeJSON(w, r, &req, 8<<10) {
		return
	}
	now := time.Now().UTC().Format(time.RFC3339)
	s.systemTxGate.Lock()
	defer s.systemTxGate.Unlock()
	req.Action = strings.TrimSpace(req.Action)
	cur := s.readSystemUpdateTx()
	if cur.Phase == "unavailable" || (legacyBatch(cur) && req.Action != "clear") {
		writeError(w, http.StatusConflict, "invalid_tx", "更新记录异常或存在旧批次，请先核对当前版本和备份")
		return
	}
	if req.Action == "start" || req.Action == "clear" {
		if s.be.UpdateStatus().Pending {
			writeError(w, http.StatusConflict, "invalid_tx", "基座正在等待确认")
			return
		}
		s.consoleUI.Lock()
		active := false
		for _, trial := range s.consoleUI.trials {
			if trial.Expires > time.Now().Unix() {
				active = true
				break
			}
		}
		s.consoleUI.Unlock()
		if active {
			writeError(w, http.StatusConflict, "invalid_tx", "界面正在试用")
			return
		}
	}

	switch req.Action {
	case "start":
		if len(req.Plan) != 1 || cur.Phase == "base_pending" || cur.Phase == "ui_pending" || cur.Phase == "ui_trial" {
			writeError(w, http.StatusConflict, "invalid_tx", "每次只能更新一个组件，请先核对上次操作")
			return
		}
		plan := normalizeComponentList(req.Plan)
		if len(plan) == 0 {
			writeError(w, http.StatusBadRequest, "invalid_tx", "缺少有效的更新组件计划")
			return
		}
		ch := s.systemUpdateChannel()
		if strings.TrimSpace(req.Channel) != "" {
			if norm, ok := config.NormalizeUpdateChannel(req.Channel); ok {
				ch = norm
			}
		}
		phase := "base_pending"
		if plan[0] == "console_ui" {
			phase = "ui_pending"
		}
		id := strings.TrimSpace(req.ID)
		if id == "" {
			id = fmt.Sprintf("tx-%d", time.Now().UnixMilli())
		}
		cur = SystemUpdateTx{
			ID:        id,
			Channel:   ch,
			Plan:      plan,
			Applied:   nil,
			Phase:     phase,
			BaseFrom:  strings.TrimSpace(req.BaseFrom),
			BaseTo:    strings.TrimSpace(req.BaseTo),
			UIFrom:    strings.TrimSpace(req.UIFrom),
			UITo:      strings.TrimSpace(req.UITo),
			UpdatedAt: now,
		}
	case "advance":
		// Only server observations can confirm a component after health checks.
		allowed := slices.Contains(cur.Plan, "console_ui") &&
			((req.Phase == "ui_pending" && cur.Phase == "ui_pending") ||
				(req.Phase == "ui_trial" && cur.Phase == "ui_pending"))
		if !allowed {
			writeError(w, http.StatusConflict, "invalid_tx", "当前更新阶段不允许此操作")
			return
		}
		cur.Phase = req.Phase
		cur.Error = ""
		cur.UpdatedAt = now
	case "fail":
		phase := strings.TrimSpace(req.Phase)
		if phase != "base_failed" && phase != "ui_failed" {
			phase = "ui_failed"
		}
		cur.Phase = phase
		cur.Error = strings.TrimSpace(req.Error)
		cur.UpdatedAt = now
	case "rolled_back":
		cur.Phase = "rolled_back"
		cur.Applied = nil
		cur.Error = ""
		cur.UpdatedAt = now
	case "clear":
		cur = SystemUpdateTx{Phase: "idle", UpdatedAt: now}
	default:
		writeError(w, http.StatusBadRequest, "invalid_tx", "不支持的事务操作")
		return
	}
	if err := s.saveSystemUpdateTx(cur); err != nil {
		writeError(w, http.StatusInternalServerError, "tx_save_failed", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cur)
}

// handleSystemPackageInspect inspects an uploaded package by its verified magic
// bytes, archive/ELF structure, signature, and manifest metadata — never by
// filename extension. Supports ?scope=system (default, accepts base & console_ui)
// and ?scope=plugin (accepts proxy & normal plugins, rejects base & console_ui).
func (s *Server) handleSystemPackageInspect(w http.ResponseWriter, r *http.Request) {
	scope := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("scope")))
	if scope == "" {
		scope = "system"
	}
	if scope != "system" && scope != "plugin" {
		writeError(w, http.StatusBadRequest, "invalid_scope", "无效的校验范围")
		return
	}
	storageTarget := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("storage")))
	if storageTarget != "" && storageTarget != rpkghost.StorageInternal && storageTarget != rpkghost.StorageUSB {
		writeError(w, http.StatusBadRequest, "invalid_storage", "无效的存储位置（仅支持 internal 或 usb）")
		return
	}

	maxPkgCap := int64(rpkg.MaxPackage)
	if storageTarget == rpkghost.StorageUSB {
		maxPkgCap = rpkghost.USBMaxPackage
	}
	maxBodyCap := maxPkgCap + (512 << 10)
	r.Body = http.MaxBytesReader(w, r.Body, maxBodyCap)
	mr, err := r.MultipartReader()
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_upload", "请通过 multipart/form-data 上传安装包")
		return
	}

	tmp, err := os.CreateTemp("", "knet-inspect-*.bin")
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "temp_unavailable", "无法创建临时文件")
		return
	}
	tmpPath := tmp.Name()
	defer func() {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
	}()

	var (
		pkgSize   int64
		hasPkg    bool
		pubKey    ed25519.PublicKey
		signature string
	)
	for {
		part, perr := mr.NextPart()
		if errors.Is(perr, io.EOF) {
			break
		}
		if perr != nil {
			if isMaxBytesError(perr) {
				writeError(w, http.StatusRequestEntityTooLarge, "too_large", "安装包超过大小限制")
				return
			}
			writeError(w, http.StatusBadRequest, "invalid_upload", "安装包读取失败")
			return
		}
		switch part.FormName() {
		case "package", "file":
			if hasPkg {
				_ = part.Close()
				writeError(w, http.StatusBadRequest, "invalid_upload", "一次只能上传一个安装包")
				return
			}
			hasPkg = true
			n, cerr := io.Copy(tmp, io.LimitReader(part, maxPkgCap+1))
			_ = part.Close()
			if cerr != nil {
				if isMaxBytesError(cerr) {
					writeError(w, http.StatusRequestEntityTooLarge, "too_large", "安装包超过大小限制")
					return
				}
				writeError(w, http.StatusBadRequest, "invalid_upload", "安装包读取失败")
				return
			}
			if n <= 0 {
				writeError(w, http.StatusBadRequest, "invalid_package", "所选文件为空，请重新选择安装包")
				return
			}
			if n > maxPkgCap {
				writeError(w, http.StatusRequestEntityTooLarge, "too_large", "安装包超过大小限制")
				return
			}
			pkgSize = n
		case "public_key":
			raw, _ := io.ReadAll(io.LimitReader(part, maxRPKGPublicKeyBytes))
			_ = part.Close()
			if text := strings.TrimSpace(string(raw)); text != "" {
				k, kerr := rpkg.ParsePublicKey(text)
				if kerr != nil {
					writeError(w, http.StatusBadRequest, "invalid_public_key", kerr.Error())
					return
				}
				pubKey = k
			}
		case "signature":
			raw, _ := io.ReadAll(io.LimitReader(part, 4096))
			_ = part.Close()
			signature = strings.TrimSpace(string(raw))
		default:
			_, _ = io.Copy(io.Discard, io.LimitReader(part, maxRPKGOtherPartBytes+1))
			_ = part.Close()
		}
	}
	if !hasPkg || pkgSize <= 0 {
		writeError(w, http.StatusBadRequest, "missing_package", "缺少安装包文件")
		return
	}

	head := make([]byte, 512)
	hn, _ := tmp.ReadAt(head, 0)
	head = head[:hn]

	// 1. XZ stream magic -> System Base candidate.
	if isXZMagic(head) {
		if scope == "plugin" {
			writeError(w, http.StatusConflict, "wrong_target", "这是系统基座安装包，不能在插件页安装。请前往「设置 → 系统更新」页安装。")
			return
		}
		if pkgSize > MaxSelfUpdatePackageBytes {
			writeError(w, http.StatusBadRequest, "invalid_package", fmt.Sprintf("系统安装包超过 %d MiB 限制", MaxSelfUpdatePackageBytes>>20))
			return
		}
		if _, err := tmp.Seek(0, io.SeekStart); err != nil {
			writeError(w, http.StatusInternalServerError, "read_failed", "读取临时文件失败")
			return
		}
		data, err := io.ReadAll(io.LimitReader(tmp, MaxSelfUpdatePackageBytes+1))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_upload", "读取基座安装包失败")
			return
		}
		preview, err := s.be.PreviewUpdate(r.Context(), UpdatePreviewRequest{
			Action:    "upload",
			Data:      data,
			Signature: signature,
		})
		if err != nil {
			writeError(w, http.StatusConflict, "update_rejected", err.Error())
			return
		}
		blocked := slices.ContainsFunc(preview.Checks, func(c rpkg.Check) bool { return c.Status == "blocked" })
		curVer := preview.CurrentProductVersion
		if curVer == "" {
			curVer = baseShownVersion(s.be.UpdateStatus())
		}
		targetVer := preview.ProductVersion
		if targetVer == "" {
			targetVer = preview.Version
		}
		baseDisplayName := "系统基座"
		if web.HasEmbeddedConsole() {
			baseDisplayName = "KNet 系统安装包（含基座与内置界面）"
		}
		writeJSON(w, http.StatusOK, SystemPackageInspect{
			Kind:             "base",
			DetectedFormat:   "xz_elf",
			DisplayName:      baseDisplayName,
			PackageID:        "knet-base",
			AlreadyInstalled: true,
			CurrentVersion:   curVer,
			TargetVersion:    targetVer,
			RequiresRestart:  true,
			RestartNotice:    "更新期间后台会重启，代理会停约 1 分钟，普通上网不断。",
			Compatible:       !blocked,
			Blocked:          blocked,
			Checks:           preview.Checks,
			CorePreview:      &preview,
		})
		return
	}

	// 2. Gzip / tar magic -> RPKG/KPKG archive candidate.
	if isRPKGMagic(head) {
		rb, ok := s.be.(rpkgBackend)
		if !ok {
			writeError(w, http.StatusServiceUnavailable, "unavailable", "当前环境不支持安装包校验")
			return
		}
		if len(pubKey) == 0 {
			if chooser, ok := s.be.(rpkgKeyChooser); ok {
				pubKey = chooser.RPKGPackageKey(r.Context(), tmp, pkgSize, nil)
			}
		}
		rep, err := rb.RPKGInspect(r.Context(), tmp, pkgSize, pubKey)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_package", packageProblem(err))
			return
		}
		if preflighter, ok := s.be.(interface {
			RPKGPreflight(*rpkg.Report, int64, string) []rpkg.Check
		}); ok {
			rep.Checks = preflighter.RPKGPreflight(rep, pkgSize, storageTarget)
		}

		var installedItem *rpkghost.Item
		for _, item := range rb.RPKGList().Items {
			if item.ID == rep.Manifest.ID {
				cp := item
				installedItem = &cp
				break
			}
		}
		displayName := strings.TrimSpace(rep.Manifest.Name)
		if displayName == "" {
			displayName = rep.Manifest.ID
		}
		curVer := ""
		storageLoc := storageTarget
		if installedItem != nil {
			curVer = installedItem.Manifest.Version
			if storageLoc == "" {
				storageLoc = installedItem.StorageLocation
			}
		}

		// Classify strictly from verified manifest metadata.
		if isSystemConsoleManifest(rep.Manifest) {
			if scope == "plugin" {
				writeError(w, http.StatusConflict, "wrong_target", "这是系统界面安装包，不能在插件页安装。请前往「设置 → 系统更新」页安装。")
				return
			}
			if web.HasEmbeddedConsole() {
				rep.Checks = append(rep.Checks, rpkg.Check{
					ID:      "embedded_console",
					Status:  "blocked",
					Message: "当前系统已内置管理界面，请直接上传新版系统安装包（knet-arm64.xz）进行统一更新，无需单独安装界面包。",
				})
				writeJSON(w, http.StatusOK, SystemPackageInspect{
					Kind:             "console_ui",
					DetectedFormat:   "kpkg",
					DisplayName:      displayName,
					PackageID:        rep.Manifest.ID,
					AlreadyInstalled: true,
					CurrentVersion:   curVer,
					TargetVersion:    rep.Manifest.Version,
					StorageLocation:  storageLoc,
					RequiresRestart:  false,
					Compatible:       false,
					Blocked:          true,
					Checks:           rep.Checks,
					RpkgReport:       rep,
				})
				return
			}
			compatible := true
			if spec := rep.Manifest.Console; spec != nil {
				if spec.ContractMajor != model.ContractMajor || spec.MinMinor > model.ContractMinor {
					compatible = false
					rep.Checks = append(rep.Checks, rpkg.Check{
						ID:      "contract_gate",
						Status:  "blocked",
						Message: fmt.Sprintf("该界面包需要更新的基座（约定 %d.%d，当前 %d.%d），请先升级基座。", spec.ContractMajor, spec.MinMinor, model.ContractMajor, model.ContractMinor),
					})
				}
			}
			blocked := !compatible || slices.ContainsFunc(rep.Checks, func(c rpkg.Check) bool { return c.Status == "blocked" })
			writeJSON(w, http.StatusOK, SystemPackageInspect{
				Kind:             "console_ui",
				DetectedFormat:   "kpkg",
				DisplayName:      displayName,
				PackageID:        rep.Manifest.ID,
				AlreadyInstalled: installedItem != nil,
				CurrentVersion:   curVer,
				TargetVersion:    rep.Manifest.Version,
				StorageLocation:  storageLoc,
				RequiresRestart:  false,
				Compatible:       !blocked,
				Blocked:          blocked,
				Checks:           rep.Checks,
				RpkgReport:       rep,
			})
			return
		}

		if isProxyPluginManifest(rep.Manifest) {
			if scope == "system" {
				writeError(w, http.StatusConflict, "wrong_target", fmt.Sprintf("这是代理插件安装包（%s），代理插件在「插件管理」页独立管理与更新，请前往「插件管理」页安装。", displayName))
				return
			}
			blocked := slices.ContainsFunc(rep.Checks, func(c rpkg.Check) bool { return c.Status == "blocked" })
			writeJSON(w, http.StatusOK, SystemPackageInspect{
				Kind:             "proxy_plugin",
				DetectedFormat:   "kpkg",
				DisplayName:      displayName,
				PackageID:        rep.Manifest.ID,
				AlreadyInstalled: installedItem != nil,
				CurrentVersion:   curVer,
				TargetVersion:    rep.Manifest.Version,
				StorageLocation:  storageLoc,
				RequiresRestart:  false,
				Compatible:       !blocked,
				Blocked:          blocked,
				Checks:           rep.Checks,
				RpkgReport:       rep,
			})
			return
		}

		if scope == "system" {
			writeError(w, http.StatusConflict, "wrong_target", fmt.Sprintf("这是普通插件安装包（%s），不是系统基座或界面安装包。请前往「插件管理」页安装。", displayName))
			return
		}
		blocked := slices.ContainsFunc(rep.Checks, func(c rpkg.Check) bool { return c.Status == "blocked" })
		writeJSON(w, http.StatusOK, SystemPackageInspect{
			Kind:             "plugin",
			DetectedFormat:   "kpkg",
			DisplayName:      displayName,
			PackageID:        rep.Manifest.ID,
			AlreadyInstalled: installedItem != nil,
			CurrentVersion:   curVer,
			TargetVersion:    rep.Manifest.Version,
			StorageLocation:  storageLoc,
			RequiresRestart:  false,
			Compatible:       !blocked,
			Blocked:          blocked,
			Checks:           rep.Checks,
			RpkgReport:       rep,
		})
		return
	}

	if scope == "plugin" {
		writeError(w, http.StatusBadRequest, "invalid_package", "无法识别该安装包格式：已校验文件头与包结构，不是有效的 .kpkg/.rpkg 插件安装包。")
		return
	}
	writeError(w, http.StatusBadRequest, "invalid_package", "无法识别该安装包格式：已校验文件头与包结构，不是有效的系统基座或界面安装包。")
}
