package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestHomeAlertPreferences(t *testing.T) {
	c := Default()
	n := &c.Notifications
	if !n.Preferences["new_device"] || !n.Preferences["wan"] || !n.Preferences["mesh"] || n.Preferences["wan_ip"] || n.Preferences["high_temp"] || !n.QuietHours.Enabled || n.HourlyLimit != 6 {
		t.Fatal("bad defaults")
	}
	n.Preferences["new_device"] = false
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	if v, ok := n.Preferences["new_device"]; !ok || v {
		t.Fatal("lost preference")
	}
	for _, q := range []QuietHours{{true, "23:00", "24:00"}, {true, "8:00", "09:00"}, {true, "08:00", "08:00"}} {
		if q.Validate() == nil {
			t.Fatal("invalid hours accepted")
		}
	}
	n.HourlyLimit = 0
	if c.Validate() == nil {
		t.Fatal("invalid quota accepted")
	}
	q := QuietHours{true, "09:30", "10:00"}
	at := time.Date(2026, 12, 28, 1, 30, 0, 0, time.UTC)
	if !q.Active(at) || q.Active(at.Add(30*time.Minute)) {
		t.Fatal("same-day boundaries")
	}
	q.Enabled = false
	if q.Active(at) {
		t.Fatal("disabled hours active")
	}
}

// A settings file written before these fields existed must still load.
func TestLegacyNotificationsLoad(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.json")
	raw, _ := json.Marshal(DefaultWithDataDir(dir))
	var doc map[string]any
	_ = json.Unmarshal(raw, &doc)
	n := doc["notifications"].(map[string]any)
	delete(n, "quiet_hours")
	delete(n, "hourly_limit")
	n["preferences"] = map[string]any{"core_crash": false}
	raw, _ = json.Marshal(doc)
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	got := s.Get().Notifications
	if got.HourlyLimit != 6 || !got.QuietHours.Enabled || !got.Preferences["new_device"] || got.Preferences["core_crash"] {
		t.Fatalf("%+v", got)
	}
}
