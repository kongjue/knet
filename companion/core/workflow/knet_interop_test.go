package workflow

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// Exercise the real publisher in the other Go module. Use ephemeral test
// material only. No network or local release credentials are needed.
func TestKNetPublisherInterop(t *testing.T) {
	dir := t.TempDir()
	put := func(name string, b []byte) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, b, 0600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	key := base64.StdEncoding.EncodeToString(pub)
	old := BuiltinReleasePublicKey
	BuiltinReleasePublicKey = key
	t.Cleanup(func() { BuiltinReleasePublicKey = old })
	data := []byte("\xfd7zXZ\x00\x00\x01fixture")
	pkg := put("zteplus.xz", data)
	manifest := filepath.Join(dir, "manifest.json")
	cmd := exec.Command("go", "run", "./cmd/knet-release", "-package", pkg, "-product-version", "0.8.2",
		"-product-build", "202612291400", "-version", "2.3.7", "-url", "https://github.com/kongjue/knet/releases/download/v0.8.2/zteplus.xz",
		"-key", put("test.seed", fmt.Appendf(nil, "%x", priv.Seed())), "-pub", put("test.pub", []byte(key)), "-out", manifest)
	cmd.Dir = "../../../src/zteplus"
	cmd.Env = append(os.Environ(), "GOPROXY=off", "GOWORK=off")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("publisher: %v %s", err, out)
	}
	raw, err := os.ReadFile(manifest)
	if err != nil {
		t.Fatal(err)
	}
	check, err := CheckUpdates(context.Background(), Deps{DownloadArtifact: func(context.Context, string, string) ([]byte, error) { return raw, nil }},
		UpdateCheckOptions{CurrentRouterVersion: "0.8.1", CurrentToolVersion: "0.8.1"})
	if err != nil || !check.RouterUpdateAvailable || check.LatestRouterVersion != "0.8.2" || check.ToolUpdateAvailable {
		t.Fatalf("update check: %+v %v", check, err)
	}
	for cur, want := range map[string]bool{"0.8.2+202612291399": true, "0.8.2+202612291400": false, "0.8.2+202612291401": false, "0.8.2": false, "0.8.3+1": false} {
		got, e := CheckUpdates(context.Background(), Deps{DownloadArtifact: func(context.Context, string, string) ([]byte, error) { return raw, nil }}, UpdateCheckOptions{CurrentRouterVersion: cur})
		if e != nil || got.RouterUpdateAvailable != want {
			t.Errorf("current=%s expected update=%v got=%+v err=%v", cur, want, got, e)
		}
	}
	staged, e := stageInstallArtifacts(context.Background(), Deps{DownloadArtifact: func(_ context.Context, url, _ string) ([]byte, error) {
		if url == DefaultManifestURL {
			return raw, nil
		}
		return data, nil
	}}, InstallOptions{ManifestURL: DefaultManifestURL}, nil)
	if e != nil || staged.manifestVersion != "0.8.2+202612291400" {
		t.Errorf("online staging: %+v err=%v", staged, e)
	}
	withoutReleaseSource(t)
	info, err := PreviewLocalPackage(pkg, false)
	if err != nil || !info.Official || info.Version != "0.8.2+202612291400" {
		t.Fatalf("preview: %+v %v", info, err)
	}
	opts := InstallOptions{ZteplusXZPath: pkg, RequireLocalReview: true, ReviewedSHA256: info.SHA256}
	local, e := stageInstallArtifacts(context.Background(), Deps{}, opts, nil)
	if e != nil || local.manifestVersion != info.Version {
		t.Errorf("local staging: %+v err=%v", local, e)
	}
	if _, err := readInstallPackage(opts, false); err != nil {
		t.Fatal(err)
	}
	for field, bad := range map[string]string{"product_version": "0.8.3", "product_build": "202612291401", "manifest_signature": ""} {
		var m map[string]any
		if err := json.Unmarshal(raw, &m); err != nil {
			t.Fatal(err)
		}
		m[field] = bad
		b, _ := json.Marshal(m)
		put("manifest.json", b)
		if _, err := readInstallPackage(opts, false); err == nil {
			t.Fatalf("accepted changed %s", field)
		}
	}
	put("manifest.json", raw)
	put("zteplus.xz", append(data, 1))
	if _, err := readInstallPackage(opts, false); err == nil {
		t.Fatal("accepted changed package")
	}
}
