package routertz

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"zteplus/internal/util"
)

func TestParsePOSIXTZ(t *testing.T) {
	cases := []struct {
		raw     string
		wantOK  bool
		wantOff int
	}{
		{"CST-8", true, 8 * 3600},
		{"CST-8\n", true, 8 * 3600},
		{"CST-8:00\n", true, 8 * 3600},
		{"GMT-8", true, 8 * 3600},
		{"UTC-8", true, 8 * 3600},
		{":Asia/Shanghai", true, 8 * 3600},
		{"Asia/Shanghai", true, 8 * 3600},
		{"Asia/Urumqi", true, 6 * 3600},
		{"IST-5:30", true, 5*3600 + 30*60},
		{"EST5EDT,M3.2.0,M11.1.0", true, -5 * 3600},
		{"EST+5", true, -5 * 3600},
		{"<+08>-8", true, 8 * 3600},
		{"UTC", true, 0},
		{"UTC0", true, 0},
		{"", false, 0},
		{"BAD", false, 0},
		{"CST-20", false, 0},
		{"CST-8 garbage", false, 0},
		{"CST-8/bad", false, 0},
	}
	ref := time.Date(2026, 12, 29, 2, 0, 0, 0, time.UTC)
	for _, tc := range cases {
		loc, ok := parsePOSIXTZ(tc.raw)
		if ok != tc.wantOK {
			t.Fatalf("ParsePOSIXTZ(%q) ok=%v, want %v", tc.raw, ok, tc.wantOK)
		}
		if !ok {
			continue
		}
		_, off := ref.In(loc).Zone()
		if off != tc.wantOff {
			t.Fatalf("ParsePOSIXTZ(%q) offset=%d, want %d", tc.raw, off, tc.wantOff)
		}
	}
}

func TestTimezoneFileAndEnvPriority(t *testing.T) {
	dir := t.TempDir()
	tzFile := filepath.Join(dir, "TZ")
	if err := os.WriteFile(tzFile, []byte("CST-8\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	files := []string{filepath.Join(dir, "missing"), tzFile}
	t.Setenv("TZ", "")
	if loc, ok := resolve(files); !ok || loc != time.UTC {
		t.Fatal("empty TZ must override CST-8 file")
	}
	if err := os.Unsetenv("TZ"); err != nil {
		t.Fatal(err)
	}
	loc, ok := resolve(files)
	if !ok {
		t.Fatal("failed to read CST-8 file")
	}
	if _, off := time.Now().In(loc).Zone(); off != 8*3600 {
		t.Fatalf("CST-8 file offset = %d, want +28800", off)
	}
	t.Setenv("TZ", "UTC0")
	if loc, ok := resolve(files); !ok || loc != time.UTC {
		t.Fatal("explicit TZ=UTC0 must override /etc/TZ")
	}
}

func TestInitLocalDayFloor(t *testing.T) {
	orig := time.Local
	t.Cleanup(func() { time.Local = orig })
	time.Local = time.UTC
	t.Setenv("TZ", "CST-8")
	InitLocal()
	// 2026-12-29 02:14 UTC is 2026-12-29 10:14 CST; DayFloor must be 00:00 CST
	// (2026-12-28 16:00 UTC), NOT 08:00 CST (2026-12-29 00:00 UTC).
	utcNow := time.Date(2026, 12, 29, 2, 14, 0, 0, time.UTC)
	day := util.DayFloor(utcNow.Local())
	wantUTC := time.Date(2026, 12, 28, 16, 0, 0, 0, time.UTC)
	if !day.UTC().Equal(wantUTC) {
		t.Fatalf("DayFloor(10:14 CST) = %s (UTC %s), want UTC %s", day, day.UTC(), wantUTC)
	}
}

func TestInitLocalPriority(t *testing.T) {
	orig := time.Local
	t.Cleanup(func() { time.Local = orig })
	t.Setenv("TZ", "CST-8")
	for _, offset := range []int{3600, 0} {
		existing := time.FixedZone("existing", offset)
		time.Local = existing
		InitLocal()
		if time.Local != existing {
			t.Fatal("overrode existing zone")
		}
	}
	t.Setenv("TZ", "")
	time.Local = time.UTC
	InitLocal()
	if time.Local != time.UTC {
		t.Fatal("empty TZ must stay UTC")
	}
}
