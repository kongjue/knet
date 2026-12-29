package main

import (
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestCheck(t *testing.T) {
	d := t.TempDir()
	put := func(n, v string) {
		if err := os.WriteFile(filepath.Join(d, n), []byte(v), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if _, e := check(d); e == nil {
		t.Fatal("missing manifest")
	}
	line := fmt.Sprintf("%x  zteplus.xz\n%x  knet-console-0.8.0.kpkg\n", sha256.Sum256([]byte("base")), sha256.Sum256([]byte("ui")))
	put("SHA256SUMS", line)
	put("zteplus.xz", "base")
	for _, v := range []string{"", "broken", "ui"} {
		if v != "" {
			put("knet-console-0.8.0.kpkg", v)
		}
		f, e := check(d)
		if e != nil || !f[0].OK || f[1].OK != (v == "ui") {
			t.Fatal(v, f, e)
		}
	}
	put("SHA256SUMS", line+line)
	if _, e := check(d); e == nil {
		t.Fatal("duplicate")
	}
}

func TestAllowedPackageNames(t *testing.T) {
	for n, want := range map[string]bool{
		"knet-console-0.8.0.kpkg": true,
		"knet-console-0.8.0.rpkg": true,
		"knet-console-0.8.0.KPKG": true,
		"knet-console-0.8.0.Rpkg": true,
		"knet-console-0.8.0.zip":  false,
		"knet-console-0.8.0.pkg":  false,
		"knet-console-0.8.0":      false,
	} {
		if got := allowed.MatchString(n); got != want {
			t.Errorf("%s: got %v, want %v", n, got, want)
		}
	}
}
