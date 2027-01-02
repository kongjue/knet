package server

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"testing/fstest"

	"zteplus/internal/rpkg"
	"zteplus/internal/rpkghost"
	"zteplus/web"
)

func makeEmbeddedConsoleFS(t *testing.T, ver string) fstest.MapFS {
	t.Helper()
	gz := func(raw []byte) []byte {
		var buf bytes.Buffer
		zw, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = zw.Write(raw)
		if err := zw.Close(); err != nil {
			t.Fatal(err)
		}
		return buf.Bytes()
	}
	hash := func(raw []byte) string {
		s := sha256.Sum256(raw)
		return hex.EncodeToString(s[:])
	}
	index := []byte(`<!doctype html><meta name="console-ui" content="knet-console@` + ver + `+1"><body>EMBEDDED-KNET-CONSOLE</body>`)
	appJS := []byte(`window.__KNET_EMBEDDED__ = true;`)
	indexGZ := gz(index)
	appGZ := gz(appJS)
	meta := web.ConsoleMeta{
		ID:       "knet-console",
		Version:  ver,
		Revision: 1,
		SHA256:   hash(index),
		Files: map[string]web.ConsoleFileMeta{
			"index.html":        {SHA256: hash(index), Size: int64(len(index)), GzipSize: int64(len(indexGZ))},
			"assets/main-1.js": {SHA256: hash(appJS), Size: int64(len(appJS)), GzipSize: int64(len(appGZ))},
		},
	}
	metaBytes, err := json.Marshal(meta)
	if err != nil {
		t.Fatal(err)
	}
	return fstest.MapFS{
		"console-meta.json":    &fstest.MapFile{Data: metaBytes},
		"index.html.gz":        &fstest.MapFile{Data: indexGZ},
		"assets/main-1.js.gz": &fstest.MapFile{Data: appGZ},
	}
}

type embeddedConsoleMockBackend struct {
	systemUpdateTestBackend
	safe bool
}

func (b *embeddedConsoleMockBackend) ConsoleHost() (*rpkghost.Manager, bool) { return nil, b.safe }
func (b *embeddedConsoleMockBackend) ConsoleSelection() (string, string)     { return "", "" }
func (b *embeddedConsoleMockBackend) SetConsoleSelection(string, string) error {
	return nil
}

func TestEmbeddedConsoleServingAndRescueFallback(t *testing.T) {
	cleanup := web.SetConsoleDistForTest(makeEmbeddedConsoleFS(t, "0.9.0-alpha.1"))
	defer cleanup()

	be := &embeddedConsoleMockBackend{}
	s := &Server{be: be}

	// 1. Root serves embedded console immediately with gzip fast-path.
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	s.handleSPA(rec, req)
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("expected gzipped embedded console, got code=%d enc=%q", rec.Code, rec.Header().Get("Content-Encoding"))
	}
	gr, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatalf("gzip decode: %v", err)
	}
	body, _ := io.ReadAll(gr)
	gr.Close()
	if !bytes.Contains(body, []byte("EMBEDDED-KNET-CONSOLE")) {
		t.Fatalf("unexpected root body: %q", body)
	}

	// 2. Non-gzip client receives plain embedded console.
	recPlain := httptest.NewRecorder()
	s.handleSPA(recPlain, httptest.NewRequest(http.MethodGet, "/settings/update", nil))
	if recPlain.Code != http.StatusOK || recPlain.Header().Get("Content-Encoding") != "" || !strings.Contains(recPlain.Body.String(), "EMBEDDED-KNET-CONSOLE") {
		t.Fatalf("expected plain SPA fallback, got code=%d enc=%q", recPlain.Code, recPlain.Header().Get("Content-Encoding"))
	}

	// 3. Rescue cookie forces the 28 KiB built-in rescue page.
	reqRescue := httptest.NewRequest(http.MethodGet, "/", nil)
	reqRescue.AddCookie(&http.Cookie{Name: rescueCookie, Value: "1"})
	recRescue := httptest.NewRecorder()
	s.handleSPA(recRescue, reqRescue)
	if recRescue.Code != http.StatusOK || strings.Contains(recRescue.Body.String(), "EMBEDDED-KNET-CONSOLE") || !strings.Contains(recRescue.Body.String(), "rescue.js") {
		t.Fatalf("expected rescue page under router_rescue=1, got code=%d body=%q", recRescue.Code, recRescue.Body.String())
	}

	// 4. Safe mode forces rescue page even without rescue cookie.
	be.safe = true
	recSafe := httptest.NewRecorder()
	s.handleSPA(recSafe, httptest.NewRequest(http.MethodGet, "/", nil))
	if recSafe.Code != http.StatusOK || strings.Contains(recSafe.Body.String(), "EMBEDDED-KNET-CONSOLE") || !strings.Contains(recSafe.Body.String(), "rescue.js") {
		t.Fatalf("expected rescue page in safe mode, got code=%d", recSafe.Code)
	}
	be.safe = false

	// 5. GET /api/v1/console-ui reports embedded=true; trial returns 409 embedded.
	recAPI := httptest.NewRecorder()
	s.consoleAPI(recAPI, httptest.NewRequest(http.MethodGet, consoleAPI, nil))
	if recAPI.Code != http.StatusOK {
		t.Fatalf("consoleAPI GET failed: %d %s", recAPI.Code, recAPI.Body.String())
	}
	var status map[string]any
	if err := json.Unmarshal(recAPI.Body.Bytes(), &status); err != nil {
		t.Fatal(err)
	}
	if emb, _ := status["embedded"].(bool); !emb {
		t.Fatalf("expected embedded=true in console-ui response: %+v", status)
	}

	recTrial := httptest.NewRecorder()
	s.consoleAPI(recTrial, httptest.NewRequest(http.MethodPost, consoleAPI+"/trial", strings.NewReader(`{"id":"knet-console"}`)))
	if recTrial.Code != http.StatusConflict || !strings.Contains(recTrial.Body.String(), "embedded") {
		t.Fatalf("expected 409 embedded for trial, got %d %s", recTrial.Code, recTrial.Body.String())
	}
}

