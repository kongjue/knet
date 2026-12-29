package devpolicy

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var cst = time.FixedZone("UTC+8", 8*3600)

// at builds a local time on the week of Monday 2026-12-28.
func at(day, hh, mm int) time.Time { return time.Date(2026, 12, 28+day, hh, mm, 0, 0, cst) }

const (
	sun = 1 << iota
	mon
	tue
	wed
	thu
	fri
	sat
	weekdays = mon | tue | wed | thu | fri
	all      = 0x7f
)

func night(days int) *Schedule {
	return &Schedule{Enabled: true, Days: days, Start: "22:30", End: "07:00"}
}

func TestEvaluatePriority(t *testing.T) {
	gb := int64(1e9)
	cases := []struct {
		name  string
		in    Input
		block bool
		state string
		next  time.Time
	}{
		{"nothing", Input{Now: at(0, 12, 0)}, false, StateNormal, time.Time{}},
		{"rate only", Input{Now: at(0, 12, 0), RateLimited: true}, false, StateLimited, time.Time{}},
		{"before window", Input{Now: at(0, 22, 29), Policy: Policy{Schedule: night(mon)}}, false, StateNormal, at(0, 22, 30)},
		{"window start", Input{Now: at(0, 22, 30), Policy: Policy{Schedule: night(mon)}}, true, StateScheduled, at(1, 7, 0)},
		{"after midnight belongs to monday", Input{Now: at(1, 6, 59), Policy: Policy{Schedule: night(mon)}}, true, StateScheduled, at(1, 7, 0)},
		{"window end", Input{Now: at(1, 7, 0), Policy: Policy{Schedule: night(mon)}}, false, StateNormal, at(7, 22, 30)},
		{"tuesday night not selected", Input{Now: at(1, 23, 0), Policy: Policy{Schedule: night(mon)}}, false, StateNormal, at(7, 22, 30)},
		{"sunday night crosses into monday", Input{Now: at(0, 1, 0), Policy: Policy{Schedule: night(sun)}}, true, StateScheduled, at(0, 7, 0)},
		{"same-day window", Input{Now: at(2, 13, 0), Policy: Policy{Schedule: &Schedule{Enabled: true, Days: wed, Start: "12:00", End: "14:00"}}}, true, StateScheduled, at(2, 14, 0)},
		{"disabled schedule", Input{Now: at(0, 23, 0), Policy: Policy{Schedule: &Schedule{Days: all, Start: "22:30", End: "07:00"}}}, false, StateNormal, time.Time{}},
		{"clock not trusted", Input{Now: at(0, 23, 0), Policy: Policy{Schedule: night(all), QuotaGB: 1}, UsageBytes: 5 * gb, UsageKnown: true}, false, StateNormal, time.Time{}},
		{"quota used", Input{Now: at(0, 15, 0), Policy: Policy{QuotaGB: 2}, UsageBytes: 2 * gb, UsageKnown: true}, true, StateQuota, at(1, 0, 0)},
		{"quota below", Input{Now: at(0, 15, 0), Policy: Policy{QuotaGB: 2}, UsageBytes: 2*gb - 1, UsageKnown: true}, false, StateNormal, time.Time{}},
		{"quota unknown never blocks", Input{Now: at(0, 15, 0), Policy: Policy{QuotaGB: 2}, UsageBytes: 9 * gb}, false, StateNormal, time.Time{}},
		{"both hit, schedule ends later", Input{Now: at(0, 23, 0), Policy: Policy{Schedule: night(mon), QuotaGB: 1}, UsageBytes: gb, UsageKnown: true}, true, StateScheduled, at(1, 7, 0)},
		{"both hit, quota ends later", Input{Now: at(0, 21, 0), Policy: Policy{Schedule: &Schedule{Enabled: true, Days: mon, Start: "20:00", End: "22:00"}, QuotaGB: 1}, UsageBytes: gb, UsageKnown: true}, true, StateScheduled, at(1, 0, 0)},
		{"override lifts schedule", Input{Now: at(0, 23, 0), Policy: Policy{Schedule: night(mon)}, OverrideUntil: at(0, 23, 30)}, false, StateOverride, at(0, 23, 30)},
		{"override lifts quota", Input{Now: at(0, 15, 0), Policy: Policy{QuotaGB: 1}, UsageBytes: gb, UsageKnown: true, OverrideUntil: at(0, 15, 10)}, false, StateOverride, at(0, 15, 10)},
		{"override expired", Input{Now: at(0, 23, 30), Policy: Policy{Schedule: night(mon)}, OverrideUntil: at(0, 23, 30)}, true, StateScheduled, at(1, 7, 0)},
		{"override never lifts manual pause", Input{Now: at(0, 23, 0), ManualPaused: true, Policy: Policy{Schedule: night(mon)}, OverrideUntil: at(0, 23, 30)}, true, StatePaused, time.Time{}},
		{"override never lifts temp pause", Input{Now: at(0, 12, 0), TempPauseUntil: at(0, 13, 0), OverrideUntil: at(0, 12, 30), Policy: Policy{QuotaGB: 1}}, true, StatePaused, at(0, 13, 0)},
		{"temp pause expired falls through", Input{Now: at(0, 13, 0), TempPauseUntil: at(0, 13, 0), Policy: Policy{Schedule: &Schedule{Enabled: true, Days: mon, Start: "12:00", End: "14:00"}}}, true, StateScheduled, at(0, 14, 0)},
		{"manual pause wins over schedule", Input{Now: at(0, 23, 0), ManualPaused: true, Policy: Policy{Schedule: night(mon)}}, true, StatePaused, time.Time{}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			in := c.in
			in.Loc = cst
			in.ClockOK = c.name != "clock not trusted"
			v := Evaluate(in)
			if v.Block != c.block || v.State != c.state || !v.Next.Equal(c.next) {
				t.Fatalf("got block=%v state=%s next=%v (%s), want block=%v state=%s next=%v", v.Block, v.State, v.Next, v.Reason, c.block, c.state, c.next)
			}
			if v.ByPolicy != (v.Block && v.State != StatePaused) {
				t.Fatalf("ByPolicy=%v for state %s", v.ByPolicy, v.State)
			}
		})
	}
}

