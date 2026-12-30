package server_test

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"zteplus/internal/auth"
	"zteplus/internal/devmock"
	"zteplus/internal/model"
	"zteplus/internal/rpkg"
	"zteplus/internal/rpkghost"
	"zteplus/internal/server"
)

type consoleMock struct {
	*devmock.SignedRouter
	safe atomic.Bool
	boot atomic.Bool
	root string
}

func (b *consoleMock) ConsoleHost() (*rpkghost.Manager, bool) {
	if b.boot.Load() {
		return nil, b.safe.Load()
	}
	return b.Host, b.safe.Load()
}
func (b *consoleMock) ConsoleStartupRoot() string {
	if b.boot.Load() {
		return b.root
	}
	return ""
}

func installConsole(t *testing.T, m *rpkghost.Manager, revision, minor int, signing ...ed25519.PrivateKey) rpkghost.Item {
	t.Helper()
	dir := t.TempDir()
	for file, data := range map[string]string{
		"manifest.json":      fmt.Sprintf(`{"format":1,"id":"tiny-ui","name":"Tiny","version":"1.0.0","revision":%d,"arch":"any","kind":"page","web_ui":{"static_dir":"site"},"console":{"contract_major":1,"min_minor":%d}}`, revision, minor),
		"site/index.html":    fmt.Sprintf(`<meta name="console-ui" content="tiny-ui@1.0.0+%d">`, revision),
		"site/assets/app.js": "tiny()",
		"site/icon.svg":      fmt.Sprintf("icon-%d", revision),
		"site/sw.js":         "worker()",
		// Real interfaces are above the size at which backups of other plugins are dropped.
		"site/assets/big.js": strings.Repeat("// padding\n", 120000),
	} {
		p := filepath.Join(dir, file)
		if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	var buf bytes.Buffer
	var pub ed25519.PublicKey
	var opts rpkg.PackOptions
	if len(signing) > 0 {
		opts.PrivateKey = signing[0]
		pub = signing[0].Public().(ed25519.PublicKey)
	}
	if _, err := rpkg.Pack(t.Context(), dir, &buf, opts); err != nil {
		t.Fatal(err)
	}
	item, err := m.Install(t.Context(), bytes.NewReader(buf.Bytes()), int64(buf.Len()), pub, "", 0)
	if err != nil {
		t.Fatal(err)
	}
	return item
}

const uiAPI = "/api/v1/console-ui"

// Keep the production verifier and limiter, using the lowest supported test work factor.
var consoleTestHash = sync.OnceValue(func() string {
	salt := []byte("console-test-salt")
	sum := auth.PBKDF2SHA256([]byte("test-password-123"), salt, 10000, 32)
	return "pbkdf2-sha256$10000$" + base64.RawStdEncoding.EncodeToString(salt) + "$" + base64.RawStdEncoding.EncodeToString(sum)
})

func consoleFixture(t *testing.T) (*consoleMock, *client, *client) {
	t.Helper()
	t.Setenv("ZTEPLUS_WEB_DIR", "")
	be, err := devmock.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(be.Close)
	if err := be.SetPasswordHash(consoleTestHash()); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	host, err := rpkghost.New(rpkghost.Options{Root: root, Runtime: t.TempDir(), Free: func(string) (int64, error) { return 128 << 20, nil }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { host.Close() })
	b := &consoleMock{root: root, SignedRouter: &devmock.SignedRouter{Backend: be, Host: host}}
	ts := httptest.NewServer(server.New(b, server.Config{MaxFailures: 3}).Handler())
	t.Cleanup(ts.Close)
	a, z := newClient(t, ts), newClient(t, ts)
	a.login()
	z.login()
	return b, a, z
}

func uiCall(t *testing.T, c *client, path string, body any, status int) map[string]any {
	t.Helper()
	method := "GET"
	if body != nil {
		method = "POST"
	}
	res, out, raw := c.do(method, path, body, true)
	if res.StatusCode != status {
		t.Fatalf("%s: %d %s", path, res.StatusCode, raw)
	}
	return out
}
func uiPage(t *testing.T, c *client, want bool) {
	t.Helper()
	res, _, raw := c.do("GET", "/clients", nil, false)
	if res.StatusCode != 200 || bytes.Contains(raw, []byte("tiny-ui@")) != want || (!want && !bytes.Contains(raw, []byte("<html"))) {
		t.Fatalf("unexpected shell %d %.150s", res.StatusCode, raw)
	}
}

func TestConsoleUITrial(t *testing.T) {
	b, a, z := consoleFixture(t)
	installConsole(t, b.Host, 1, 0)
	body := map[string]string{"id": "tiny-ui", "password": "test-password-123"}
	uiCall(t, newClient(t, a.ts), uiAPI, nil, 401)
	if r, _, _ := a.do("POST", uiAPI+"/trial", body, false); r.StatusCode != 403 {
		t.Fatal("missing csrf")
	}
	uiCall(t, a, uiAPI+"/trial", body, 200)
	uiPage(t, a, true)
	uiPage(t, z, false)
	token := uiCall(t, a, uiAPI, nil, 200)["trial"].(map[string]any)["token"].(string)
	if token == "" || uiCall(t, z, uiAPI, nil, 200)["trial"] != nil {
		t.Fatal("trial isolation")
	}
	confirm := map[string]string{"token": token}
	uiCall(t, z, uiAPI+"/confirm", confirm, 409)
	uiCall(t, a, uiAPI+"/confirm", confirm, 200)
	uiCall(t, a, uiAPI+"/confirm", confirm, 409)
	uiPage(t, z, true)
	uiCall(t, z, "/ui/rescue", nil, 302)
	uiPage(t, z, false)
	uiPage(t, a, true)
	uiCall(t, z, "/ui/default", nil, 302)

	uiPage(t, z, true)
	uiCall(t, a, uiAPI+"/reset", map[string]string{}, 200)
	uiPage(t, a, false)
	uiCall(t, a, "/assets/unknown.js", nil, 404)
	_, _, sw := a.do("GET", "/sw.js", nil, false)
	if !strings.Contains(string(sw), "registration.unregister()") || !strings.Contains(string(sw), "(knet|homelab)-shell-") {
		t.Fatal(string(sw))
	}
	for range 3 {
		uiCall(t, a, uiAPI+"/trial", map[string]string{"id": "tiny-ui", "password": "wrong"}, 401)
	}
	uiCall(t, a, uiAPI+"/trial", body, 429)
}
func TestConsoleUIFallback(t *testing.T) {
	b, a, _ := consoleFixture(t)
	for _, tc := range []struct{ name, reason string }{
		{"safe", "safe_mode"}, {"damaged", "damaged"}, {"missingAsset", "missing"}, {"changedChunk", "damaged"}, {"disabled", "disabled"}, {"upgrade", "not_confirmed"}, {"incompatible", "incompatible"}, {"remove", "missing"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			item := installConsole(t, b.Host, 1, 0)
			if _, err := b.Host.Start(t.Context(), item.ID); err != nil {
				t.Fatal(err)
			}
			page, why := b.Host.ConsolePage(item.ID)
			if why != "" {
				t.Fatal(why)
			}
			if err := b.SetConsoleSelection(item.ID, page.SHA256); err != nil {
				t.Fatal(err)
			}
			uiPage(t, a, true)
			switch tc.name {
			case "safe":
				b.safe.Store(true)
				defer b.safe.Store(false)
			case "damaged":
				if err := os.WriteFile(filepath.Join(page.Directory, "index.html"), []byte("broken"), 0600); err != nil {
					t.Fatal(err)
				}
			case "changedChunk":
				if err := os.WriteFile(filepath.Join(page.Directory, "assets/app.js"), []byte("different bytes"), 0600); err != nil {
					t.Fatal(err)
				}
			case "missingAsset":
				if err := os.Rename(filepath.Join(page.Directory, "assets/app.js"), filepath.Join(page.Directory, "gone")); err != nil {
					t.Fatal(err)
				}
				uiCall(t, a, "/assets/app.js", nil, 404)
			case "disabled":
				if _, err := b.Host.Stop(t.Context(), item.ID, true); err != nil {
					t.Fatal(err)
				}
			case "upgrade":
				installConsole(t, b.Host, 2, 0)
			case "incompatible":
				installConsole(t, b.Host, 3, model.ContractMinor+1)
			case "remove":
				if err := b.Host.Remove(t.Context(), item.ID); err != nil {
					t.Fatal(err)
				}
			}
			if tc.name == "upgrade" || tc.name == "incompatible" {
				uiPage(t, a, true)
				state := uiCall(t, a, uiAPI, nil, 200)
				option := state["options"].([]any)[0].(map[string]any)
				if state["active"].(map[string]any)["revision"] != float64(1) || option["confirmed"] != false || option["needs_password"] != true || option["compatible"] != (tc.name == "upgrade") {
					t.Fatal(state)
				}
				b.boot.Store(true)
				uiPage(t, a, true)
				b.boot.Store(false)
				if err := b.Host.Remove(t.Context(), item.ID); err != nil {
					t.Fatal(err)
				}
				return
			}
			uiPage(t, a, false)
			if tc.name == "safe" {
				b.safe.Store(false)
				uiPage(t, a, true) // leaving safe mode needs no new trial
				b.safe.Store(true)
				uiPage(t, a, false)
			}
			state := uiCall(t, a, uiAPI, nil, 200)
			if state["active"] != nil || state["last_fallback"].(map[string]any)["reason"] != tc.reason {
				t.Fatal(state)
			}
			if tc.name != "remove" {
				if err := b.Host.Remove(t.Context(), item.ID); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

func TestConsoleUITrialUpgrade(t *testing.T) {
	b, a, _ := consoleFixture(t)
	installConsole(t, b.Host, 1, 0)
	uiCall(t, a, uiAPI+"/trial", map[string]string{"id": "tiny-ui", "password": "test-password-123"}, 200)
	token := uiCall(t, a, uiAPI, nil, 200)["trial"].(map[string]any)["token"]
	installConsole(t, b.Host, 2, 0)
	uiCall(t, a, uiAPI+"/confirm", map[string]any{"token": token}, 409)
	uiPage(t, a, false)
	if id, _ := b.ConsoleSelection(); id != "" {
		t.Fatal(id)
	}
}

func TestConsoleUIDevelopment(t *testing.T) {
	b, a, _ := consoleFixture(t)
	dir := t.TempDir()
	t.Setenv("ZTEPLUS_WEB_DIR", dir)
	uiPage(t, a, false)
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("dev-shell"), 0600); err != nil {
		t.Fatal(err)
	}
	installConsole(t, b.Host, 1, 0)
	uiCall(t, a, uiAPI+"/trial", map[string]string{"id": "tiny-ui", "password": "test-password-123"}, 200)
	_, _, raw := a.do("GET", "/clients", nil, false)
	if string(raw) != "dev-shell" {
		t.Fatal(string(raw))
	}
	uiCall(t, a, "/assets/missing.js", nil, 404)
	b.safe.Store(true)
	uiPage(t, a, false)
}

func TestConsoleUIStartup(t *testing.T) {
	b, a, _ := consoleFixture(t)
	item := installConsole(t, b.Host, 1, 0)
	p, why := b.Host.ConsolePage(item.ID)
	if why != "" {
		t.Fatal(why)
	}
	if err := b.SetConsoleSelection(item.ID, p.SHA256); err != nil {
		t.Fatal(err)
	}
	b.boot.Store(true)
	var cold rpkghost.StartupConsole
	if bad := cold.Load(b.root, item.ID, strings.Repeat("0", 64)); bad.ID != "" {
		t.Fatal("accepted wrong package checksum")
	}
	uiPage(t, a, true)
	if state := uiCall(t, a, uiAPI, nil, 200); state["active"].(map[string]any)["id"] != item.ID || state["last_fallback"] != nil {
		t.Fatal(state)
	}
	if out := uiCall(t, a, uiAPI+"/trial", map[string]string{"id": item.ID, "password": "test-password-123"}, 409); out["error"] != "starting" {
		t.Fatal(out)
	}
	if err := os.WriteFile(filepath.Join(p.Directory, "index.html"), []byte("damaged"), 0600); err != nil {
		t.Fatal(err)
	}
	uiPage(t, a, false)
	// A fresh process must reject an already damaged directory on its first read.
	var fresh rpkghost.StartupConsole
	if bad := fresh.Load(b.root, item.ID, p.SHA256); bad.ID != "" {
		t.Fatal("accepted damaged tree")
	}
	if state := uiCall(t, a, uiAPI, nil, 200); state["last_fallback"] != nil {
		t.Fatal(state)
	}
	if id, sha := b.ConsoleSelection(); id != item.ID || sha != p.SHA256 {
		t.Fatal(id, sha)
	}
	b.boot.Store(false)
	uiPage(t, a, false)
	if id, _ := b.ConsoleSelection(); id != "" {
		t.Fatal(id)
	}
}

func TestConsoleUICache(t *testing.T) {
	b, a, z := consoleFixture(t)
	installConsole(t, b.Host, 1, 0)
	uiCall(t, a, uiAPI+"/trial", map[string]string{"id": "tiny-ui", "password": "test-password-123"}, 200)
	for _, url := range []string{"/", "/clients", "/sw.js"} {
		res, _, _ := a.do("GET", url, nil, false)
		if res.Header.Get("Cache-Control") != "no-store" {
			t.Fatal(url, res.Header)
		}
	}
	res, _, _ := a.do("GET", "/assets/app.js", nil, false)
	if res.Header.Get("Cache-Control") != "private, max-age=31536000, immutable" || strings.Contains(strings.Join(res.Header.Values("Vary"), ","), "Cookie") {
		t.Fatal(res.Header)
	}
	res, _, raw := a.do("GET", "/icon.svg", nil, false)
	tag := res.Header.Get("ETag")
	if tag != `"`+rpkg.Digest(raw)+`"` || res.Header.Get("Cache-Control") != "no-cache" {
		t.Fatal(res.Header)
	}
	check := func(c *client, status int) {
		t.Helper()
		req, err := http.NewRequest("GET", c.ts.URL+"/icon.svg", nil)
		if err != nil {
			t.Fatal(err)
		}
		for _, ck := range c.jar {
			req.AddCookie(ck)
		}
		req.Header.Set("If-None-Match", tag)
		resp, err := c.hc.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != status || (status == 304 && resp.Header.Get("ETag") != tag) {
			t.Fatal(resp.StatusCode, resp.Header)
		}
	}
	check(a, 304)
	check(z, 200)
	installConsole(t, b.Host, 2, 0)
	check(a, 200)
	uiCall(t, a, uiAPI+"/trial", map[string]string{"id": "tiny-ui", "password": "test-password-123"}, 200)
	check(a, 200)
}

func TestConsoleUIPreviousTrialFailure(t *testing.T) {
	b, a, z := consoleFixture(t)
	installConsole(t, b.Host, 1, 0)
	old, _ := b.Host.ConsolePage("tiny-ui")
	if err := b.SetConsoleSelection(old.ID, old.SHA256); err != nil {
		t.Fatal(err)
	}
	installConsole(t, b.Host, 2, 0)
	uiCall(t, a, uiAPI+"/trial", map[string]string{"id": "tiny-ui", "password": "test-password-123"}, 200)
	expect := func(c *client, rev string) {
		t.Helper()
		_, _, raw := c.do("GET", "/", nil, false)
		if !bytes.Contains(raw, []byte("tiny-ui@1.0.0+"+rev)) {
			t.Fatalf("missing revision %s: %.80s", rev, raw)
		}
	}
	expect(a, "2")
	expect(z, "1")
	current, _ := b.Host.ConsolePage(old.ID)
	if err := os.WriteFile(filepath.Join(current.Directory, "index.html"), []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	expect(a, "1")
	expect(z, "1")
	if _, _, err := b.Host.ClearRollback(old.ID); err != nil {
		t.Fatal(err)
	}
	uiPage(t, a, false)
}

func TestConsoleUISignedUpgrade(t *testing.T) {
	b, a, z := consoleFixture(t)
	_, key, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	installConsole(t, b.Host, 1, 0, key)
	body := map[string]string{"id": "tiny-ui"}
	uiCall(t, a, uiAPI+"/trial", body, 401)
	old, _ := b.Host.ConsolePage("tiny-ui")
	if err := b.SetConsoleSelection(old.ID, old.SHA256); err != nil {
		t.Fatal(err)
	}
	installConsole(t, b.Host, 2, 0, key)
	state := uiCall(t, a, uiAPI, nil, 200)
	if state["options"].([]any)[0].(map[string]any)["needs_password"] != false {
		t.Fatal(state)
	}
	uiCall(t, a, uiAPI+"/trial", body, 200)
	token := uiCall(t, a, uiAPI, nil, 200)["trial"].(map[string]any)["token"]
	uiCall(t, a, uiAPI+"/confirm", map[string]any{"token": token}, 200)
	state = uiCall(t, z, uiAPI, nil, 200)
	if state["active"].(map[string]any)["revision"] != float64(2) || state["options"].([]any)[0].(map[string]any)["confirmed"] != true {
		t.Fatal(state)
	}
	_, other, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	installConsole(t, b.Host, 3, 0, other)
	uiCall(t, a, uiAPI+"/trial", body, 401)
}

func TestConsoleUIRescue(t *testing.T) {
	_, a, _ := consoleFixture(t)
	res, _, html := a.do("GET", "/ui/rescue", nil, false)
	if res.StatusCode != 302 {
		t.Fatal(res.StatusCode)
	}
	_, _, html = a.do("GET", "/", nil, false)
	if !bytes.Contains(html, []byte("路由器救援页")) || bytes.Contains(bytes.ToLower(html), []byte("zteplus")) {
		t.Fatal("unexpected recovery page")
	}
	if res, _, _ := a.do("POST", "/api/v1/plugins/disable-all", map[string]any{}, false); res.StatusCode != 403 {
		t.Fatal(res.StatusCode)
	}
	uiCall(t, a, "/api/v1/plugins/disable-all", map[string]any{}, 200)
	if uiCall(t, a, "/api/v1/rpkg", nil, 200)["disabled"] != true {
		t.Fatal("the page must be able to offer enabling plugins again")
	}
	uiCall(t, a, "/api/v1/plugins/recover", map[string]any{}, 200)
	if uiCall(t, a, "/api/v1/rpkg", nil, 200)["disabled"] != nil {
		t.Fatal("still disabled")
	}
}
