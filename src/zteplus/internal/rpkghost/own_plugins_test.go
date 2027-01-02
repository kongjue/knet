package rpkghost

import (
	"bytes"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"zteplus/internal/model"
	"zteplus/internal/rpkg"
)

func TestMarketCannotReplaceOwnPlugins(t *testing.T) {
	product := model.ProductVersion
	t.Cleanup(func() { model.ProductVersion = product })
	pub, key, _ := ed25519.GenerateKey(nil)
	otherPub, other, _ := ed25519.GenerateKey(nil)
	pack := func(m rpkg.Manifest, k ed25519.PrivateKey) []byte {
		t.Helper()
		m.Format, m.Name, m.Kind = 1, m.ID, rpkg.KindPage
		if m.Arch == "" {
			m.Arch = "any"
		}
		m.WebUI = &rpkg.WebUISpec{StaticDir: "web"}
		src := t.TempDir()
		raw, _ := json.Marshal(m)
		if err := errors.Join(os.WriteFile(filepath.Join(src, "manifest.json"), raw, 0o600), os.Mkdir(filepath.Join(src, "web"), 0o700),
			os.WriteFile(filepath.Join(src, "web", "index.html"), []byte("<p>"+m.Version), 0o600)); err != nil {
			t.Fatal(err)
		}
		var b bytes.Buffer
		if _, err := rpkg.Pack(t.Context(), src, &b, rpkg.PackOptions{PrivateKey: k}); err != nil {
			t.Fatal(err)
		}
		return b.Bytes()
	}
	m, err := New(Options{ReleaseKey: pub, Root: t.TempDir(), Runtime: t.TempDir(), DisableCgroup: true, Free: func(string) (int64, error) { return 50 << 20, nil }})
	if err != nil {
		t.Fatal(err)
	}
	install := func(pkg []byte, key ed25519.PublicKey, repo string, asset int64) error {
		_, err := m.Install(t.Context(), bytes.NewReader(pkg), int64(len(pkg)), key, repo, asset)
		return err
	}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	targets := func() map[string]bool {
		out := map[string]bool{}
		for _, t := range m.UpdateTargets() {
			out[t.ID] = true
		}
		return out
	}
	proxy := func(version string) rpkg.Manifest { return rpkg.Manifest{ID: "zteclash", Version: version} }
	console := func(version string) rpkg.Manifest {
		return rpkg.Manifest{ID: "homelab-ui", Version: version, Console: &rpkg.ConsoleSpec{ContractMajor: 1}}
	}
	ddns := func(version string) rpkg.Manifest { return rpkg.Manifest{ID: "ddns", Version: version} }

	model.ProductVersion = "0.8.0"
	must(install(pack(proxy("1.0.5"), nil), nil, "", 0))
	must(install(pack(console("1.0.0"), key), pub, "", 0))
	must(install(pack(ddns("1.0.0"), key), pub, "example/box", 1))
	if got := targets(); got["zteclash"] || got["homelab-ui"] || !got["ddns"] {
		t.Fatalf("update targets: %v", got)
	}
	for name, err := range map[string]error{
		"upstream proxy":      install(pack(proxy("1.0.9"), other), otherPub, upstreamProxyRepo, 7),
		"foreign proxy":       install(pack(proxy("9.0.0"), other), otherPub, "someone/else", 8),
		"foreign console":     install(pack(console("9.0.0"), other), otherPub, "someone/else", 9),
		"same key, by market": install(pack(console("9.0.0"), key), pub, "someone/else", 10),
	} {
		if !errors.Is(err, errOwnPlugin) {
			t.Errorf("%s: err=%v", name, err)
		}
	}
	must(install(pack(ddns("1.1.0"), key), pub, "example/box", 2))
	must(install(pack(proxy("1.0.6"), nil), nil, "", 0))
	must(install(pack(console("1.1.0"), key), pub, "", 0))
	for _, item := range m.List().Items {
		if want := map[string]string{"zteclash": "1.0.6", "homelab-ui": "1.1.0", "ddns": "1.1.0"}[item.ID]; item.Manifest.Version != want {
			t.Errorf("%s is %s, want %s", item.ID, item.Manifest.Version, want)
		}
	}

	// Once a console comes from our own repository, that repository may update it.
	err = m.Remove(t.Context(), "homelab-ui")
	must(err)
	must(install(pack(console("1.1.0"), key), pub, "our/console", 20))
	if !targets()["homelab-ui"] {
		t.Error("our own repository is not checked for updates")
	}
	must(install(pack(console("1.2.0"), key), pub, "our/console", 21))
	if err := install(pack(console("1.3.0"), other), otherPub, "our/console", 22); !errors.Is(err, errOwnPlugin) {
		t.Errorf("another publisher: err=%v", err)
	}

	// Local installs are discoverable only with the host's pinned publisher.
	for id, repo := range map[string]string{"knet-proxy": "kongjue/knet-proxy", "zteclash": "kongjue/knet-proxy", "knet-console": "kongjue/knet"} {
		manifest := rpkg.Manifest{ID: id, Version: "2.0.0", Arch: rpkg.ArchARM64}
		if id == "knet-console" {
			manifest.Arch = rpkg.ArchAny
			manifest.Console = &rpkg.ConsoleSpec{ContractMajor: 1}
		}
		must(install(pack(manifest, other), otherPub, "", 0))
		if targets()[id] {
			t.Fatal("foreign local publisher accepted")
		}
		must(install(pack(manifest, key), pub, "", 0))
		var target UpdateTarget
		for _, v := range m.UpdateTargets() {
			if v.ID == id {
				target = v
			}
		}
		if target.Repo != repo || target.AssetID != 0 || target.Auto || target.Verified {
			t.Fatalf("discovery: %+v", target)
		}
		m.SetUpdateResult(target, "available", "2.1.0")
		for _, item := range m.List().Items {
			if item.ID == id && (item.MarketRepo != repo || item.UpdateStatus != "available") {
				t.Fatalf("bad item: %+v", item)
			}
		}
		if install(pack(manifest, key), pub, repo, 41) == nil {
			t.Fatal("equal version accepted")
		}
		manifest.Version = "1.9.9"
		if install(pack(manifest, key), pub, repo, 41) == nil {
			t.Fatal("downgrade accepted")
		}
		manifest.Version = "2.1.0"
		wrong := manifest
		wrong.Arch = rpkg.ArchARM64
		if manifest.Arch == rpkg.ArchARM64 {
			wrong.Arch = rpkg.ArchAny
		}
		for name, err := range map[string]error{
			"wrong repo":      install(pack(manifest, key), pub, "other/other", 41),
			"wrong publisher": install(pack(manifest, other), otherPub, repo, 41),
			"wrong ID":        install(pack(ddns("3.0.0"), key), pub, repo, 41),
			"wrong arch":      install(pack(wrong, key), pub, repo, 41),
			"unsigned":        install(pack(manifest, nil), nil, repo, 41),
			"no asset":        install(pack(manifest, key), pub, repo, 0),
		} {
			if err == nil {
				t.Fatalf("%s accepted for %s", name, id)
			}
		}
		must(install(pack(manifest, key), pub, repo, 41))
		found := false
		for _, v := range m.UpdateTargets() {
			if v.ID == id {
				found = v.Repo == repo && v.AssetID == 41 && v.Verified && !v.Auto
			}
		}
		if !found {
			t.Fatalf("missing verified binding %s", id)
		}
		manifest.Version = "1.8.0"
		must(install(pack(manifest, key), pub, "", 0))
	}
	// Official builds keep the upstream behaviour.
	model.ProductVersion = ""
	must(install(pack(proxy("1.0.9"), other), otherPub, upstreamProxyRepo, 7))
	if !targets()["zteclash"] {
		t.Error("an official build lost its update target")
	}
	model.ProductVersion = "0.8.0"
	if targets()["zteclash"] {
		t.Error("upstream's proxy repository is still checked")
	}
}
