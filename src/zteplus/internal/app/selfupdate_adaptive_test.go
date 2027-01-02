package app

import (
	"os"
	"path/filepath"
	"testing"
)

func TestUpdatePackagePathAdaptiveKNetAndLegacy(t *testing.T) {
	t.Run("fresh knet layout defaults to knet.xz", func(t *testing.T) {
		binDir := filepath.Join(t.TempDir(), "knet", "bin")
		if err := os.MkdirAll(binDir, 0o755); err != nil {
			t.Fatal(err)
		}
		a := &App{binDir: binDir}
		if got := filepath.Base(a.updatePackagePath()); got != "knet.xz" {
			t.Fatalf("updatePackagePath base = %q, want knet.xz", got)
		}
		if got := filepath.Base(a.updateBackupPath()); got != "knet.xz.prev" {
			t.Fatalf("updateBackupPath base = %q, want knet.xz.prev", got)
		}
		if got := filepath.Base(a.directELFPath()); got != "knet" {
			t.Fatalf("directELFPath base = %q, want knet", got)
		}
	})

	t.Run("legacy zteplus directory preserves zteplus.xz for seamless OTA", func(t *testing.T) {
		binDir := filepath.Join(t.TempDir(), "zteplus", "bin")
		if err := os.MkdirAll(binDir, 0o755); err != nil {
			t.Fatal(err)
		}
		a := &App{binDir: binDir}
		if got := filepath.Base(a.updatePackagePath()); got != "zteplus.xz" {
			t.Fatalf("updatePackagePath base = %q, want zteplus.xz", got)
		}
		if got := filepath.Base(a.updateBackupPath()); got != "zteplus.xz.prev" {
			t.Fatalf("updateBackupPath base = %q, want zteplus.xz.prev", got)
		}
		if got := filepath.Base(a.directELFPath()); got != "zteplus" {
			t.Fatalf("directELFPath base = %q, want zteplus", got)
		}
	})

	t.Run("existing zteplus.xz file triggers legacy naming regardless of parent dir", func(t *testing.T) {
		binDir := filepath.Join(t.TempDir(), "custom", "bin")
		if err := os.MkdirAll(binDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(binDir, "zteplus.xz"), []byte("pkg"), 0o644); err != nil {
			t.Fatal(err)
		}
		a := &App{binDir: binDir}
		if got := filepath.Base(a.updatePackagePath()); got != "zteplus.xz" {
			t.Fatalf("updatePackagePath base = %q, want zteplus.xz", got)
		}
	})
}
