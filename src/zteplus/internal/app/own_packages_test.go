package app

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"os"
	"path/filepath"
	"testing"

	"zteplus/internal/rpkg"
)

func TestPackageKeyRecognisesOwnPublisher(t *testing.T) {
	ctx := context.Background()
	ownText, own := testKey(t)
	_, other := testKey(t)
	asHomelabBuild(t, ownText)
	pack := func(priv ed25519.PrivateKey, publisher string) []byte {
		dir := t.TempDir()
		if err := os.MkdirAll(filepath.Join(dir, "web"), 0o755); err != nil {
			t.Fatal(err)
		}
		if publisher != "" {
			publisher = `"publisher":"` + publisher + `",`
		}
		manifest := `{"format":1,` + publisher + `"id":"demo","name":"demo","version":"1.0.0","revision":1,"arch":"any","kind":"page","web_ui":{"static_dir":"web","path":"/","mount":"standalone","title":"demo"}}`
		if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(manifest), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "web", "index.html"), []byte("ok"), 0o644); err != nil {
			t.Fatal(err)
		}
		var buf bytes.Buffer
		if _, err := rpkg.Pack(ctx, dir, &buf, rpkg.PackOptions{Format: "tar", PrivateKey: priv}); err != nil {
			t.Fatal(err)
		}
		return buf.Bytes()
	}
	inspect := func(raw []byte) (*rpkg.Report, error) {
		r := bytes.NewReader(raw)
		return new(App).RPKGInspect(ctx, r, int64(len(raw)), nil)
	}
	if rep, err := inspect(pack(own, "")); err != nil || rep.SignatureStatus != rpkg.SigVerified {
		t.Fatalf("own package not verified: %+v, %v", rep, err)
	}
	if rep, err := inspect(pack(other, "")); err != nil || rep.SignatureStatus != rpkg.SigSignedUnverified {
		t.Fatalf("other package: %+v, %v", rep, err)
	}
	ownID := rpkg.Digest(own.Public().(ed25519.PublicKey))
	if rep, err := inspect(pack(nil, ownID)); err == nil {
		t.Fatalf("unsigned package claiming our name accepted: %+v", rep)
	}
	HomelabReleasePublicKey = ""
	if rep, err := inspect(pack(own, "")); err != nil || rep.SignatureStatus != rpkg.SigSignedUnverified {
		t.Fatalf("without a built-in key: %+v, %v", rep, err)
	}
}
