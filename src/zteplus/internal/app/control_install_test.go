package app

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"zteplus/internal/rpkg"
)

func TestControlInstallsPackageWithoutTouchingTheNetwork(t *testing.T) {
	src := t.TempDir()
	manifest := `{"format":1,"id":"net-demo","name":"Net Demo","version":"1.0.0","arch":"any","kind":"service","entry":"run.sh","network":{"dns_port":15353}}`
	if err := os.WriteFile(filepath.Join(src, "manifest.json"), []byte(manifest), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "run.sh"), []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	var pkg bytes.Buffer
	if _, err := rpkg.Pack(context.Background(), src, &pkg, rpkg.PackOptions{}); err != nil {
		t.Fatal(err)
	}
	a := openPluginHost(t, t.TempDir())
	simulateCoreReady(t, a)
	a.ActivatePlugins(context.Background(), func(context.Context) error { return nil })
	post := func(body []byte) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		a.control(w, httptest.NewRequest(http.MethodPost, "/plugins/install", bytes.NewReader(body)))
		return w
	}
	for _, bad := range [][]byte{nil, []byte("not a package"), pkg.Bytes()[:pkg.Len()/2]} {
		if w := post(bad); w.Code == http.StatusOK {
			t.Fatalf("damaged package accepted: %s", w.Body)
		}
	}
	w := post(pkg.Bytes())
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"dns_scope":"off"`) {
		t.Fatalf("install: %d %s", w.Code, w.Body)
	}
	if items := a.RPKGList().Items; len(items) != 1 || items[0].Running {
		t.Fatalf("installed items: %+v", items)
	}
}
