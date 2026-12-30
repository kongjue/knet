package server_test

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"zteplus/internal/devmock"
	"zteplus/internal/rpkg"
	"zteplus/internal/rpkghost"
	"zteplus/internal/server"
)

type testClock struct {
	mu  sync.Mutex
	now time.Time
}

func newTestClock() *testClock {
	return &testClock{now: time.Date(2026, 12, 30, 14, 0, 0, 0, time.UTC)}
}

func (tc *testClock) Now() time.Time {
	tc.mu.Lock()
	defer tc.mu.Unlock()
	return tc.now
}

func (tc *testClock) Advance(d time.Duration) {
	tc.mu.Lock()
	tc.now = tc.now.Add(d)
	tc.mu.Unlock()
}

type mcpConsoleMock struct {
	*consoleMock
	failSelection atomic.Bool
}

func (b *mcpConsoleMock) SetConsoleSelection(id, sha string) error {
	if b.failSelection.Load() {
		return os.ErrPermission
	}
	return b.consoleMock.SetConsoleSelection(id, sha)
}

func consoleMCPFixture(t *testing.T) (*mcpConsoleMock, *testClock, *client, *httptest.Server) {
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
	host, err := rpkghost.New(rpkghost.Options{
		Root:    root,
		Runtime: t.TempDir(),
		Free:    func(string) (int64, error) { return 128 << 20, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { host.Close() })
	b := &mcpConsoleMock{consoleMock: &consoleMock{root: root, SignedRouter: &devmock.SignedRouter{Backend: be, Host: host}}}
	clk := newTestClock()
	ts := httptest.NewServer(server.New(b, server.Config{
		MaxFailures:  3,
		ConsoleClock: clk.Now,
	}).Handler())
	t.Cleanup(ts.Close)
	c := newClient(t, ts)
	c.login()
	return b, clk, c, ts
}

func enableConsoleUpdateMCP(t *testing.T, c *client, allowWrite, allowUpdate bool) string {
	t.Helper()
	resp, out, raw := c.do(http.MethodPatch, "/api/v1/ai", map[string]any{
		"enabled":      true,
		"allow_write":  allowWrite,
		"allow_update": allowUpdate,
	}, true)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("PATCH /api/v1/ai = %d: %s", resp.StatusCode, raw)
	}
	tok, _ := out["token"].(string)
	if tok == "" {
		t.Fatalf("missing AI token: %s", raw)
	}
	return tok
}

func getRootBody(t *testing.T, ts *httptest.Server) string {
	t.Helper()
	resp, err := http.Get(ts.URL + "/")
	if err != nil {
		t.Fatalf("GET /: %v", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET / = %d: %s", resp.StatusCode, body)
	}
	return string(body)
}

func installNonConsolePlugin(t *testing.T, m *rpkghost.Manager, priv ed25519.PrivateKey) {
	t.Helper()
	dir := t.TempDir()
	for file, data := range map[string]string{
		"manifest.json":   `{"format":1,"id":"plain-page","name":"Plain Page","version":"1.0.0","revision":1,"arch":"any","kind":"page","web_ui":{"static_dir":"site"}}`,
		"site/index.html": `<h1>Plain</h1>`,
	} {
		p := filepath.Join(dir, file)
		if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	var buf bytes.Buffer
	pub := priv.Public().(ed25519.PublicKey)
	if _, err := rpkg.Pack(t.Context(), dir, &buf, rpkg.PackOptions{PrivateKey: priv}); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Install(t.Context(), bytes.NewReader(buf.Bytes()), int64(buf.Len()), pub, "", 0); err != nil {
		t.Fatal(err)
	}
}

func TestConsoleMCPAuthAndPermissionGates(t *testing.T) {
	b, _, c, ts := consoleMCPFixture(t)
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	installConsole(t, b.Host, 1, 0, priv)
	// Confirm v1 via panel (with password), then stage v2 (same verified publisher).
	uiCall(t, c, uiAPI+"/trial", map[string]any{"id": "tiny-ui", "password": "test-password-123"}, 200)
	st := uiCall(t, c, uiAPI, nil, 200)
	uiCall(t, c, uiAPI+"/confirm", map[string]any{"token": st["trial"].(map[string]any)["token"]}, 200)
	installConsole(t, b.Host, 2, 0, priv)

	// 1. AI disabled -> 403 on /api/v1/mcp.
	resp, _ := mcpHTTPDo(t, ts, http.MethodPost, "/api/v1/mcp", "any-token", "", map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("disabled MCP status = %d, want 403", resp.StatusCode)
	}

	// 2. Enabled read-only -> invalid bearer returns 401; valid bearer blocks all 3 console write tools.
	tok := enableConsoleUpdateMCP(t, c, false, false)
	resp, _ = mcpHTTPDo(t, ts, http.MethodPost, "/api/v1/mcp", "wrong-token", "", map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong bearer status = %d, want 401", resp.StatusCode)
	}
	for _, tool := range []string{"console_trial_start", "console_trial_confirm", "console_rollback"} {
		_, _, isErr, raw := mcpCallTool(t, ts, tok, tool, map[string]any{"id": "tiny-ui"})
		if !isErr || !strings.Contains(string(raw), "只读") {
			t.Fatalf("%s in read-only mode not blocked: %s", tool, raw)
		}
	}

	// 3. allow_write=true, allow_update=false -> still blocked by allow_update gate!
	tok = enableConsoleUpdateMCP(t, c, true, false)
	names := toolNames(t, ts, tok)
	for _, tool := range []string{"console_trial_start", "console_trial_confirm", "console_rollback"} {
		if names[tool] {
			t.Fatalf("%s listed without allow_update", tool)
		}
		_, _, isErr, raw := mcpCallTool(t, ts, tok, tool, map[string]any{"id": "tiny-ui"})
		if !isErr || !strings.Contains(string(raw), "更新权限未开启") {
			t.Fatalf("%s without allow_update not blocked: %s", tool, raw)
		}
	}

	// 4. allow_write=false, allow_update=true -> still blocked by read-only gate!
	tok = enableConsoleUpdateMCP(t, c, false, true)
	for _, tool := range []string{"console_trial_start", "console_trial_confirm", "console_rollback"} {
		_, _, isErr, raw := mcpCallTool(t, ts, tok, tool, map[string]any{"id": "tiny-ui"})
		if !isErr || !strings.Contains(string(raw), "只读") {
			t.Fatalf("%s in ro+allow_update not blocked: %s", tool, raw)
		}
	}

	// 5. Per-tool disable blocks even when allow_write + allow_update are both on.
	tok = enableConsoleUpdateMCP(t, c, true, true)
	disResp, _, disRaw := c.do(http.MethodPatch, "/api/v1/ai", map[string]any{"disabled_tools": []string{"console_trial_start"}}, true)
	if disResp.StatusCode != http.StatusOK {
		t.Fatalf("disable tool: %s", disRaw)
	}
	_, _, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui"})
	if !isErr || !strings.Contains(string(raw), "被关闭") {
		t.Fatalf("disabled console_trial_start not blocked: %s", raw)
	}
}

func TestConsoleMCPInvalidStatesAndSecurityBoundaries(t *testing.T) {
	b, _, c, ts := consoleMCPFixture(t)
	_, privA, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	_, privB, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tok := enableConsoleUpdateMCP(t, c, true, true)

	// 1. Rejects password, URL, file, or unknown arguments.
	for _, badArgs := range []map[string]any{
		{"id": "tiny-ui", "password": "test-password-123"},
		{"id": "tiny-ui", "url": "https://evil.invalid/pkg.kpkg"},
		{"id": "tiny-ui", "file": "/tmp/a.kpkg"},
	} {
		_, _, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_start", badArgs)
		if !isErr {
			t.Fatalf("console_trial_start accepted forbidden args %v: %s", badArgs, raw)
		}
	}

	// 2. First-time activation from rescue page (needs_password=true) MUST be refused by MCP.
	installConsole(t, b.Host, 1, 0, privA)
	_, payload, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui", "dry_run": false})
	if !isErr || payload["error"] != "password_required" {
		t.Fatalf("first-time activation should return password_required, got: %s", raw)
	}

	// Confirm v1 as user in panel, then test publisher change & unsigned & incompatible rejections.
	uiCall(t, c, uiAPI+"/trial", map[string]any{"id": "tiny-ui", "password": "test-password-123"}, 200)
	st := uiCall(t, c, uiAPI, nil, 200)
	uiCall(t, c, uiAPI+"/confirm", map[string]any{"token": st["trial"].(map[string]any)["token"]}, 200)

	// 3. Different publisher -> password_required!
	installConsole(t, b.Host, 2, 0, privB)
	_, payload, isErr, raw = mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui", "dry_run": false})
	if !isErr || payload["error"] != "password_required" {
		t.Fatalf("publisher switch should return password_required, got: %s", raw)
	}

	// 4. Unsigned package -> bad_signature!
	installConsole(t, b.Host, 3, 0)
	_, payload, isErr, raw = mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui", "dry_run": false})
	if !isErr || payload["error"] != "bad_signature" {
		t.Fatalf("unsigned package should return bad_signature, got: %s", raw)
	}

	// 5. Incompatible contract minor -> incompatible!
	installConsole(t, b.Host, 4, 99, privA)
	_, payload, isErr, raw = mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui", "dry_run": false})
	if !isErr || payload["error"] != "incompatible" {
		t.Fatalf("incompatible package should return incompatible, got: %s", raw)
	}

	// 6. Re-install valid same-publisher v5, then verify safe_mode & boot/starting rejection.
	installConsole(t, b.Host, 5, 0, privA)
	b.safe.Store(true)
	_, payload, isErr, raw = mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui"})
	if !isErr || payload["error"] != "safe_mode" {
		t.Fatalf("safe_mode should block trial start: %s", raw)
	}
	b.safe.Store(false)

	b.boot.Store(true)
	_, payload, isErr, raw = mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui"})
	if !isErr || payload["error"] != "starting" {
		t.Fatalf("boot starting should block trial start: %s", raw)
	}
	b.boot.Store(false)

	// 7. Confirming with no active trial returns no_active_trial.
	_, payload, isErr, raw = mcpCallTool(t, ts, tok, "console_trial_confirm", map[string]any{"token": "nonexistent", "dry_run": false})
	if !isErr || payload["error"] != "no_active_trial" {
		t.Fatalf("confirm without active trial should fail: %s", raw)
	}
}

func TestConsoleMCPTrialLifecycleIdempotencyExpiryAndRollback(t *testing.T) {
	b, clk, c, ts := consoleMCPFixture(t)
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	// Install & user-confirm v1, install non-console plugin, then upgrade to v2 (same verified publisher).
	installConsole(t, b.Host, 1, 0, priv)
	uiCall(t, c, uiAPI+"/trial", map[string]any{"id": "tiny-ui", "password": "test-password-123"}, 200)
	st := uiCall(t, c, uiAPI, nil, 200)
	uiCall(t, c, uiAPI+"/confirm", map[string]any{"token": st["trial"].(map[string]any)["token"]}, 200)
	installNonConsolePlugin(t, b.Host, priv)
	installConsole(t, b.Host, 2, 0, priv)

	tok := enableConsoleUpdateMCP(t, c, true, true)

	// 1. console_status shows active=rev1, rollback_available for tiny-ui (rev1), and no mcp_trial yet.
	_, statusOut, isErr, raw := mcpCallTool(t, ts, tok, "console_status", nil)
	if isErr {
		t.Fatalf("console_status: %s", raw)
	}
	if statusOut["mcp_trial"] != nil {
		t.Fatalf("unexpected mcp_trial before start: %s", raw)
	}
	rbMap, _ := statusOut["rollback_available"].(map[string]any)
	if rbMap == nil || rbMap["tiny-ui"] == nil {
		t.Fatalf("expected rollback_available for tiny-ui: %s", raw)
	}

	// 2. console_trial_start default dry_run=true previews without starting a trial.
	_, previewOut, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui"})
	if isErr || previewOut["dry_run"] != true {
		t.Fatalf("console_trial_start dry_run: %s", raw)
	}
	_, statusOut, _, _ = mcpCallTool(t, ts, tok, "console_status", nil)
	if statusOut["mcp_trial"] != nil {
		t.Fatalf("dry_run mutated trial state: %+v", statusOut)
	}

	// 3. Start trial (dry_run=false) -> returns token; global browsers STILL serve rev1!
	_, startOut, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui", "dry_run": false})
	if isErr || startOut["dry_run"] != false {
		t.Fatalf("console_trial_start apply: %s", raw)
	}
	trialObj := startOut["trial"].(map[string]any)
	trialTok := trialObj["token"].(string)
	firstExp := int64(trialObj["expires_at"].(float64))
	if trialTok == "" || firstExp <= clk.Now().Unix() {
		t.Fatalf("invalid trial payload: %+v", trialObj)
	}
	if body := getRootBody(t, ts); !strings.Contains(body, "tiny-ui@1.0.0+1") {
		t.Fatalf("global browser switched before confirm! body=%s", body)
	}

	// 4. console_status exposes mcp_trial metadata WITHOUT leaking secret token.
	_, statusOut, isErr, raw = mcpCallTool(t, ts, tok, "console_status", nil)
	if isErr || statusOut["mcp_trial"] == nil || strings.Contains(string(raw), trialTok) {
		t.Fatalf("console_status missing mcp_trial or leaked token: %s", raw)
	}

	// 5. Duplicate console_trial_start(dry_run=false) is idempotent and does NOT extend deadline.
	clk.Advance(30 * time.Second)
	_, dupStart, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui", "dry_run": false})
	if isErr || dupStart["idempotent"] != true {
		t.Fatalf("duplicate trial_start should be idempotent: %s", raw)
	}
	dupTrial := dupStart["trial"].(map[string]any)
	if dupTrial["token"] != trialTok || int64(dupTrial["expires_at"].(float64)) != firstExp {
		t.Fatalf("duplicate trial_start rotated token or extended deadline: %+v vs exp=%d", dupTrial, firstExp)
	}

	// 6. Wrong confirm token rejected; trial remains active.
	_, badConf, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_confirm", map[string]any{"token": "wrong-tok", "dry_run": false})
	if !isErr || badConf["error"] != "invalid_token" {
		t.Fatalf("wrong confirm token should return invalid_token: %s", raw)
	}

	// 7. Advance clock past 120s -> trial expires automatically!
	clk.Advance(95 * time.Second)
	_, expConf, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_confirm", map[string]any{"token": trialTok, "dry_run": false})
	if !isErr || expConf["error"] != "trial_expired" {
		t.Fatalf("expired trial should return trial_expired: %s", raw)
	}
	if body := getRootBody(t, ts); !strings.Contains(body, "tiny-ui@1.0.0+1") {
		t.Fatalf("global browser did not stay on rev1 after expiry: %s", body)
	}

	// 8. Start a fresh trial, then cancel it with console_rollback(mode="trial_cancel").
	_, start2, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui", "dry_run": false})
	if isErr {
		t.Fatalf("second trial_start: %s", raw)
	}
	tok2 := start2["trial"].(map[string]any)["token"].(string)
	_, cancelPreview, isErr, raw := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"mode": "trial_cancel"})
	if isErr || cancelPreview["dry_run"] != true || cancelPreview["action"] != "trial_cancel" {
		t.Fatalf("trial_cancel dry_run: %s", raw)
	}
	_, cancelDone, isErr, raw := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"mode": "trial_cancel", "dry_run": false})
	if isErr || cancelDone["action"] != "trial_cancel" {
		t.Fatalf("trial_cancel apply: %s", raw)
	}
	// Repeating trial_cancel fails cleanly with no_active_trial; old token cannot confirm.
	_, noTrial, isErr, raw := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"mode": "trial_cancel", "dry_run": false})
	if !isErr || noTrial["error"] != "no_active_trial" {
		t.Fatalf("second trial_cancel should fail: %s", raw)
	}
	_, _, isErr, raw = mcpCallTool(t, ts, tok, "console_trial_confirm", map[string]any{"token": tok2, "dry_run": false})
	if !isErr {
		t.Fatalf("canceled trial token should fail confirm: %s", raw)
	}

	// 9. Start trial #3 -> dry_run confirm -> real confirm -> idempotent duplicate confirm!
	_, start3, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui", "dry_run": false})
	if isErr {
		t.Fatalf("third trial_start: %s", raw)
	}
	tok3 := start3["trial"].(map[string]any)["token"].(string)
	_, confPreview, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_confirm", map[string]any{"token": tok3})
	if isErr || confPreview["dry_run"] != true {
		t.Fatalf("confirm dry_run: %s", raw)
	}
	if body := getRootBody(t, ts); !strings.Contains(body, "tiny-ui@1.0.0+1") {
		t.Fatalf("confirm dry_run switched global browser: %s", body)
	}
	_, confDone, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_confirm", map[string]any{"token": tok3, "dry_run": false})
	if isErr || confDone["confirmed"] != true {
		t.Fatalf("confirm apply: %s", raw)
	}
	if body := getRootBody(t, ts); !strings.Contains(body, "tiny-ui@1.0.0+2") {
		t.Fatalf("global browser did not switch to rev2 after confirm: %s", body)
	}
	// Duplicate confirm replay with same token is idempotent.
	_, confDup, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_confirm", map[string]any{"token": tok3, "dry_run": false})
	if isErr || confDup["idempotent"] != true || confDup["already_confirmed"] != true {
		t.Fatalf("duplicate confirm should be idempotent: %s", raw)
	}
	clk.Advance(120 * time.Second)
	if _, _, failed, _ := mcpCallTool(t, ts, tok, "console_trial_confirm", map[string]any{"token": tok3, "dry_run": false}); !failed {
		t.Fatal("expired confirm replay acknowledged")
	}
	// Starting trial for already-active rev2 returns already_active with no mutation.
	_, alreadyAct, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui", "dry_run": false})
	if isErr || alreadyAct["already_active"] != true {
		t.Fatalf("trial_start on already active rev2: %s", raw)
	}

	// 10. Package rollback: reject non-console plugin & invalid mode, preview, then roll back rev2 -> rev1!
	_, nonConsole, isErr, raw := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"id": "plain-page", "mode": "package_rollback", "dry_run": false})
	if !isErr || nonConsole["error"] != "not_console_package" {
		t.Fatalf("rollback of non-console plugin should fail: %s", raw)
	}
	_, badMode, isErr, raw := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"mode": "bogus"})
	if !isErr || badMode["error"] != "invalid_mode" {
		t.Fatalf("invalid rollback mode should fail: %s", raw)
	}
	_, rbPreview, isErr, raw := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"id": "tiny-ui"})
	if isErr || rbPreview["dry_run"] != true || rbPreview["action"] != "package_rollback" {
		t.Fatalf("package_rollback dry_run: %s", raw)
	}
	if body := getRootBody(t, ts); !strings.Contains(body, "tiny-ui@1.0.0+2") {
		t.Fatalf("package_rollback dry_run mutated active UI: %s", body)
	}
	if _, out, failed, _ := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"id": "tiny-ui", "dry_run": false}); !failed || out["error"] != "explicit_mode_required" {
		t.Fatal("ambiguous retry must not roll back package")
	}
	manifest := filepath.Join(b.root, "tiny-ui", "pkg.prev", "manifest.json")
	original, err := os.ReadFile(manifest)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(manifest, append(original, ' '), 0600); err != nil {
		t.Fatal(err)
	}
	if _, out, failed, _ := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"mode": "package_rollback"}); !failed || out["error"] != "damaged" {
		t.Fatal("cached previous package bypassed preflight integrity check")
	}
	if err := os.WriteFile(manifest, original, 0600); err != nil {
		t.Fatal(err)
	}
	b.failSelection.Store(true)
	if _, _, failed, _ := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"id": "tiny-ui", "mode": "package_rollback", "dry_run": false}); !failed {
		t.Fatal("accepted failed selection write")
	}
	b.failSelection.Store(false)
	if _, why := b.Host.PreviousConsole("tiny-ui"); why != "" || !strings.Contains(getRootBody(t, ts), "tiny-ui@1.0.0+2") {
		t.Fatal("selection failure consumed backup or changed active page")
	}
	// Force a package-stage failure after persisting the selection.
	values := filepath.Join(b.root, "tiny-ui", "values.json.prev")
	if err := os.Rename(values, values+".hold"); err != nil {
		t.Fatal(err)
	}
	if _, out, failed, _ := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"id": "tiny-ui", "mode": "package_rollback", "dry_run": false}); !failed || out["error"] != "rollback_failed" {
		t.Fatal("missing previous values not reported")
	}
	if !strings.Contains(getRootBody(t, ts), "tiny-ui@1.0.0+2") {
		t.Fatal("failed rollback did not restore selection")
	}
	if err := os.Rename(values+".hold", values); err != nil {
		t.Fatal(err)
	}
	_, rbDone, isErr, raw := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"id": "tiny-ui", "mode": "package_rollback", "dry_run": false})
	if isErr || rbDone["action"] != "package_rollback" {
		t.Fatalf("package_rollback apply: %s", raw)
	}
	if body := getRootBody(t, ts); !strings.Contains(body, "tiny-ui@1.0.0+1") {
		t.Fatalf("global browser did not roll back to rev1: %s", body)
	}
	// Second package rollback must fail cleanly with no_rollback_available.
	_, rbAgain, isErr, raw := mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"id": "tiny-ui", "mode": "package_rollback", "dry_run": false})
	if !isErr || rbAgain["error"] != "no_rollback_available" {
		t.Fatalf("second rollback should return no_rollback_available: %s", raw)
	}
}

