package rpkghost

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"zteplus/internal/rpkg"
)

func TestConsoleUIConfinement(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "tiny-ui", "pkg", "site")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	data := []byte("same bytes")
	if err := os.WriteFile(filepath.Join(dir, "real"), data, 0600); err != nil {
		t.Fatal(err)
	}
	p := ConsolePage{ID: "tiny-ui", root: root, static: "site", files: map[string]string{"site/link": rpkg.Digest(data), "site/sub/real": rpkg.Digest(data)}}
	for _, name := range []string{"../manifest.json", "/real", "sub/../real", "sub\\real"} {
		if _, why := p.Read(name); why != "unknown" {
			t.Fatal(name, why)
		}
	}
	if err := os.Symlink("real", filepath.Join(dir, "link")); err != nil {
		t.Skip(err)
	}
	if _, why := p.Read("link"); why == "" {
		t.Fatal("followed symlink")
	}
	if err := os.Symlink(".", filepath.Join(dir, "sub")); err != nil {
		t.Fatal(err)
	}
	if _, why := p.Read("sub/real"); why == "" {
		t.Fatal("followed directory symlink")
	}
}
func TestConsoleUIRejectNonFlash(t *testing.T) {
	rec := &pluginRecord{StorageLocation: StorageUSB, Manifest: rpkg.Manifest{Kind: rpkg.KindPage, Console: &rpkg.ConsoleSpec{ContractMajor: 1}, WebUI: &rpkg.WebUISpec{StaticDir: "site"}}}
	m := Manager{plugins: map[string]*managedPlugin{"tiny-ui": {rec: rec}}}
	if _, why := m.ConsolePage("tiny-ui"); why != "disabled" {
		t.Fatal(why)
	}
	rec.StorageLocation = StorageInternal
	if _, why := m.ConsolePage("tiny-ui"); why != "damaged" {
		t.Fatal(why)
	}
	rec.Manifest.Console = nil
	if _, why := m.ConsolePage("tiny-ui"); why != "disabled" {
		t.Fatal(why)
	}
}

func TestConsoleUISpaceWarning(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "tiny-ui", "pkg")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.html"), make([]byte, 512<<10), 0600); err != nil {
		t.Fatal(err)
	}
	m := Manager{o: Options{Root: root, Free: func(string) (int64, error) { return 64 << 10, nil }}}
	rec := &pluginRecord{ID: "tiny-ui", StorageLocation: StorageInternal}
	rep := &rpkg.Report{Manifest: rpkg.Manifest{ID: rec.ID, Kind: rpkg.KindPage, Console: &rpkg.ConsoleSpec{ContractMajor: 1}}, ExpandedBytes: 4096, EstimatedDiskBytes: 4096}
	c := m.spaceCheckLocked(rep, 4096, StorageInternal, &managedPlugin{rec: rec})
	if c.ID != "space" || c.Status != "warn" || c.NeedBytes <= c.HaveBytes || !strings.Contains(c.Message, "救援页") {
		t.Fatal(c)
	}
}
