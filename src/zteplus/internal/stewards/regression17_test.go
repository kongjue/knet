package stewards

import (
	"fmt"
	"testing"
	"time"
)

func TestRegression17Midnight(t *testing.T) {
	for _, dual := range []bool{false, true} {
		now := time.Date(2026, 12, 29, 23, 59, 57, 0, time.FixedZone("UTC+8", 8*3600))
		proc := &fakeDualProc{files: map[string]string{}}
		mon := NewMonitor(proc, "", func() time.Time { return now }, nil)
		mon.SetIfaceIPChecker(func(string) bool { return true })
		for _, v := range []int{100, 500} {
			line := func(name string) string { return fmt.Sprintf("%s: %d 0 0 0 0 0 0 0 %d 0 0 0 0 0 0 0\n", name, v, v) }
			proc.files["/proc/net/dev"] = line("ppp0")
			if dual {
				proc.files["/proc/net/dev"] += line("nbif1")
			}
			mon.Tick()
			now = now.Add(4 * time.Second)
		}
		w, h := mon.WAN(), mon.History()
		n := uint64(1)
		if dual {
			n = 2
		}
		if w.DailyRxBytes != 100*n || w.DailyTxBytes != 100*n || len(h) != 2 || h[0].RxBytes != 300*n || h[1].RxBytes != 100*n || w.RxBps != int64(n)*800 {
			t.Errorf("dual=%v daily=%d rate=%d history=%+v", dual, w.DailyRxBytes, w.RxBps, h)
		}
		if dual {
			if len(w.Interfaces) != 2 {
				t.Fatal("missing links")
			}
			for _, l := range w.Interfaces {
				if l.DailyRxBytes != 100 || l.DailyTxBytes != 100 {
					t.Errorf("link daily=%d", l.DailyRxBytes)
				}
			}
		}
	}
}

func TestMidnightShareClockStep(t *testing.T) {
	for _, tc := range []struct {
		n     uint64
		since time.Duration
		want  uint64
	}{
		{400, time.Hour, 400}, {400, time.Second, 100}, {400, 0, 0},
		{401, time.Second, 100}, {^uint64(0), 4 * time.Second, ^uint64(0)},
		{^uint64(0), time.Second, ^uint64(0) / 4},
	} {
		if got := midnightShare(tc.n, tc.since, 4*time.Second); got != tc.want {
			t.Errorf("sample=%d since=%s got=%d want=%d", tc.n, tc.since, got, tc.want)
		}
	}
}
