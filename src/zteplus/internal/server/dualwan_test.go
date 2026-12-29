package server

import (
	"os"
	"path/filepath"
	"testing"

	"zteplus/internal/dualwan"
)

func TestInheritDualWANConfig(t *testing.T) {
	dir := t.TempDir()
	plugin := filepath.Join(dir, "plugin", "config.json")
	own := filepath.Join(dir, "own")
	if err := inheritDualWANConfig(own, plugin); err != nil {
		t.Fatalf("no plugin: %v", err)
	}
	if _, err := os.Stat(filepath.Join(own, "config.json")); !os.IsNotExist(err) {
		t.Fatal("config created without a plugin")
	}
	if err := os.MkdirAll(filepath.Dir(plugin), 0o700); err != nil {
		t.Fatal(err)
	}
	write := func(mac string) {
		if err := os.WriteFile(plugin, []byte(`{"follow_stock_bind":true,"wan2_devices":["`+mac+`"]}`), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	check := func() {
		cfg, err := dualwan.LoadConfig(own, "")
		if err != nil || len(cfg.Wan2Devices) != 1 || cfg.Wan2Devices[0] != "02:00:00:00:00:01" {
			t.Fatalf("config = %+v, err = %v", cfg, err)
		}
	}
	write("02:00:00:00:00:01")
	if err := inheritDualWANConfig(own, plugin); err != nil {
		t.Fatal(err)
	}
	check()
	write("02:00:00:00:00:02")
	if err := inheritDualWANConfig(own, plugin); err != nil {
		t.Fatal(err)
	}
	check()
}
