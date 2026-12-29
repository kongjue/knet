package localui

import (
	"net/http"

	"zteplus-companion/core/workflow"
)

// KNet branding shown to users. Internal identifiers (module, data
// directories, API paths, companion_* tools) keep their ZTEPlus names.
const (
	productName     = "KNet 工具箱"
	productNameEN   = "KNet Tool"
	consoleName     = "KNet Console"
	projectURL      = "https://github.com/kongjue/knet"
	upstreamNotice  = "基于 ZTEPlus 2.3.7（作者 MiohalationM，GPL-3.0）修改"
	onlineOffCode   = "online_source_disabled"
	onlineOffStatus = "online_disabled"
)

// onlineSourceConfigured reports whether online install, update checks and
// tool self-update may run. Off until our own release source is set at build
// time.
func onlineSourceConfigured() bool { return workflow.OnlineSourceConfigured() }

// writeOnlineDisabled refuses an online operation before any work starts.
func writeOnlineDisabled(w http.ResponseWriter) {
	writeJSON(w, http.StatusForbidden, map[string]any{
		"ok":         false,
		"code":       onlineOffCode,
		"error_code": onlineOffCode,
		"status":     onlineOffStatus,
		"error":      workflow.ErrOnlineSourceDisabled.Error(),
	})
}
