package server_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"zteplus/internal/rpkg"
	"zteplus/internal/server"
)

type brokenSnapshots struct {
	*consoleMock
	fail bool
}

func (b *brokenSnapshots) CreateSnapshot(ctx context.Context, req server.SnapshotCreateRequest) (server.ConfigSnapshot, error) {
	if b.fail {
		return server.ConfigSnapshot{}, errors.New("disk full")
	}
	return b.consoleMock.CreateSnapshot(ctx, req)
}

func TestSnapshotBeforeChanges(t *testing.T) {
	mock, _, _ := consoleFixture(t)
	installConsole(t, mock.Host, 1, 0)
	be := &brokenSnapshots{consoleMock: mock}
	ts := httptest.NewServer(server.New(be, server.Config{MaxFailures: 3}).Handler())
	t.Cleanup(ts.Close)
	c := newClient(t, ts)
	c.login()

	upload := func(path, field, name string, data []byte) *http.Response {
		t.Helper()
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		part, _ := mw.CreateFormFile(field, name)
		_, _ = part.Write(data)
		_ = mw.Close()
		req, _ := http.NewRequest(http.MethodPost, ts.URL+path, &body)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		req.Header.Set("X-CSRF-Token", c.csrf)
		for _, ck := range c.jar {
			req.AddCookie(ck)
		}
		resp, err := c.hc.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return resp
	}
	post := func(path string, body any) *http.Response {
		t.Helper()
		resp, _, raw := c.do(http.MethodPost, path, body, true)
		resp.Body = io.NopCloser(bytes.NewReader(raw))
		return resp
	}
	pkg := consolePackage(t, 2)
	steps := []struct {
		reason string
		call   func(query string) *http.Response
	}{
		{server.SnapshotBeforeUpdate, func(q string) *http.Response {
			_, out, raw := c.doMultipart("/api/v1/system/update/preview", nil, "package", "zteplus.xz", []byte("fake"))
			token, _ := out["confirm"].(string)
			if checks, _ := out["checks"].([]any); token == "" || len(checks) == 0 {
				t.Fatalf("preview: %s", raw)
			}
			return post("/api/v1/system/update/apply"+q, map[string]any{"confirm": token})
		}},
		{server.SnapshotBeforeConsole, func(q string) *http.Response {
			return post("/api/v1/console-ui/trial"+q, map[string]any{"id": "tiny-ui", "password": "test-password-123"})
		}},
		{server.SnapshotBeforePlugin, func(q string) *http.Response {
			return upload("/api/v1/rpkg/install"+q, "package", "tiny.rpkg", pkg)
		}},
	}
	for _, s := range steps {
		be.fail = true
		resp := s.call("")
		raw, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != http.StatusConflict || !strings.Contains(string(raw), "pre_snapshot_failed") || !strings.Contains(string(raw), "disk full") {
			t.Fatalf("%s without a backup: %d %s", s.reason, resp.StatusCode, raw)
		}
		if page, _ := mock.Host.ConsolePage("tiny-ui"); page.Revision != 1 || be.UpdatePending() != (s.reason != server.SnapshotBeforeUpdate) {
			t.Fatalf("%s changed something although the backup failed", s.reason)
		}
		if resp = s.call("?snapshot=maybe"); resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("%s: unknown option = %d", s.reason, resp.StatusCode)
		}
		if resp = s.call("?snapshot=skip"); resp.StatusCode != http.StatusOK || resp.Header.Get("X-Pre-Snapshot") != "skipped" {
			raw, _ = io.ReadAll(resp.Body)
			t.Fatalf("%s skipping the backup: %d %s", s.reason, resp.StatusCode, raw)
		}
		be.fail = false
		resp = s.call("")
		id := resp.Header.Get("X-Pre-Snapshot")
		list, err := be.ListSnapshots()
		found := false
		for _, snap := range list.Snapshots {
			found = found || (snap.ID == id && snap.Reason == s.reason && snap.Note != "")
		}
		if err != nil || resp.StatusCode != http.StatusOK || !found {
			t.Fatalf("%s: %d, snapshot %q missing: %+v %v", s.reason, resp.StatusCode, id, list.Snapshots, err)
		}
	}

	resp := upload("/api/v1/rpkg/inspect", "package", "tiny.rpkg", pkg)
	if raw, _ := io.ReadAll(resp.Body); resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"checks":[{"id":"arch"`) {
		t.Fatalf("inspect: %d %s", resp.StatusCode, raw)
	}
	// Clients cannot claim to be one of our own snapshots.
	if resp := post("/api/v1/system/snapshots", map[string]any{"reason": server.SnapshotBeforeUpdate}); resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("reason accepted from a client: %d", resp.StatusCode)
	}
}

func consolePackage(t *testing.T, revision int) []byte {
	t.Helper()
	dir := t.TempDir()
	for name, data := range map[string]string{
		"manifest.json":   fmt.Sprintf(`{"format":1,"id":"tiny-ui","name":"Tiny","version":"1.0.0","revision":%d,"arch":"any","kind":"page","web_ui":{"static_dir":"site"},"console":{"contract_major":1,"min_minor":0}}`, revision),
		"site/index.html": "tiny",
	} {
		p := filepath.Join(dir, name)
		if err := errors.Join(os.MkdirAll(filepath.Dir(p), 0o700), os.WriteFile(p, []byte(data), 0o600)); err != nil {
			t.Fatal(err)
		}
	}
	var b bytes.Buffer
	if _, err := rpkg.Pack(t.Context(), dir, &b, rpkg.PackOptions{}); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}
