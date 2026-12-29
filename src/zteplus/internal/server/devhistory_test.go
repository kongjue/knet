package server

import (
	"testing"
	"time"

	"zteplus/internal/model"
)

func TestMetricsDevHistory(t *testing.T) {
	var h devHistory
	t0 := time.Unix(1_800_000_000, 0)
	dev := []model.Device{{MAC: "a", Online: true, RxBpsEst: 100, TxBpsEst: 10}, {MAC: "b"}}
	h.sample(dev, t0)
	dev[0].RxBpsEst = 300
	h.sample(dev, t0.Add(5*time.Second)) // same slot: mean
	h.sample(dev, t0.Add(30*time.Second))
	down, up := h.fine["a"].view(t0.Add(30*time.Second), 5)
	if want := []int64{-1, 200, -1, -1, 300}; !equal(down, want) || up[1] != 10 {
		t.Fatal(down, up)
	}
	if h.fine["b"] != nil {
		t.Fatal("offline device sampled")
	}
	// After two hours of silence nothing old may show up again.
	h.sample(dev, t0.Add(2*time.Hour))
	down, _ = h.fine["a"].view(t0.Add(2*time.Hour), devFineKeep)
	for _, v := range down[:devFineKeep-1] {
		if v != -1 {
			t.Fatal("stale slot", v)
		}
	}
	if day, _ := h.day["a"].view(t0.Add(2*time.Hour), devCoarseKeep); day[devCoarseKeep-1] != 300 || day[devCoarseKeep-25] != 233 {
		t.Fatal(day[devCoarseKeep-26:])
	}
	h.forget(t0.Add(27 * time.Hour))
	if len(h.fine) != 0 {
		t.Fatal("kept")
	}
}

func equal(a, b []int64) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestMetricsHourSlots(t *testing.T) {
	now := time.Unix(1_800_000_000, 0).Truncate(time.Hour).Add(20 * time.Minute)
	in := []lineSlot{
		{At: now.Add(-30 * time.Hour), Samples: 5},
		{At: now.Add(-2 * time.Hour), Samples: 5, Offline: 1, PeakMs: 9},
		{At: now.Add(-2*time.Hour + 10*time.Minute), Samples: 5, PeakMs: 20},
		{At: now, Samples: 3},
	}
	out := hourSlots(in, now)
	if len(out) != 24 || out[0].Samples != 0 || out[23].Samples != 3 ||
		out[21].Samples != 10 || out[21].Offline != 1 || out[21].PeakMs != 20 || !out[23].At.Equal(now.Truncate(time.Hour)) {
		t.Fatalf("%+v", out)
	}
}
