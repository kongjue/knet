package app

import (
	"context"
	"sync/atomic"
	"testing"

	"zteplus/internal/config"
	"zteplus/internal/model"
	"zteplus/internal/rpkg"
	"zteplus/internal/server"
)

func checkStatus(t *testing.T, list []rpkg.Check, id string) string {
	t.Helper()
	for _, c := range list {
		if c.ID == id {
			if c.Message == "" {
				t.Errorf("check %s has no message", id)
			}
			return c.Status
		}
	}
	return ""
}

func TestUpdatePreviewChecks(t *testing.T) {
	asHomelabBuild(t, "")
	free := &atomic.Int64{}
	free.Store(1 << 30)
	a := newFeatureApp(t, free, nil)
	old, _ := testSizedBinaryPackage("-old", 3<<20)
	seedUpdatePackage(t, a, old)
	next, _ := testSizedBinaryPackage("-new", 3<<20)
	marked, _ := testSizedBinaryPackage(model.PackageMarker+"KNET-BUILD:0.8.1+202701010000@2.3.8;", 3<<20)
	older, _ := testSizedBinaryPackage(model.PackageMarker+"KNET-BUILD:0.8.0+202612280000@2.3.8;", 3<<20)
	legacy, _ := testSizedBinaryPackage(model.PackageMarker, 3<<20)

	preview := func(pkg []byte, version, board string) map[string]string {
		t.Helper()
		a.hwMu.Lock()
		a.hw.BoardType = board
		a.hwMu.Unlock()
		p, err := a.PreviewUpdate(t.Context(), server.UpdatePreviewRequest{Data: pkg, Version: version})
		if err != nil {
			t.Fatal(err)
		}
		out := map[string]string{}
		for _, id := range []string{"arch", "model", "space", "contract", "version"} {
			out[id] = checkStatus(t, p.Checks, id)
		}
		return out
	}
	expect := func(got map[string]string, arch, board, space, contract, version string) {
		t.Helper()
		want := map[string]string{"arch": arch, "model": board, "space": space, "contract": contract, "version": version}
		for id := range want {
			if got[id] != want[id] {
				t.Errorf("%s = %q, want %q", id, got[id], want[id])
			}
		}
	}
	expect(preview(marked, "2.3.8-homelab", "SR1010"), "ok", "ok", "ok", "ok", "ok")
	expect(preview(older, "9.9.9", "SR7100"), "ok", "warn", "ok", "ok", "warn")
	// Going back to a build without a product version, with or without a name.
	expect(preview(legacy, "2.3.7-homelab", "SR1010"), "ok", "ok", "ok", "ok", "warn")
	expect(preview(legacy, "", "SR1010"), "ok", "ok", "ok", "ok", "warn")
	// An official or early package says nothing about itself.
	expect(preview(next, "2.3.8", "SR1010"), "ok", "unknown", "ok", "warn", "ok")
	free.Store(config.DefaultFlashFloorBytes + updatePeakFlashBytes(int64(len(marked)), true) - 1)
	expect(preview(marked, "2.3.8-homelab", ""), "ok", "unknown", "warn", "ok", "ok")
}

func TestPreChangeSnapshotQuota(t *testing.T) {
	a := newFeatureApp(t, nil, nil)
	take := func(req server.SnapshotCreateRequest) server.ConfigSnapshot {
		t.Helper()
		s, err := a.CreateSnapshot(context.Background(), req)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	present := func() map[string]server.ConfigSnapshot {
		t.Helper()
		list, err := a.ListSnapshots()
		if err != nil {
			t.Fatal(err)
		}
		out := map[string]server.ConfigSnapshot{}
		for _, s := range list.Snapshots {
			out[s.ID] = s
		}
		return out
	}
	for _, tc := range []struct{ limit, same int }{{5, 1}, {10, 2}} {
		a.hwLimits.MaxSnapshots = tc.limit
		var last server.ConfigSnapshot
		for range 4 {
			last = take(server.PreSnapshot(server.SnapshotBeforePlugin, "demo"))
		}
		n := 0
		for _, s := range present() {
			if s.Reason == server.SnapshotBeforePlugin {
				n++
			}
		}
		if n != tc.same || present()[last.ID].Note == "" {
			t.Fatalf("limit %d keeps %d snapshots of one kind, want %d", tc.limit, n, tc.same)
		}
	}
	for id := range present() {
		if err := a.DeleteSnapshot(id, true); err != nil {
			t.Fatal(err)
		}
	}

	// When full, our own snapshots go first and locked ones never go.
	a.hwLimits.MaxSnapshots = 4
	manual := take(server.SnapshotCreateRequest{Name: "mine"})
	locked := take(server.PreSnapshot(server.SnapshotBeforeUpdate, ""))
	if _, err := a.PinSnapshot(locked.ID, true); err != nil {
		t.Fatal(err)
	}
	plugin := take(server.PreSnapshot(server.SnapshotBeforePlugin, ""))
	take(server.PreSnapshot(server.SnapshotBeforeConsole, ""))
	update := take(server.PreSnapshot(server.SnapshotBeforeUpdate, ""))
	got := present()
	for id, want := range map[string]bool{manual.ID: true, locked.ID: true, plugin.ID: false, update.ID: true} {
		if _, ok := got[id]; ok != want {
			t.Errorf("snapshot %s kept=%v, want %v", id, ok, want)
		}
	}
}
