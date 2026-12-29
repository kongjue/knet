package server_test

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"zteplus/internal/auth"
	"zteplus/internal/devmock"
	"zteplus/internal/rpkg"
	"zteplus/internal/rpkghost"
	"zteplus/internal/server"
)

// The update page checks a package before installing it. Our own signed
// packages come without a key file; the check must use the same key as the
// install, or the dialog warns about a signature the install then accepts.
func TestRPKGInspectUsesOwnKeyLikeInstall(t *testing.T) {
	be, err := devmock.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(be.Close)
	hash, _ := auth.HashPassword("test-password-123")
	_ = be.SetPasswordHash(hash)
	host, err := rpkghost.New(rpkghost.Options{
		Root:          filepath.Join(t.TempDir(), "plugins"),
		Runtime:       filepath.Join(t.TempDir(), "run"),
		Floor:         1024,
		Free:          func(string) (int64, error) { return 50 << 20, nil },
		DisableCgroup: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = host.StopAll(context.Background()) })

	pkg, pubStr := buildDemoRPKG(t, true)
	own, err := rpkg.ParsePublicKey(pubStr)
	if err != nil {
		t.Fatal(err)
	}
	router := &devmock.SignedRouter{Backend: be, Host: host, PackageKey: func(_ context.Context, _ io.ReaderAt, _ int64, k ed25519.PublicKey) ed25519.PublicKey {
		if len(k) != 0 {
			return k
		}
		return own
	}}
	ts := httptest.NewServer(server.New(router, server.Config{SessionTTL: 0, DevMock: true}).Handler())
	t.Cleanup(ts.Close)
	c := newClient(t, ts)
	c.login()

	resp, data := inspectUpload(t, ts, c, pkg)
	var rep rpkg.Report
	if resp.StatusCode != http.StatusOK || json.Unmarshal(data, &rep) != nil {
		t.Fatalf("inspect=%d %s", resp.StatusCode, data)
	}
	if rep.SignatureStatus != rpkg.SigVerified || len(rep.Warnings) != 0 {
		t.Fatalf("own package should check as verified without warnings, got %q %v", rep.SignatureStatus, rep.Warnings)
	}
}

// A damaged file gets a plain message on both the update page and the rescue page.
func TestRPKGInspectDamagedPackageMessage(t *testing.T) {
	be, err := devmock.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(be.Close)
	hash, _ := auth.HashPassword("test-password-123")
	_ = be.SetPasswordHash(hash)
	host, err := rpkghost.New(rpkghost.Options{
		Root:          filepath.Join(t.TempDir(), "plugins"),
		Runtime:       filepath.Join(t.TempDir(), "run"),
		Floor:         1024,
		Free:          func(string) (int64, error) { return 50 << 20, nil },
		DisableCgroup: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = host.StopAll(context.Background()) })
	ts := httptest.NewServer(server.New(&devmock.SignedRouter{Backend: be, Host: host}, server.Config{SessionTTL: 0, DevMock: true}).Handler())
	t.Cleanup(ts.Close)
	c := newClient(t, ts)
	c.login()

	pkg, _ := buildDemoRPKG(t, false)
	resp, data := inspectUpload(t, ts, c, pkg[:len(pkg)/2])
	var out struct{ Error, Message string }
	_ = json.Unmarshal(data, &out)
	if resp.StatusCode != http.StatusBadRequest || out.Error != "inspect_failed" || !strings.HasPrefix(out.Message, "安装包已损坏或不完整，请重新下载（") {
		t.Fatalf("inspect=%d %s", resp.StatusCode, data)
	}
}

func inspectUpload(t *testing.T, ts *httptest.Server, c *client, pkg []byte) (*http.Response, []byte) {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("package", "demo-app.kpkg")
	_, _ = fw.Write(pkg)
	_ = mw.Close()
	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/v1/rpkg/inspect", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set(auth.CSRFHeader, c.csrf)
	for _, ck := range c.jar {
		req.AddCookie(ck)
	}
	resp, err := c.hc.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	return resp, data
}