func TestEmbeddedConsoleSystemUpdateAndMarketFilter(t *testing.T) {
	cleanup := web.SetConsoleDistForTest(makeEmbeddedConsoleFS(t, "0.9.0-alpha.1"))
	defer cleanup()

	pub, priv, err := rpkg.GenerateKeypair()
	if err != nil {
		t.Fatal(err)
	}
	be := &embeddedConsoleMockBackend{
		systemUpdateTestBackend: systemUpdateTestBackend{
			releaseKey: pub,
			updateStatus: UpdateStatus{
				Version:        "2.3.7",
				ProductVersion: "0.9.0-alpha.1",
				CheckState:     "update_available",
				LastCheck: &UpdateCheck{
					HasUpdate:            true,
					Comparison:           1,
					LatestVersion:        "2.3.7",
					LatestProductVersion: "0.9.0",
				},
				Backup: &UpdateBackupInfo{
					Exists:         true,
					ProductVersion: "0.8.4",
				},
			},
			// Even if a legacy external knet-console package exists on disk, embedded mode supersedes it.
			items: []rpkghost.Item{
				{
					ID:                "knet-console",
					Manifest:          rpkg.Manifest{ID: "knet-console", Name: "KNet Console", Version: "0.8.4", Kind: rpkg.KindPage, Console: &rpkg.ConsoleSpec{ContractMajor: 1, MinMinor: 0}},
					MarketRepo:        "kongjue/knet",
					UpdateStatus:      "available",
					LatestVersion:     "0.9.0",
					RollbackAvailable: true,
					PreviousVersion:   "0.8.3",
				},
			},
		},
	}
	s := &Server{be: be}

	// 1. SystemUpdatePlan reports embedded UI, single-package update & single-package rollback.
	plan := s.buildSystemUpdatePlan(httptest.NewRequest(http.MethodGet, "/api/v1/system/update/plan", nil))
	if !plan.UI.Embedded || plan.UI.CurrentVersion != "0.9.0-alpha.1" || plan.UI.HasUpdate {
		t.Fatalf("unexpected embedded UI status: %+v", plan.UI)
	}
	if !slices.Equal(plan.UpdatePlan.Components, []string{"base"}) || plan.UpdatePlan.Staged {
		t.Fatalf("expected single base update plan, got %+v", plan.UpdatePlan)
	}
	if !plan.RollbackPlan.Available || !slices.Equal(plan.RollbackPlan.Components, []string{"base"}) || plan.RollbackPlan.BaseTargetVersion != "0.8.4" {
		t.Fatalf("expected single base rollback plan, got %+v", plan.RollbackPlan)
	}

	// 2. Inspecting standalone knet-console.kpkg on system scope is blocked with clear guidance.
	uiPkg := makeTestKPKG(t, rpkg.Manifest{
		ID:      "knet-console",
		Name:    "KNet Console",
		Version: "0.9.0",
		Kind:    rpkg.KindPage,
		Arch:    rpkg.ArchAny,
		Console: &rpkg.ConsoleSpec{ContractMajor: 1, MinMinor: 0},
		WebUI:   &rpkg.WebUISpec{StaticDir: "site", Path: "/", Mount: "standalone"},
	}, priv)
	w := uploadMultipartPackage(t, s.handleSystemPackageInspect, "/api/v1/system/update/inspect-package?scope=system", "knet-console.kpkg", uiPkg)
	if w.Code != http.StatusOK {
		t.Fatalf("inspect failed: %d %s", w.Code, w.Body.String())
	}
	var inspect SystemPackageInspect
	if err := json.Unmarshal(w.Body.Bytes(), &inspect); err != nil {
		t.Fatal(err)
	}
	if !inspect.Blocked || inspect.Compatible || !slices.ContainsFunc(inspect.Checks, func(c rpkg.Check) bool { return c.ID == "embedded_console" && c.Status == "blocked" }) {
		t.Fatalf("expected standalone console kpkg to be blocked in embedded mode, got %+v", inspect)
	}

	// 3. sortUpdateTargets filters out legacy knet-console / homelab-ui while preserving proxy plugin.
	filtered := sortUpdateTargets([]rpkghost.UpdateTarget{
		{ID: "knet-console", Repo: "kongjue/knet"},
		{ID: "homelab-ui", Repo: "kongjue/knet"},
		{ID: "zteclash", Repo: "kongjue/knet-proxy"},
	})
	if len(filtered) != 1 || filtered[0].ID != "zteclash" {
		t.Fatalf("expected only zteclash target in embedded mode, got %+v", filtered)
	}
}
