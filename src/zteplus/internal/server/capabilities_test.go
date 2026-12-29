package server_test

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"zteplus/internal/auth"
	"zteplus/internal/devmock"
	"zteplus/internal/rpkg"
	"zteplus/internal/rpkghost"
	"zteplus/internal/server"
)

//go:embed testdata/capabilities.example.json
var capabilitiesExample []byte

func jsonType(v any) string { return fmt.Sprintf("%T", v) }

// sameShape compares field names and types. Fields that the contract makes
// conditional are listed in optional.
func sameShape(t *testing.T, path string, want, got any, optional map[string]bool) {
	t.Helper()
	if jsonType(want) != jsonType(got) {
		t.Errorf("%s is %T, want %T", path, got, want)
		return
	}
	switch w := want.(type) {
	case map[string]any:
		g := got.(map[string]any)
		for k, v := range w {
			if have, ok := g[k]; ok {
				sameShape(t, path+"."+k, v, have, optional)
			} else if !optional[k] {
				t.Errorf("%s.%s is missing", path, k)
			}
		}
		for k := range g {
			if _, ok := w[k]; !ok && !optional[k] {
				t.Errorf("%s.%s is not in the contract", path, k)
			}
		}
	case []any:
		g := got.([]any)
		if len(g) == 0 {
			t.Errorf("%s is empty, nothing to compare", path)
		}
		for i := range g {
			sameShape(t, fmt.Sprintf("%s[%d]", path, i), w[0], g[i], optional)
		}
	}
}

func checkCapabilityStates(t *testing.T, caps map[string]any) {
	t.Helper()
	disabled := "not_enabled not_installed stopped needs_password wrong_password starting not_checked error"
	for name, raw := range caps {
		c := raw.(map[string]any)
		reason, _ := c["reason"].(string)
		message, _ := c["message"].(string)
		want := "available"
		switch {
		case reason == "":
		case strings.Contains(" "+disabled+" ", " "+reason+" "):
			want = "disabled"
		case reason == "hardware" || reason == "firmware" || reason == "host":
			want = "unsupported"
		default:
			t.Errorf("%s: unknown reason %q", name, reason)
		}
		if c["state"] != want || c["v"] != 1.0 || (reason == "") != (message == "") {
			t.Errorf("%s: %v", name, c)
		}
	}
}

func capabilityServer(t *testing.T, plugins bool) (*devmock.Backend, *client) {
	t.Helper()
	be, err := devmock.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(be.Close)
	hash, _ := auth.HashPassword("test-password-123")
	_ = be.SetPasswordHash(hash)
	var router server.Backend = be
	if plugins {
		host, err := rpkghost.New(rpkghost.Options{
			Root: filepath.Join(t.TempDir(), "plugins"), Runtime: filepath.Join(t.TempDir(), "run"),
			Floor: 1024, Free: func(string) (int64, error) { return 50 << 20, nil }, DisableCgroup: true,
		})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = host.StopAll(context.Background()) })
		src := t.TempDir()
		_ = os.MkdirAll(filepath.Join(src, "bin"), 0o755)
		for name, body := range map[string]string{
			"manifest.json": `{"format":1,"id":"zteclash","name":"ZTEClash","version":"1.0.5","revision":21,"arch":"any","kind":"service","entry":"bin/run.sh","web_ui":{"port":18080}}`,
			"bin/run.sh":    "#!/bin/sh\nsleep 60\n",
		} {
			if err := os.WriteFile(filepath.Join(src, name), []byte(body), 0o755); err != nil {
				t.Fatal(err)
			}
		}
		var pkg bytes.Buffer
		if _, err := rpkg.Pack(t.Context(), src, &pkg, rpkg.PackOptions{Format: "tar.gz"}); err != nil {
			t.Fatal(err)
		}
		if _, err := host.Install(t.Context(), bytes.NewReader(pkg.Bytes()), int64(pkg.Len()), nil, "", 0); err != nil {
			t.Fatal(err)
		}
		router = &devmock.SignedRouter{Backend: be, Host: host}
	}
	ts := httptest.NewServer(server.New(router, server.Config{DevMock: true}).Handler())
	t.Cleanup(ts.Close)
	return be, newClient(t, ts)
}

func TestCapabilitiesMatchContract(t *testing.T) {
	_, c := capabilityServer(t, true)
	if resp, _, _ := c.do(http.MethodGet, "/api/v1/capabilities", nil, false); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("without a login: %d", resp.StatusCode)
	}
	c.login()
	resp, got, raw := c.do(http.MethodGet, "/api/v1/capabilities", nil, false)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("%d %s", resp.StatusCode, raw)
	}
	var want map[string]any
	if err := json.Unmarshal(capabilitiesExample, &want); err != nil {
		t.Fatal(err)
	}
	sameShape(t, "answer", want, got, map[string]bool{"reason": true, "message": true, "chassis": true})
	caps := got["capabilities"].(map[string]any)
	checkCapabilityStates(t, caps)
	proxy := caps["proxy"].(map[string]any)
	p := proxy["providers"].([]any)[0].(map[string]any)
	if proxy["reason"] != "stopped" || proxy["active"] != "" || p["adapter"] != "zteclash/1" || p["process"] != "stopped" || p["traffic"] != "inactive" || p["revision"] != 21.0 {
		t.Errorf("stopped proxy: %v", proxy)
	}
	// The example itself must follow the same rules.
	checkCapabilityStates(t, want["capabilities"].(map[string]any))
}

func TestCapabilitiesWithoutPlugins(t *testing.T) {
	be, c := capabilityServer(t, false)
	c.login()
	state := func(name string) string {
		t.Helper()
		_, got, raw := c.do(http.MethodGet, "/api/v1/capabilities", nil, false)
		caps, ok := got["capabilities"].(map[string]any)
		if !ok {
			t.Fatalf("answer: %s", raw)
		}
		checkCapabilityStates(t, caps)
		m := caps[name].(map[string]any)
		return fmt.Sprint(m["state"], "/", m["reason"])
	}
	for name, want := range map[string]string{
		"plugins": "unsupported/host", "proxy": "unsupported/host", "device_rate": "unsupported/host",
		"dual_wan": "disabled/starting", "wifi_radio": "available/<nil>", "usb_storage": "unsupported/hardware",
	} {
		if got := state(name); got != want {
			t.Errorf("%s = %s, want %s", name, got, want)
		}
	}
	if _, err := be.SetAdblockEnabled(t.Context(), false); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"dns_filter", "device_filter"} {
		if got := state(name); got != "disabled/not_enabled" {
			t.Errorf("%s = %s after switching filtering off", name, got)
		}
	}
}
