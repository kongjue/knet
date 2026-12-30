package app

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"zteplus/internal/server"
	"zteplus/internal/util"
)

func (a *App) systemUpdateTxPath() string {
	return filepath.Join(a.binDir, "system-update-tx.json")
}

// ReadSystemUpdateTx loads the persisted unified system update transaction
// journal from disk. Missing files return a zero idle transaction.
func (a *App) ReadSystemUpdateTx() (server.SystemUpdateTx, error) {
	a.systemTxMu.Lock()
	defer a.systemTxMu.Unlock()
	raw, err := os.ReadFile(a.systemUpdateTxPath())
	if errors.Is(err, os.ErrNotExist) {
		return server.SystemUpdateTx{Phase: "idle"}, nil
	}
	if err != nil {
		return server.SystemUpdateTx{Phase: "idle"}, err
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return server.SystemUpdateTx{}, errors.New("empty update journal")
	}
	var tx server.SystemUpdateTx
	if err := json.Unmarshal(raw, &tx); err != nil {
		return server.SystemUpdateTx{Phase: "idle"}, err
	}
	switch tx.Phase {
	case "idle", "base_pending", "base_done_ui_pending", "ui_pending", "ui_trial", "completed", "base_failed", "ui_failed", "rolled_back":
	default:
		return server.SystemUpdateTx{}, errors.New("invalid update phase")
	}
	return tx, nil
}

// SaveSystemUpdateTx atomically persists the unified system update transaction
// journal to disk so browser reloads, power loss, or base restarts preserve
// honest state without faking completion.
func (a *App) SaveSystemUpdateTx(tx server.SystemUpdateTx) error {
	a.systemTxMu.Lock()
	defer a.systemTxMu.Unlock()
	data, err := util.EncodeJSON(tx)
	if err != nil {
		return err
	}
	return util.AtomicWriteFile(a.systemUpdateTxPath(), data, 0o600)
}
