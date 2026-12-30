package nethistory

import "testing"

func TestRegression17InterruptedMove(t *testing.T) {
	var tr Tracker
	a, b := wifi(apA, "A"), wifi(apB, "B")
	b.IP = "192.0.2.11"
	tr.Observe(devices(a), at(0))
	tr.Observe(devices(b), at(10))
	tr.Observe(devices(), at(20))
	tr.Observe(devices(b), at(30))
	if events := tr.Take(at(30), true); len(events) != 0 {
		t.Fatalf("premature events: %v", events)
	}
	tr.Observe(devices(b), at(50))
	if events := tr.Take(at(50), true); len(events) != 2 {
		t.Fatalf("stable change: %v", events)
	}
}