func TestEvaluateTimeZone(t *testing.T) {
	// 15:00 UTC is 23:00 in UTC+8: inside a 22:30-07:00 window there, not in UTC.
	now := time.Date(2026, 12, 28, 15, 0, 0, 0, time.UTC)
	p := Policy{Schedule: night(mon)}
	if v := Evaluate(Input{Now: now, Loc: cst, ClockOK: true, Policy: p}); !v.Block {
		t.Fatalf("UTC+8 should be inside the window: %+v", v)
	}
	if v := Evaluate(Input{Now: now, Loc: time.UTC, ClockOK: true, Policy: p}); v.Block {
		t.Fatalf("UTC should be outside the window: %+v", v)
	}
	if v := Evaluate(Input{Now: now, Loc: cst, ClockOK: true, Policy: Policy{QuotaGB: 1}, UsageBytes: 2e9, UsageKnown: true}); !v.Next.Equal(time.Date(2026, 12, 29, 0, 0, 0, 0, cst)) {
		t.Fatalf("quota must reset at local midnight, got %v", v.Next)
	}
}

func TestEveryDayWindowMerges(t *testing.T) {
	s := &Schedule{Enabled: true, Days: all, Start: "00:00", End: "23:59"}
	if on, end := s.activeAt(at(0, 12, 0), cst); !on || !end.Equal(at(0, 23, 59)) {
		t.Fatalf("got %v %v", on, end)
	}
	// 20:00-20:00 is rejected; 20:00-19:59 nearly a whole day merges across days.
	if (&Schedule{Enabled: true, Days: all, Start: "20:00", End: "20:00"}).Validate() == nil {
		t.Fatal("equal start and end must be rejected")
	}
}

