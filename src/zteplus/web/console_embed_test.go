//go:build embed_console

package web

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRealEmbeddedConsoleBundle(t *testing.T) {
	if !HasEmbeddedConsole() {
		t.Fatal("expected HasEmbeddedConsole()=true under -tags embed_console")
	}
	meta, ok := EmbeddedConsoleMeta()
	if !ok || meta.ID != "knet-console" || meta.Version == "" || len(meta.Files) < 2 {
		t.Fatalf("unexpected real embedded console meta: %+v ok=%v", meta, ok)
	}

	// Verify real pre-gzipped index.html serves cleanly both with and without gzip.
	reqGZ := httptest.NewRequest(http.MethodGet, "/", nil)
	reqGZ.Header.Set("Accept-Encoding", "gzip")
	recGZ := httptest.NewRecorder()
	if !ServeConsoleFile(recGZ, reqGZ, "") {
		t.Fatal("root not served from real embedded console")
	}
	if recGZ.Code != http.StatusOK || recGZ.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("expected gzip 200, got code=%d enc=%q", recGZ.Code, recGZ.Header().Get("Content-Encoding"))
	}
	gr, err := gzip.NewReader(recGZ.Body)
	if err != nil {
		t.Fatalf("gzip decode real index.html: %v", err)
	}
	html, err := io.ReadAll(gr)
	gr.Close()
	if err != nil {
		t.Fatalf("read real index.html: %v", err)
	}
	if !bytes.Contains(html, []byte(`name="console-ui" content="knet-console@`)) {
		t.Fatalf("real embedded index.html missing console-ui meta tag")
	}

	recPlain := httptest.NewRecorder()
	if !ServeConsoleFile(recPlain, httptest.NewRequest(http.MethodGet, "/", nil), "") {
		t.Fatal("plain root not served")
	}
	if recPlain.Code != http.StatusOK || recPlain.Header().Get("Content-Encoding") != "" || !bytes.Equal(recPlain.Body.Bytes(), html) {
		t.Fatalf("plain fallback mismatch: code=%d enc=%q len=%d vs %d", recPlain.Code, recPlain.Header().Get("Content-Encoding"), recPlain.Body.Len(), len(html))
	}
}
