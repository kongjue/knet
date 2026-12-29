package app

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"zteplus/cmd/knet-release/sign"
)

func TestKNetReleaseManifestInterop(t *testing.T) {
	dir := t.TempDir()
	put := func(name, content string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	o := sign.Options{
		Package: put("test.xz", "\xfd7zXZ\x00\x00\x01fixture"),
		Product: "0.8.2", Build: "202612291400", Version: "2.3.7", URL: "https://github.com/kongjue/knet/releases/download/v0.8.2/zteplus.xz",
		Key: put("test.seed", fmt.Sprintf("%x", priv.Seed())), Public: put("test.pub", base64.StdEncoding.EncodeToString(pub)),
	}
	raw, err := sign.Manifest(o)
	if err != nil {
		t.Fatal(err)
	}
	m, err := parseUpdateManifest(raw)
	if err != nil {
		t.Fatal(err)
	}
	if m.ManifestSignature == "" {
		t.Fatal("missing manifest signature")
	}
	if err := verifyManifestSignature(m, o.Public); err != nil {
		t.Fatal(err)
	}
	if err := checkHomelabManifest(m); err != nil {
		t.Fatal(err)
	}
	changed := bytes.Replace(raw, []byte(o.Build), []byte("202612291401"), 1)
	m, err = parseUpdateManifest(changed)
	if err != nil {
		t.Fatal(err)
	}
	if err := verifyManifestSignature(m, o.Public); err == nil {
		t.Fatal("accepted a changed build number")
	}
}