func TestPolicyValidate(t *testing.T) {
	bad := []Policy{
		{QuotaGB: -1},
		{QuotaGB: 0.01},
		{QuotaGB: 5, QuotaAction: "throttle"},
		{Schedule: &Schedule{Enabled: true, Days: 0, Start: "22:00", End: "07:00"}},
		{Schedule: &Schedule{Enabled: true, Days: all, Start: "24:00", End: "07:00"}},
		{Schedule: &Schedule{Enabled: false, Days: all, Start: "7:00", End: "08:00"}},
	}
	for i, p := range bad {
		if p.Validate() == nil {
			t.Fatalf("case %d should fail", i)
		}
	}
	if err := (Policy{Schedule: night(all), QuotaGB: 8, QuotaAction: QuotaActionBlock}).Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestRandomMAC(t *testing.T) {
	for mac, want := range map[string]bool{"02:11:22:33:44:55": true, "da:a1:19:00:00:01": true, "00:11:22:33:44:55": false, "03:00:00:00:00:00": false, "bad": false} {
		if got := IsRandomMAC(mac); got != want {
			t.Fatalf("%s: got %v", mac, got)
		}
	}
}

func TestParsePosixTZ(t *testing.T) {
	for in, want := range map[string]int{"CST-8": 8 * 3600, "UTC0": 0, "EST5EDT": -5 * 3600, "IST-5:30": 5*3600 + 1800} {
		loc, _, ok := parsePosixTZ(in)
		if !ok {
			t.Fatalf("%s not parsed", in)
		}
		if _, off := time.Date(2026, 1, 1, 0, 0, 0, 0, loc).Zone(); off != want {
			t.Fatalf("%s: offset %d want %d", in, off, want)
		}
	}
	if _, _, ok := parsePosixTZ("garbage"); ok {
		t.Fatal("garbage parsed")
	}
}

func TestMeterIntegratesAndResetsAtMidnight(t *testing.T) {
	var m Meter
	mac := "AA:BB:CC:00:00:01"
	start := at(0, 0, 0)
	for i := 0; i <= 6; i++ { // one minute at 8 Mbit/s down
		m.Add(start.Add(time.Duration(i)*10*time.Second), cst, []Sample{{MAC: mac, Down: 8_000_000}})
	}
	u := m.Usage("aa:bb:cc:00:00:01", start.Add(time.Minute), cst)
	if !u.Known || u.Bytes != 60_000_000 {
		t.Fatalf("got %+v", u)
	}
	// Continuous sampling over midnight keeps coverage for the new day.
	m2 := Meter{}
	m2.Add(at(0, 23, 59), cst, nil)
	m2.Add(at(1, 0, 0), cst, []Sample{{MAC: mac, Down: 8e6}})
	m2.Add(at(1, 0, 0).Add(10*time.Second), cst, []Sample{{MAC: mac, Down: 8e6}})
	if u := m2.Usage("aa:bb:cc:00:00:01", at(1, 0, 0).Add(10*time.Second), cst); !u.Known || u.Bytes != 10_000_000 {
		t.Fatalf("after midnight got %+v", u)
	}
}

func TestMeterLateStartIsUnknown(t *testing.T) {
	var m Meter
	m.Add(at(0, 15, 0), cst, nil)
	m.Add(at(0, 15, 0).Add(10*time.Second), cst, []Sample{{MAC: "aa:bb:cc:00:00:01", Down: 8e6}})
	u := m.Usage("aa:bb:cc:00:00:01", at(0, 15, 0).Add(10*time.Second), cst)
	if u.Known || u.Bytes != 10_000_000 {
		t.Fatalf("panel started at 15:00 must not claim a full day: %+v", u)
	}
	// A stalled sampler also makes the day incomplete.
	var g Meter
	g.Add(at(0, 0, 0), cst, nil)
	g.Add(at(0, 0, 0).Add(10*time.Second), cst, nil)
	g.Add(at(0, 1, 0), cst, nil)
	if u := g.Usage("aa:bb:cc:00:00:01", at(0, 1, 0), cst); u.Known {
		t.Fatalf("gap must make usage unknown: %+v", u)
	}
}

func TestMeterRestoreAfterRestart(t *testing.T) {
	var m Meter
	mac := "aa:bb:cc:00:00:01"
	m.Add(at(0, 0, 0), cst, nil)
	for i := 1; i <= 6; i++ {
		m.Add(at(0, 0, 0).Add(time.Duration(i)*10*time.Second), cst, []Sample{{MAC: mac, Down: 8e6}})
	}
	snap, dirty := m.Snapshot(at(0, 0, 1), nil)
	if !dirty || snap.Bytes[mac] != 60_000_000 {
		t.Fatalf("snapshot %+v dirty=%v", snap, dirty)
	}
	b, _ := json.Marshal(snap)
	var back Persisted
	_ = json.Unmarshal(b, &back)

	// Panel restart a minute later: same day, coverage stays complete.
	var r Meter
	if !r.Restore(back, at(0, 0, 2), cst) {
		t.Fatal("restore refused")
	}
	r.Add(at(0, 0, 2), cst, []Sample{{MAC: mac, Down: 8e6}})
	if u := r.Usage(mac, at(0, 0, 2), cst); !u.Known || u.Lossy || u.Bytes < 60_000_000 {
		t.Fatalf("after quick restart %+v", u)
	}

	// Router reboot an hour later: totals kept, marked lossy, still enforced.
	var late Meter
	late.Restore(back, at(0, 1, 30), cst)
	late.Add(at(0, 1, 30), cst, nil)
	if u := late.Usage(mac, at(0, 1, 30), cst); !u.Known || !u.Lossy || u.Bytes != 60_000_000 {
		t.Fatalf("after reboot %+v", u)
	}

	// A save from yesterday is ignored: today's total is unknown, not zero-and-trusted.
	var next Meter
	if next.Restore(back, at(1, 9, 0), cst) {
		t.Fatal("yesterday's totals must not be restored")
	}
	next.Add(at(1, 9, 0), cst, nil)
	if u := next.Usage(mac, at(1, 9, 0), cst); u.Known {
		t.Fatalf("fresh day after reboot must be unknown: %+v", u)
	}
}

func TestFileKeepsUnknownFields(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "device-policy.json")
	future := `{"version":2,"zones":{"iot":true},"devices":{"aa:bb:cc:00:00:01":{"quota_gb":3,"slow_after":1,"updated_at":5},"bad":{"quota_gb":1}}}`
	if err := writeFile(path, future); err != nil {
		t.Fatal(err)
	}
	f, err := LoadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(f.Devices) != 1 {
		t.Fatalf("devices %+v", f.Devices)
	}
	p := f.Devices["aa:bb:cc:00:00:01"]
	p.Schedule = night(all)
	f.Devices["aa:bb:cc:00:00:01"] = p
	if err := SaveFile(path, f); err != nil {
		t.Fatal(err)
	}
	out, _ := readFile(path)
	for _, want := range []string{`"zones"`, `"slow_after": 1`, `"version": 2`, `"22:30"`} {
		if !strings.Contains(out, want) {
			t.Fatalf("missing %s in %s", want, out)
		}
	}
	if missing, err := LoadFile(filepath.Join(dir, "none.json")); err != nil || len(missing.Devices) != 0 {
		t.Fatalf("missing file: %v %+v", err, missing)
	}
}

func writeFile(path, s string) error { return os.WriteFile(path, []byte(s), 0o600) }
func readFile(path string) (string, error) {
	b, err := os.ReadFile(path)
	return string(b), err
}
