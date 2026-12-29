package app

import (
	"slices"
	"testing"
	"time"

	"zteplus/internal/model"
)

func setFeedError(a *App, kind, msg string) {
	f := a.feedByKind(kind)
	f.statusMu.Lock()
	f.status.Error = msg
	f.statusMu.Unlock()
}

func activeKind(a *App, kind string) []model.ActiveAlert {
	var out []model.ActiveAlert
	for _, al := range a.Status().ActiveAlerts {
		if al.Kind == kind {
			out = append(out, al)
		}
	}
	return out
}

// A fault and its recovery are matched by code and object, not by time.
func TestActiveAlertsFeedFaultRecoverAndRefail(t *testing.T) {
	a := newTestApp(t)
	if st := a.Status(); st.ActiveAlerts != nil {
		t.Fatalf("active alerts before the first health pass: %+v", st.ActiveAlerts)
	}
	for _, k := range []string{"adblock", "adblock2", "adblock3"} {
		setFeedError(a, k, "download failed")
	}
	a.inspectHealth()
	feeds := activeKind(a, "feed_error")
	if len(feeds) != 3 {
		t.Fatalf("want 3 feed faults, got %+v", a.Status().ActiveAlerts)
	}
	objects := []string{feeds[0].Object, feeds[1].Object, feeds[2].Object}
	if !slices.Equal(objects, []string{"adblock2", "adblock3", "adblock"}) || feeds[2].Code != "adblock_feed_error" || feeds[0].Level != "warn" {
		t.Fatalf("feed faults: %+v", feeds)
	}

	// Partial recovery: one object recovers, the other two stay.
	setFeedError(a, "adblock2", "")
	a.inspectHealth()
	feeds = activeKind(a, "feed_error")
	if len(feeds) != 2 || feeds[0].Object != "adblock3" || feeds[1].Object != "adblock" {
		t.Fatalf("after partial recovery: %+v", feeds)
	}

	setFeedError(a, "adblock", "")
	setFeedError(a, "adblock3", "")
	a.inspectHealth()
	if feeds = activeKind(a, "feed_error"); len(feeds) != 0 {
		t.Fatalf("after full recovery: %+v", feeds)
	}
	if st := a.Status(); st.ActiveAlerts == nil {
		t.Fatal("all well must be an empty list, not null")
	}

	// A new fault after recovery is active again.
	setFeedError(a, "adblock2", "timeout")
	a.inspectHealth()
	if feeds = activeKind(a, "feed_error"); len(feeds) != 1 || feeds[0].Object != "adblock2" {
		t.Fatalf("after re-failure: %+v", feeds)
	}

	// Every fault and recovery went to the timeline log, in order.
	records, last := a.AlertsAfter(0)
	var seen []string
	for _, r := range records {
		if r.Alert.Kind != "feed_error" {
			continue
		}
		tag := r.Alert.Object + ":fault"
		if r.Alert.Recovers != "" {
			tag = r.Alert.Object + ":clear"
			if r.Alert.Recovers != r.Alert.Object+"_feed_error" {
				t.Fatalf("recovery points at %q", r.Alert.Recovers)
			}
		}
		seen = append(seen, tag)
	}
	want := []string{"adblock:fault", "adblock2:fault", "adblock3:fault", "adblock2:clear", "adblock:clear", "adblock3:clear", "adblock2:fault"}
	if !slices.Equal(seen, want) {
		t.Fatalf("log = %v, want %v", seen, want)
	}
	if more, _ := a.AlertsAfter(last); len(more) != 0 {
		t.Fatalf("nothing new expected, got %+v", more)
	}
}

// A full alert list must not hide a fault that is still there.
func TestActiveAlertsSurviveFullAlertList(t *testing.T) {
	a := newTestApp(t)
	setFeedError(a, "adblock", "x")
	a.inspectHealth()
	for range 200 {
		a.raiseAlert(model.Alert{Code: "ai_mutation", Level: "info", Message: "[AI] x"})
	}
	for _, al := range a.Status().Alerts {
		if al.Code == "adblock_feed_error" {
			t.Fatal("test premise: the fault should have been pushed out of the tail")
		}
	}
	if feeds := activeKind(a, "feed_error"); len(feeds) != 1 {
		t.Fatalf("fault lost from the active list: %+v", a.Status().ActiveAlerts)
	}
}

