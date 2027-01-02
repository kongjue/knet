package workflow

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestOfflinePackageBinding(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	keys := []string{base64.StdEncoding.EncodeToString(pub)}
	for _, tc := range []struct {
		product string
		other   string
		name    string
		isLite  bool
	}{
		{"zteplus", "zteplus-lite", "knet-arm64.xz", false},
		{"zteplus", "zteplus-lite", "knet.xz", false},
		{"zteplus", "zteplus-lite", "zteplus.xz", false},
		{"zteplus-lite", "zteplus-lite-arm64", "zteplus-lite-arm5.xz", true},
		{"zteplus-lite-arm64", "zteplus-lite", "zteplus-lite-arm64.xz", true},
	} {
		dir := t.TempDir()
		path := filepath.Join(dir, tc.name)
		raw := []byte{0xfd, '7', 'z', 'X', 'Z', 0, 1, 2, 3}
		m := releaseManifest{Version: "2.0.0", LiteVersion: "1.0.0", SHA256: shaHex(raw), URL: "https://example.invalid/full", Size: int64(len(raw)), Files: []releaseEntry{{Name: tc.name, Kind: tc.product, Version: "1.0.0", SHA256: shaHex(raw), URL: "https://example.invalid/pkg"}}}
		if !tc.isLite {
			m.Files[0].Version = m.Version
		}
		signed := signTestManifest(t, m, priv)
		manifest, err := json.Marshal(signed)
		if err != nil {
			t.Fatal(err)
		}
		if os.WriteFile(path, raw, 0600) != nil || os.WriteFile(filepath.Join(dir, "manifest.json"), manifest, 0600) != nil {
			t.Fatal("fixture")
		}
		if !inspectPackageForProduct(path, tc.product, raw, keys).Official ||
			inspectPackageForProduct(path, tc.other, raw, keys).Official ||
			inspectPackageForProduct(path, tc.product, raw[:7], keys).Official {
			t.Fatalf("package mismatch for %s", tc.product)
		}
		opts := InstallOptions{ZteplusXZPath: path, RequireLocalReview: true, ReviewedSHA256: m.SHA256}
		if _, err := readInstallPackageForProduct(opts, tc.product); err == nil {
			t.Fatalf("untrusted publisher (%s)", tc.product)
		}
		opts.AcceptCustomPackage = true
		if got, err := readInstallPackageForProduct(opts, tc.product); err != nil || !bytes.Equal(got, raw) {
			t.Fatalf("manual selection (%s)", tc.product)
		}
		if err := os.WriteFile(path, raw[:7], 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := readInstallPackageForProduct(opts, tc.product); err == nil {
			t.Fatalf("replaced after preview (%s)", tc.product)
		}
	}
}

func TestPreviewLocalPackageForProductSignedKNetARM64(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	pubB64 := base64.StdEncoding.EncodeToString(pub)
	oldKey := BuiltinReleasePublicKey
	BuiltinReleasePublicKey = pubB64
	t.Cleanup(func() { BuiltinReleasePublicKey = oldKey })

	raw := []byte("\xfd7zXZ\x00\x00\x01knet-arm64-signed-fixture")
	for _, tc := range []struct {
		name string
		url  string
	}{
		{"knet-arm64.xz", "https://github.com/kongjue/knet/releases/download/v1.0.0/knet-arm64.xz"},
		{"knet-custom-arm64.xz", "https://github.com/kongjue/knet/releases/download/v1.0.0/knet-custom-arm64.xz"},
	} {
		dir := t.TempDir()
		pkgPath := filepath.Join(dir, tc.name)
		m := releaseManifest{
			ProductVersion: "1.0.0",
			ProductBuild:   "202612310001",
			Version:        "2.4.0",
			PublishedAt:    "2026-12-31T00:00:00Z",
			URL:            tc.url,
			SHA256:         shaHex(raw),
			Size:           int64(len(raw)),
		}
		payload, err := m.canonicalPayload()
		if err != nil {
			t.Fatal(err)
		}
		m.ManifestSignature = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, payload))
		manifestBytes, err := json.Marshal(m)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(pkgPath, raw, 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "manifest.json"), manifestBytes, 0o600); err != nil {
			t.Fatal(err)
		}
		info, err := PreviewLocalPackageForProduct(pkgPath, "zteplus")
		if err != nil {
			t.Fatalf("PreviewLocalPackageForProduct(%s): %v", tc.name, err)
		}
		if !info.Official || info.Version != "1.0.0+202612310001" || info.SHA256 != m.SHA256 {
			t.Fatalf("PreviewLocalPackageForProduct(%s) = %+v, want Official=true Version=1.0.0+202612310001", tc.name, info)
		}
		// Must not validate as a Lite product.
		if liteInfo := inspectPackageForProduct(pkgPath, "zteplus-lite", raw, []string{pubB64}); liteInfo.Official {
			t.Fatalf("full package %s unexpectedly validated as zteplus-lite", tc.name)
		}
	}
}
