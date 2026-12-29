package stewards

import (
	"context"
	"testing"
	"time"
)

func TestPeekMesh(t *testing.T) {
	now := time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	reads := 0
	next := MeshSnapshotResult{MeshDisabled: true}
	o := NewMeshDataObserver(func(context.Context) MeshSnapshotResult { reads++; return next }, func() time.Time { return now })
	check := func(step string, checked, known, on bool) {
		t.Helper()
		if c, k, v := o.PeekMesh(); c != checked || k != known || v != on {
			t.Fatalf("%s: checked=%v known=%v on=%v", step, c, k, v)
		}
	}
	check("before any read", false, false, false)
	if reads != 0 {
		t.Fatal("peeking started a read")
	}
	o.Snapshot()
	check("sendcmd missing", true, false, false)
	step := func(r MeshSnapshotResult) { next = r; now = now.Add(2 * time.Minute); o.Snapshot() }
	step(MeshSnapshotResult{ConfigRead: true})
	check("on without sub-routers", true, true, true)
	step(MeshSnapshotResult{})
	check("one failed read", true, true, true)
	step(MeshSnapshotResult{})
	step(MeshSnapshotResult{})
	check("reads keep failing", true, false, false)
	step(MeshSnapshotResult{ConfigRead: true, MeshDisabled: true})
	check("off", true, true, false)
}
