package app

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
	"zteplus/internal/model"
	"zteplus/internal/server"
)

func TestInterruptedBatchJournalReopen(t *testing.T) {
	dir := t.TempDir()
	a := &App{binDir: dir}
	tx := server.SystemUpdateTx{ID: "interrupted", Phase: "ui_failed", Plan: []string{"base", "console_ui"}, Error: "incompatible"}
	if err := a.SaveSystemUpdateTx(tx); err != nil {
		t.Fatal(err)
	}
	b := &App{binDir: dir}
	if got, err := b.ReadSystemUpdateTx(); err != nil || got.ID != tx.ID || got.Phase != tx.Phase || got.Error != tx.Error || len(got.Plan) != 2 {
		t.Fatalf("reopen: %+v %v", got, err)
	}
	for _, raw := range []string{"", "{", "{}", `{"phase":"unknown"}`} {
		if err := os.WriteFile(b.systemUpdateTxPath(), []byte(raw), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := b.ReadSystemUpdateTx(); err == nil {
			t.Fatal("corrupt journal treated as idle")
		}
	}
}

func TestSingleBaseConfirmationJournal(t *testing.T) {
	for _, mode := range []string{"manual", "auto"} {
		t.Run(mode, func(t *testing.T) {
			old, _ := testSizedBinaryPackage("-journal-old", 256<<10)
			pkg, elf := testSizedBinaryPackage("-journal-new", 260<<10)
			exe := filepath.Join(t.TempDir(), "running")
			if err := os.WriteFile(exe, elf, 0755); err != nil {
				t.Fatal(err)
			}
			a := newFeatureApp(t, nil, func(o *Options) {
				o.UpdateSelfExecutable = func() (string, error) { return exe, nil }
				o.UpdateHealthCheck = func(context.Context) error { return nil }
			})
			seedUpdatePackage(t, a, old)
			if err := a.SaveSystemUpdateTx(server.SystemUpdateTx{ID: "base", Plan: []string{"base"}, Phase: "base_pending"}); err != nil {
				t.Fatal(err)
			}
			preview, err := a.PreviewUpdate(t.Context(), server.UpdatePreviewRequest{Data: pkg, Version: model.Version})
			if err != nil {
				t.Fatal(err)
			}
			if _, err = a.ApplyUpdate(t.Context(), preview.Confirm); err != nil {
				t.Fatal(err)
			}
			if !regularFileExists(a.updateBackupPath()) {
				t.Fatal("missing pending backup")
			}
			if mode == "manual" {
				if _, err = a.ConfirmUpdate(t.Context()); err != nil {
					t.Fatal(err)
				}
			} else {
				a.autoConfirmUpdate(t.Context(), time.Millisecond)
			}
			tx, err := a.ReadSystemUpdateTx()
			if err != nil || tx.ID != "base" || len(tx.Plan) != 1 || a.UpdatePending() || regularFileExists(a.updateBackupPath()) || regularFileExists(a.updateBackupSHAFile()) {
				t.Fatalf("journal or cleanup mismatch: %+v %v", tx, err)
			}
		})
	}
}
