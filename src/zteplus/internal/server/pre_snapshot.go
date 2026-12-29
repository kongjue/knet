package server

import (
	"cmp"
	"context"
	"net/http"
	"strings"
	"unicode"

	"zteplus/internal/model"
	"zteplus/internal/rpkg"
)

// Reasons of the snapshots taken before a change that may break the router's
// setup. Each kind has its own small quota, see stageSnapshotLocked.
const (
	SnapshotBeforeUpdate  = "before_update"
	SnapshotBeforePlugin  = "before_plugin"
	SnapshotBeforeConsole = "before_console"
)

// PreSnapshot describes the snapshot taken before a change.
func PreSnapshot(reason, detail string) SnapshotCreateRequest {
	note := map[string]string{
		SnapshotBeforeUpdate:  "升级基座前自动备份（当前 " + cmp.Or(model.ProductVersion, model.Version) + "）",
		SnapshotBeforePlugin:  "安装或升级插件前自动备份",
		SnapshotBeforeConsole: "切换默认界面前自动备份",
	}[reason]
	detail = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, detail)
	if detail = strings.TrimSpace(detail); detail != "" {
		if r := []rune(detail); len(r) > 100 {
			detail = string(r[:100])
		}
		note += "：" + detail
	}
	return SnapshotCreateRequest{
		Name: "auto-" + strings.ReplaceAll(reason, "_", "-"), Note: note, Source: "auto", Reason: reason,
	}
}

func takeSnapshot(ctx context.Context, backend any, reason, detail string) error {
	be, ok := backend.(snapshotBackend)
	if !ok {
		return nil
	}
	_, err := be.CreateSnapshot(ctx, PreSnapshot(reason, detail))
	return err
}

// snapshotBefore backs up the configuration before a change. When that fails
// it answers the request and returns false: the user may then repeat it with
// ?snapshot=skip. The X-Pre-Snapshot header tells which of the two happened.
func (s *Server) snapshotBefore(w http.ResponseWriter, r *http.Request, reason, detail string) bool {
	switch r.URL.Query().Get("snapshot") {
	case "":
	case "skip":
		w.Header().Set("X-Pre-Snapshot", "skipped")
		return true
	default:
		writeError(w, http.StatusBadRequest, "invalid_snapshot", "snapshot 参数只支持 skip")
		return false
	}
	be, ok := s.be.(snapshotBackend)
	if !ok {
		return true
	}
	snap, err := be.CreateSnapshot(r.Context(), PreSnapshot(reason, detail))
	if err != nil {
		writeError(w, http.StatusConflict, "pre_snapshot_failed", "自动备份失败，还没有做任何改动："+err.Error()+"。可以处理后重试，或选择不备份继续")
		return false
	}
	w.Header().Set("X-Pre-Snapshot", snap.ID)
	return true
}

type preflightBackend interface {
	RPKGPreflight(rep *rpkg.Report, size int64, storage string) []rpkg.Check
}

func addPreflight(backend any, rep *rpkg.Report, size int64, storage string) {
	if be, ok := backend.(preflightBackend); ok && rep != nil {
		rep.Checks = be.RPKGPreflight(rep, size, storage)
	}
}

func (s *Server) addPreflight(rep *rpkg.Report, size int64, storage string) {
	addPreflight(s.be, rep, size, storage)
}
