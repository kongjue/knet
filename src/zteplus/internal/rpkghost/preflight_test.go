package rpkghost

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"zteplus/internal/model"
	"zteplus/internal/rpkg"
	"zteplus/internal/util"
)

func TestPreflight(t *testing.T) {
	root, total := t.TempDir(), int64(50<<20)
	free := func(string) (int64, error) { return total - util.DirSizeBytes(root), nil }
	var guard error
	m, err := New(Options{Root: root, Runtime: t.TempDir(), DisableCgroup: true, HostVersion: "2.3.7", HostRAMMB: 512,
		Guard: func() error { return guard }, Free: free})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { m.Close() })
	pack := func(man rpkg.Manifest) []byte {
		t.Helper()
		man.Format, man.Kind, man.Name, man.Arch, man.WebUI = 1, rpkg.KindPage, man.ID, "any", &rpkg.WebUISpec{StaticDir: "web"}
		src := t.TempDir()
		raw, _ := json.Marshal(man)
		if err := errors.Join(os.WriteFile(filepath.Join(src, "manifest.json"), raw, 0o600), os.Mkdir(filepath.Join(src, "web"), 0o700),
			os.WriteFile(filepath.Join(src, "web", "index.html"), append([]byte(`<meta name="console-ui" content="`+man.ID+"@"+man.Version+`+1">`), bytes.Repeat([]byte(man.Version), 40000)...), 0o600)); err != nil {
			t.Fatal(err)
		}
		var b bytes.Buffer
		if _, err := rpkg.Pack(t.Context(), src, &b, rpkg.PackOptions{}); err != nil {
			t.Fatal(err)
		}
		return b.Bytes()
	}
	// check compares the report with what an install really does.
	check := func(man rpkg.Manifest, storage string, want map[string]string, installs bool) {
		t.Helper()
		pkg := pack(man)
		rep, err := rpkg.Inspect(t.Context(), bytes.NewReader(pkg), int64(len(pkg)), nil)
		if err != nil {
			t.Fatal(err)
		}
		got, blocked := map[string]string{}, false
		for _, c := range m.Preflight(rep, int64(len(pkg)), storage) {
			got[c.ID] = c.Status
			blocked = blocked || c.Status == "blocked"
			if c.Message == "" {
				t.Errorf("check %s has no message", c.ID)
			}
		}
		for id, status := range want {
			if got[id] != status {
				t.Errorf("%s %s: %s = %q, want %q", man.ID, man.Version, id, got[id], status)
			}
		}
		_, err = m.InstallWithOptions(t.Context(), bytes.NewReader(pkg), int64(len(pkg)), nil, "", 0, InstallOptions{Storage: storage, CheckDeps: true})
		if blocked == installs || (err == nil) != installs {
			t.Errorf("%s %s: blocked=%v, install error %v", man.ID, man.Version, blocked, err)
		}
	}
	ui := func(major, minor int) *rpkg.ConsoleSpec {
		return &rpkg.ConsoleSpec{ContractMajor: major, MinMinor: minor}
	}

	check(rpkg.Manifest{ID: "demo", Version: "1.0.0"}, "", map[string]string{"arch": "ok", "model": "ok", "space": "ok", "host_version": "ok", "contract": "", "version": ""}, true)
	check(rpkg.Manifest{ID: "demo", Version: "1.1.0"}, "", map[string]string{"version": "ok"}, true)
	check(rpkg.Manifest{ID: "demo", Version: "1.0.0"}, "", map[string]string{"version": "warn"}, true)
	check(rpkg.Manifest{ID: "new-host", Version: "1.0.0", MinHostVersion: "9.0.0"}, "", map[string]string{"host_version": "blocked"}, false)
	check(rpkg.Manifest{ID: "big-ram", Version: "1.0.0", Requires: &rpkg.Requirements{MinRAMMB: 4096}}, "", map[string]string{"model": "blocked"}, false)
	check(rpkg.Manifest{ID: "needs-dep", Version: "1.0.0", RequiresPkg: &rpkg.PackageDependency{ID: "missing-lib"}}, "", map[string]string{"dependency": "blocked"}, false)
	check(rpkg.Manifest{ID: "on-usb", Version: "1.0.0"}, StorageUSB, map[string]string{"space": "blocked"}, false)
	check(rpkg.Manifest{ID: "ui-ok", Version: "1.0.0", Console: ui(model.ContractMajor, model.ContractMinor)}, "", map[string]string{"contract": "ok"}, true)
	check(rpkg.Manifest{ID: "ui-new", Version: "1.0.0", Console: ui(model.ContractMajor, model.ContractMinor+1)}, "", map[string]string{"contract": "warn"}, true)
	for _, id := range []string{"ui-ok", "ui-new"} {
		if runtime.GOOS == "windows" {
			break // file modes, and so the installed tree hash, differ there
		}
		page, why := m.ConsolePage(id)
		if why != "" || page.Compatible != (id == "ui-ok") {
			t.Errorf("%s: preflight disagrees with the default page rule: %+v %s", id, page.Compatible, why)
		}
	}
	total = util.DirSizeBytes(root) + m.o.Floor + 100<<10 // too little for a new plugin, enough to replace one
	check(rpkg.Manifest{ID: "other", Version: "1.0.0"}, "", map[string]string{"space": "blocked"}, false)
	check(rpkg.Manifest{ID: "demo", Version: "1.2.0"}, "", map[string]string{"space": "warn"}, true)
	guard = errors.New("paused")
	check(rpkg.Manifest{ID: "demo", Version: "1.3.0"}, "", map[string]string{"host": "blocked"}, false)
}