// After a restart the list is rebuilt from live state: an error that was
// cleared while the host was down does not come back, one that remains does.
func TestActiveAlertsAfterRestart(t *testing.T) {
	a := newTestApp(t)
	setFeedError(a, "adblock", "x")
	setFeedError(a, "adblock2", "x")
	a.inspectHealth()
	// The host restarts: health state is process memory.
	h := &a.health
	h.mu.Lock()
	h.active, h.info, h.events, h.log, h.seq, h.checked = nil, nil, nil, nil, 0, 0
	h.mu.Unlock()
	setFeedError(a, "adblock", "")
	if st := a.Status(); st.ActiveAlerts != nil {
		t.Fatalf("unknown until checked: %+v", st.ActiveAlerts)
	}
	a.inspectHealth()
	feeds := activeKind(a, "feed_error")
	if len(feeds) != 1 || feeds[0].Object != "adblock2" {
		t.Fatalf("after restart: %+v", feeds)
	}
}

// How long a fault lasts comes from the monotonic clock. A wall clock that
// was wrong when the fault began, and the order of stamps in the alert
// list, do not matter.
func TestActiveAlertsIgnoreWallClock(t *testing.T) {
	a := newTestApp(t)
	setFeedError(a, "adblock", "x")
	a.inspectHealth()
	a.health.mu.Lock()
	c := a.health.info["adblock_feed_error"]
	c.since = time.Now().Add(-10 * time.Minute) // keeps the monotonic reading
	a.health.info["adblock_feed_error"] = c
	a.health.mu.Unlock()
	// A recovery of another object stamped earlier, and a fault stamped later
	// than now, the way they look around a clock step.
	a.raiseAlert(model.Alert{Code: "adblock2_feed_error_recovered", Kind: "feed_error", Object: "adblock2", Recovers: "adblock2_feed_error", Level: "info", Time: time.Unix(0, 0)})
	feeds := activeKind(a, "feed_error")
	if len(feeds) != 1 || feeds[0].ForS < 590 || feeds[0].ForS > 620 {
		t.Fatalf("duration: %+v", feeds)
	}
	if d := time.Since(feeds[0].Since); d < 9*time.Minute || d > 11*time.Minute {
		t.Fatalf("since %v is not derived from the current clock", feeds[0].Since)
	}
	// A stray recovery does not clear a fault it is not about.
	if feeds[0].Object != "adblock" {
		t.Fatalf("%+v", feeds)
	}
}

// One-off warnings have no recovery. They stay for a while after their
// last occurrence, are logged once per burst, and info events never count.
func TestActiveAlertsOneOffEvents(t *testing.T) {
	a := newTestApp(t)
	a.inspectHealth()
	_, base := a.AlertsAfter(0)
	a.raiseAlert(model.Alert{Code: "dataplane_reconcile", Level: "warn", Message: "reconcile failed"})
	a.raiseAlert(model.Alert{Code: "dataplane_reconcile", Level: "warn", Message: "reconcile failed again"})
	a.raiseAlert(model.Alert{Code: "ai_mutation", Level: "info", Message: "[AI] x"})
	ev := activeKind(a, "dataplane_reconcile")
	if len(ev) != 1 || !ev[0].Event || ev[0].Message != "reconcile failed again" {
		t.Fatalf("one-off: %+v", a.Status().ActiveAlerts)
	}
	if len(activeKind(a, "ai_mutation")) != 0 {
		t.Fatal("info events are not faults")
	}
	if recs, _ := a.AlertsAfter(base); len(recs) != 1 {
		t.Fatalf("a burst is logged once, got %+v", recs)
	}
	a.health.mu.Lock()
	e := a.health.events["dataplane_reconcile"]
	e.last = time.Now().Add(-eventHold - time.Minute)
	a.health.events["dataplane_reconcile"] = e
	a.health.mu.Unlock()
	if len(activeKind(a, "dataplane_reconcile")) != 0 {
		t.Fatalf("expired one-off still active: %+v", a.Status().ActiveAlerts)
	}
}

// Condition codes keep their old meaning on the alert list.
func TestConditionAlertCodesUnchanged(t *testing.T) {
	a := newTestApp(t)
	setFeedError(a, "adblock", "x")
	a.inspectHealth()
	setFeedError(a, "adblock", "")
	a.inspectHealth()
	var codes []string
	for _, al := range a.Status().Alerts {
		if al.Kind == "feed_error" {
			codes = append(codes, al.Code+"|"+al.Message)
		}
	}
	want := []string{"adblock_feed_error|过滤列表更新失败", "adblock_feed_error_recovered|已恢复 · 过滤列表更新失败"}
	if !slices.Equal(codes, want) {
		t.Fatalf("codes = %v", codes)
	}
}
