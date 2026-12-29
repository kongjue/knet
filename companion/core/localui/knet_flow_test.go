package localui

import (
	"encoding/json"
	"net/http"
	"os/exec"
	"strings"
	"testing"
)

// Without our own release source, online install, update check and tool
// self-update must be refused by the backend, not only hidden in the UI.
func TestKNetOnlineSourceOffBackendRejectsOnlineActions(t *testing.T) {
	withoutReleaseSource(t)
	srv := newTestServer(t)
	h := srv.routes()
	hdr := map[string]string{"X-ZTEPlus-Token": "test-token-0123456789abcdef", "Content-Type": "application/json"}

	decode := func(t *testing.T, body string) map[string]any {
		t.Helper()
		var m map[string]any
		if err := json.Unmarshal([]byte(body), &m); err != nil {
			t.Fatalf("bad json %q: %v", body, err)
		}
		return m
	}

	rec := do(t, h, http.MethodPost, "/api/install", strings.NewReader(`{"config_mode":"auto"}`), hdr)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("online install: status %d, want 403: %s", rec.Code, rec.Body.String())
	}
	if m := decode(t, rec.Body.String()); m["error_code"] != onlineOffCode || m["ok"] != false {
		t.Fatalf("online install response = %v", m)
	}
	if srv.isRunning() {
		t.Fatal("online install started a workflow without a release source")
	}

	rec = do(t, h, http.MethodGet, "/api/updates/check", nil, hdr)
	if m := decode(t, rec.Body.String()); m["ok"] != false || m["status"] != onlineOffStatus || m["code"] != onlineOffCode {
		t.Fatalf("update check response = %v", m)
	}

	rec = do(t, h, http.MethodPost, "/api/updates/self-update", strings.NewReader(`{}`), hdr)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("self-update: status %d, want 403: %s", rec.Code, rec.Body.String())
	}
	if m := decode(t, rec.Body.String()); m["error_code"] != onlineOffCode {
		t.Fatalf("self-update response = %v", m)
	}

	rec = do(t, h, http.MethodGet, "/api/status", nil, hdr)
	if m := decode(t, rec.Body.String()); m["online_updates"] != false {
		t.Fatalf("status must report online_updates=false, got %v", m["online_updates"])
	}
}

// The three-step flow: no install without a valid backup, the unsupported
// and unverified model prompts, and the advanced area still reaching the
// original APIs. Runs app.js against the real index.html with a fake DOM.
func TestKNetFlowUI(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node unavailable")
	}
	if out, err := exec.Command(node, "testdata/knet_flow.js").CombinedOutput(); err != nil {
		t.Fatalf("knet flow UI: %v\n%s", err, out)
	}
}
