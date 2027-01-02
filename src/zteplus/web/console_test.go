package web

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func gzipBytes(t *testing.T, raw []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := zw.Write(raw); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func testConsoleFS(t *testing.T) fs.FS {
	t.Helper()
	indexHTML := []byte(`<!doctype html><meta name="console-ui" content="knet-console@0.9.0-alpha.1+1"><div id="root"></div>`)
	appJS := []byte(`console.log("knet-console");`)
	iconSVG := []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`)

	hash := func(b []byte) string {
		s := sha256.Sum256(b)
		return hex.EncodeToString(s[:])
	}
	indexGZ := gzipBytes(t, indexHTML)
	appGZ := gzipBytes(t, appJS)
	iconGZ := gzipBytes(t, iconSVG)

	meta := ConsoleMeta{
		ID:       "knet-console",
		Version:  "0.9.0-alpha.1",
		Revision: 1,
		SHA256:   hash(indexHTML),
		Files: map[string]ConsoleFileMeta{
			"index.html":        {SHA256: hash(indexHTML), Size: int64(len(indexHTML)), GzipSize: int64(len(indexGZ))},
			"assets/app-123.js": {SHA256: hash(appJS), Size: int64(len(appJS)), GzipSize: int64(len(appGZ))},
			"favicon.svg":       {SHA256: hash(iconSVG), Size: int64(len(iconSVG)), GzipSize: int64(len(iconGZ))},
		},
	}
	metaJSON, err := json.Marshal(meta)
	if err != nil {
		t.Fatal(err)
	}
	return fstest.MapFS{
		"console-meta.json":    &fstest.MapFile{Data: metaJSON},
		"index.html.gz":        &fstest.MapFile{Data: indexGZ},
		"assets/app-123.js.gz": &fstest.MapFile{Data: appGZ},
		"favicon.svg.gz":       &fstest.MapFile{Data: iconGZ},
	}
}

func TestServeConsoleFile(t *testing.T) {
	cleanup := SetConsoleDistForTest(testConsoleFS(t))
	defer cleanup()

	if !HasEmbeddedConsole() {
		t.Fatal("expected HasEmbeddedConsole() to be true")
	}
	meta, ok := EmbeddedConsoleMeta()
	if !ok || meta.ID != "knet-console" || meta.Version != "0.9.0-alpha.1" {
		t.Fatalf("unexpected meta: %+v ok=%v", meta, ok)
	}

	// 1. Gzip fast path for index.html
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("Accept-Encoding", "gzip, deflate, br")
	rec := httptest.NewRecorder()
	if !ServeConsoleFile(rec, req, "") {
		t.Fatal("expected root to be handled")
	}
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Encoding") != "gzip" || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("unexpected gzip response: code=%d enc=%q cc=%q", rec.Code, rec.Header().Get("Content-Encoding"), rec.Header().Get("Cache-Control"))
	}
	gr, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatalf("gzip decode: %v", err)
	}
	plain, _ := io.ReadAll(gr)
	gr.Close()
	if !bytes.Contains(plain, []byte(`knet-console@0.9.0-alpha.1+1`)) {
		t.Fatalf("unexpected decoded index: %q", plain)
	}

	// 2. Non-gzip client (and gzip;q=0) gets transparent plain response
	for _, ae := range []string{"", "identity", "gzip;q=0"} {
		req := httptest.NewRequest(http.MethodGet, "/assets/app-123.js", nil)
		if ae != "" {
			req.Header.Set("Accept-Encoding", ae)
		}
		rec := httptest.NewRecorder()
		if !ServeConsoleFile(rec, req, "assets/app-123.js") {
			t.Fatalf("asset not handled for ae=%q", ae)
		}
		if rec.Code != http.StatusOK || rec.Header().Get("Content-Encoding") != "" {
			t.Fatalf("unexpected plain response for ae=%q: code=%d enc=%q", ae, rec.Code, rec.Header().Get("Content-Encoding"))
		}
		if rec.Body.String() != `console.log("knet-console");` {
			t.Fatalf("unexpected body: %q", rec.Body.String())
		}
		if rec.Header().Get("Cache-Control") != "private, max-age=31536000, immutable" {
			t.Fatalf("unexpected asset cache control: %q", rec.Header().Get("Cache-Control"))
		}
	}

	// 3. ETag 304 Not Modified on favicon.svg
	req = httptest.NewRequest(http.MethodGet, "/favicon.svg", nil)
	rec = httptest.NewRecorder()
	ServeConsoleFile(rec, req, "favicon.svg")
	etag := rec.Header().Get("ETag")
	if etag == "" {
		t.Fatal("expected ETag on favicon.svg")
	}
	req304 := httptest.NewRequest(http.MethodGet, "/favicon.svg", nil)
	req304.Header.Set("If-None-Match", etag)
	rec304 := httptest.NewRecorder()
	ServeConsoleFile(rec304, req304, "favicon.svg")
	if rec304.Code != http.StatusNotModified || rec304.Body.Len() != 0 {
		t.Fatalf("expected 304 empty body, got %d len=%d", rec304.Code, rec304.Body.Len())
	}

	// 4. SPA history fallback & missing assets 404 & blocked internal files
	rec = httptest.NewRecorder()
	if !ServeConsoleFile(rec, httptest.NewRequest(http.MethodGet, "/settings/update", nil), "settings/update") || rec.Code != http.StatusOK {
		t.Fatalf("SPA fallback failed: %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	if !ServeConsoleFile(rec, httptest.NewRequest(http.MethodGet, "/assets/missing.js", nil), "assets/missing.js") || rec.Code != http.StatusNotFound {
		t.Fatalf("missing asset should 404, got %d", rec.Code)
	}
	for _, blocked := range []string{"console-meta.json", "index.html.gz", "../rescue/index.html"} {
		rec = httptest.NewRecorder()
		if !ServeConsoleFile(rec, httptest.NewRequest(http.MethodGet, "/"+blocked, nil), blocked) || rec.Code != http.StatusNotFound {
			t.Fatalf("blocked path %q should 404, got %d", blocked, rec.Code)
		}
	}

	// 5. Missing sw.js returns handled=false so handleSPA serves cleanupWorker
	rec = httptest.NewRecorder()
	if ServeConsoleFile(rec, httptest.NewRequest(http.MethodGet, "/sw.js", nil), "sw.js") {
		t.Fatal("missing sw.js should return handled=false")
	}

	// 6. HEAD returns headers with empty body
	reqHead := httptest.NewRequest(http.MethodHead, "/assets/app-123.js", nil)
	reqHead.Header.Set("Accept-Encoding", "gzip")
	recHead := httptest.NewRecorder()
	if !ServeConsoleFile(recHead, reqHead, "assets/app-123.js") || recHead.Code != http.StatusOK || recHead.Body.Len() != 0 {
		t.Fatalf("HEAD failed: code=%d len=%d", recHead.Code, recHead.Body.Len())
	}
}
