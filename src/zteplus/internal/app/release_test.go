package app

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"zteplus/internal/model"
	"zteplus/internal/server"
)

func TestReleaseOrder(t *testing.T) {
	own := func(product, build string) relVer { return relVer{"2.3.7", product, build, true} }
	legacy := relVer{version: "2.3.7-homelab", own: true}
	unnamed := relVer{own: true}
	official := func(v string) relVer { return relVer{version: v} }
	for _, tc := range []struct {
		next, cur relVer
		want      int
	}{
		{own("0.8.0", "2"), legacy, 1},
		{own("0.8.0", ""), unnamed, 1},
		{legacy, own("0.8.0", "2"), -1},
		{unnamed, own("0.8.0", "2"), -1},
		{own("0.8.0", "10"), own("0.8.0", "9"), 1},
		{own("0.8.0", "9"), own("0.8.0", "10"), -1},
		{own("0.8.0", "9"), own("0.8.0", "9"), 0},
		{own("0.8.0", ""), own("0.8.0", "9"), 0},
		{own("0.10.0", "1"), own("0.9.0", "9"), 1},
		{own("0.8.0-rc1", "9"), own("0.8.0", "1"), -1},
		{official("2.3.8"), own("0.8.0", "1"), 1},
		{official("2.3.7"), own("0.8.0", "1"), 0},
		{official("2.3.6"), own("0.8.0", "1"), -1},
		{official("2.3.7"), official("2.3.6"), 1},
	} {
		if got := tc.next.compare(tc.cur); got != tc.want {
			t.Errorf("%v against %v = %d, want %d", tc.next, tc.cur, got, tc.want)
		}
	}
}

// Every way to get from 2.3.7-homelab to a build with a product version ends
// with the same record: our flash script and the old panel's upload.
func TestConfirmUpdateFromOlderBuild(t *testing.T) {
	asHomelabBuild(t, "")
	elf := append(testStaticELF(183, false), []byte("running")...)
	exe := filepath.Join(t.TempDir(), "zteplus")
	if err := os.WriteFile(exe, elf, 0o755); err != nil {
		t.Fatal(err)
	}
	a := newFeatureApp(t, nil, func(o *Options) {
		o.UpdateSelfExecutable = func() (string, error) { return exe, nil }
	})
	sum, _, err := elfBinarySHA256(exe)
	if err != nil {
		t.Fatal(err)
	}
	for _, target := range []string{"2.3.7-homelab", "2.3.7", "未知版本"} {
		if err := a.writeUpdateStateDisk(updateStateDisk{
			UpdateState:     server.UpdateState{Pending: true, PreviousVersion: "2.3.7-homelab", TargetVersion: target},
			TargetELFSHA256: sum,
		}); err != nil {
			t.Fatal(err)
		}
		res, err := a.ConfirmUpdate(t.Context())
		if err != nil || res.Pending || res.State.TargetProductVersion != "0.8.0" || res.State.TargetProductBuild != "202612290000" || res.State.PreviousProductVersion != "" {
			t.Errorf("%s: %+v err=%v", target, res, err)
		}
	}
	if err := a.writeUpdateStateDisk(updateStateDisk{UpdateState: server.UpdateState{Pending: true, TargetVersion: "2.3.8-homelab"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := a.ConfirmUpdate(t.Context()); err == nil {
		t.Error("another version was confirmed")
	}
}

func TestUpdateRecordsProductVersions(t *testing.T) {
	asHomelabBuild(t, "")
	a := newFeatureApp(t, nil, nil)
	old, _ := testBinaryPackage("-old")
	for name, tc := range map[string]struct{ stamp, claimed, target, product string }{
		"newer":         {"KNET-BUILD:0.8.1+202701010000@2.3.8;", "9.9.9", "2.3.8", "0.8.1"},
		"back":          {"", "2.3.7-homelab", "2.3.7-homelab", ""},
		"back, no name": {"", "", "未知版本", ""},
	} {
		seedUpdatePackage(t, a, old)
		if err := a.writeUpdateState(server.UpdateState{}); err != nil {
			t.Fatal(err)
		}
		pkg, _ := testBinaryPackage(model.PackageMarker + tc.stamp + name)
		p, err := a.PreviewUpdate(t.Context(), server.UpdatePreviewRequest{Data: pkg, Version: tc.claimed})
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		res, err := a.ApplyUpdate(t.Context(), p.Confirm)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if s := res.State; !s.Pending || s.TargetVersion != tc.target || s.TargetProductVersion != tc.product || s.PreviousProductVersion != "0.8.0" || s.PreviousProductBuild != "202612290000" {
			t.Errorf("%s: %+v", name, s)
		}
		st := a.UpdateStatus()
		if st.ProductVersion != "0.8.0" || st.Backup == nil || st.Backup.ProductVersion != "0.8.0" {
			t.Errorf("%s: status %+v backup %+v", name, st, st.Backup)
		}
		raw, _ := os.ReadFile(a.updateStatePath())
		// init.sh edits this record line by line.
		if !bytes.Contains(raw, []byte("\"pending\": true")) || strings.Count(string(raw), "\n") < 8 {
			t.Errorf("%s: record layout changed:\n%s", name, raw)
		}
	}
	if s := a.Status(); s.Product != "0.8.0" {
		t.Errorf("status: %q", s.Product)
	}
	if s, err := a.CreateSnapshot(t.Context(), server.PreSnapshot(server.SnapshotBeforeUpdate, "")); err != nil || s.ProductVersion != "0.8.0" || !strings.Contains(s.Note, "0.8.0") {
		t.Errorf("snapshot: %+v err=%v", s, err)
	}
}
