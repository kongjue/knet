package main

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"zteplus/cmd/knet-release/sign"
)

func TestRelease(t *testing.T) {
	dir := t.TempDir()
	put := func(name string, data []byte) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, data, 0600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	pkg := []byte("\xfd7zXZ\x00\x00\x01fixture")
	o := sign.Options{Product: "0.8.2", Build: "202612291400", Version: "2.3.7", URL: "https://github.com/kongjue/knet/releases/download/v0.8.2/zteplus.xz", Notes: "更新说明", Package: put("test.xz", pkg), Key: put("test.seed", fmt.Appendf(nil, "rpkg-v1-seed %x\n", priv.Seed())), Public: put("test.pub", []byte(base64.StdEncoding.EncodeToString(pub)))}
	out := filepath.Join(dir, "manifest.json")
	if err := run(o, out); err != nil {
		t.Fatal(err)
	}
	if err := run(o, o.Key); !os.IsExist(err) {
		t.Fatal("existing file must be protected")
	}
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	var m struct {
		Published string `json:"published_at"`
		Signature string `json:"manifest_signature"`
		Notes     string
	}
	if err := json.Unmarshal(data, &m); err != nil {
		t.Fatal(err)
	}
	payload := fmt.Appendf(nil, "ZTEPLUS-MANIFEST-V1\nversion=2.3.7\nbuild=\nproduct_version=0.8.2\nproduct_build=202612291400\npublished_at=%s\nurl=%s\nsha256=%x\nsize=%d\n", m.Published, o.URL, sha256.Sum256(pkg), len(pkg))
	sig, err := base64.StdEncoding.DecodeString(m.Signature)
	if err != nil || m.Notes != o.Notes || !ed25519.Verify(pub, payload, sig) {
		t.Fatal("bad manifest")
	}
	payload[len(payload)-2] ^= 1
	if ed25519.Verify(pub, payload, sig) {
		t.Fatal("tampering accepted")
	}
	for _, change := range []func(*sign.Options){
		func(v *sign.Options) {
			v.Public = put("wrong.pub", []byte(base64.StdEncoding.EncodeToString(make([]byte, 32))))
		},
		func(v *sign.Options) {
			v.URL = "https://github.com/MiohalationM/zteplus/releases/download/v1/zteplus.xz"
		},
		func(v *sign.Options) { v.Build = "1\n2" },
		func(v *sign.Options) { v.Package = put("bad.xz", []byte("bad")) },
	} {
		v := o
		change(&v)
		if _, err := sign.Manifest(v); err == nil {
			t.Fatal("invalid input accepted")
		}
	}
}