func TestConsoleMCPTamperedIndexRejectedOnConfirm(t *testing.T) {
	b, _, c, ts := consoleMCPFixture(t)
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	installConsole(t, b.Host, 1, 0, priv)
	uiCall(t, c, uiAPI+"/trial", map[string]any{"id": "tiny-ui", "password": "test-password-123"}, 200)
	st := uiCall(t, c, uiAPI, nil, 200)
	uiCall(t, c, uiAPI+"/confirm", map[string]any{"token": st["trial"].(map[string]any)["token"]}, 200)
	installConsole(t, b.Host, 2, 0, priv)

	tok := enableConsoleUpdateMCP(t, c, true, true)
	_, startOut, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui", "dry_run": false})
	if isErr {
		t.Fatalf("trial_start: %s", raw)
	}
	trialTok := startOut["trial"].(map[string]any)["token"].(string)

	resp, _, _ := c.do(http.MethodPost, "/api/v1/ai/token", nil, true)
	if resp.StatusCode != 200 {
		t.Fatal("rotate failed")
	}
	tok = enableConsoleUpdateMCP(t, c, true, true)
	if _, _, failed, _ := mcpCallTool(t, ts, tok, "console_trial_confirm", map[string]any{"token": trialTok, "dry_run": false}); !failed {
		t.Fatal("new credential inherited old trial")
	}
	_, startOut, isErr, raw = mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": "tiny-ui", "dry_run": false})
	if isErr {
		t.Fatalf("start after rotation: %s", raw)
	}
	trialTok = startOut["trial"].(map[string]any)["token"].(string)
	// Tamper with installed rev2 index.html after trial started -> confirm must reject & revoke trial!
	indexPath := filepath.Join(b.root, "tiny-ui", "pkg", "site", "index.html")
	if err := os.WriteFile(indexPath, []byte(fmt.Sprintf(`<meta name="console-ui" content="tiny-ui@1.0.0+2"><!-- tampered -->`)), 0o600); err != nil {
		t.Fatal(err)
	}
	_, confOut, isErr, raw := mcpCallTool(t, ts, tok, "console_trial_confirm", map[string]any{"token": trialTok, "dry_run": false})
	if !isErr || confOut["error"] != "damaged" {
		t.Fatalf("tampered index.html should fail confirm with damaged: %s", raw)
	}
	if body := getRootBody(t, ts); !strings.Contains(body, "tiny-ui@1.0.0+1") {
		t.Fatalf("global browser must remain on rev1 after tampered confirm: %s", body)
	}
}
