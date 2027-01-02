package web

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"
)

// ConsoleFileMeta records the digest and sizes of one pre-gzipped embedded asset.
type ConsoleFileMeta struct {
	SHA256   string `json:"sha256"`
	Size     int64  `json:"size"`
	GzipSize int64  `json:"gzip_size"`
}

// ConsoleMeta describes the KNet Console assets embedded in the binary.
type ConsoleMeta struct {
	ID       string                     `json:"id"`
	Version  string                     `json:"version"`
	Revision int                        `json:"revision"`
	SHA256   string                     `json:"sha256"`
	Files    map[string]ConsoleFileMeta `json:"files,omitempty"`
}

var (
	consoleOverrideMu  sync.RWMutex
	consoleOverrideFS  fs.FS
	consoleOverrideGen uint64

	consoleMetaMu    sync.RWMutex
	consoleMetaGen   uint64
	consoleMetaLoaded bool
	consoleMetaVal   ConsoleMeta
	consoleMetaValid bool
)

// SetConsoleDistForTest overrides the embedded console filesystem for tests.
// Call the returned cleanup function to restore the default state.
func SetConsoleDistForTest(fsys fs.FS) func() {
	consoleOverrideMu.Lock()
	prev := consoleOverrideFS
	consoleOverrideFS = fsys
	consoleOverrideGen++
	consoleOverrideMu.Unlock()

	consoleMetaMu.Lock()
	consoleMetaLoaded = false
	consoleMetaValid = false
	consoleMetaMu.Unlock()

	return func() {
		consoleOverrideMu.Lock()
		consoleOverrideFS = prev
		consoleOverrideGen++
		consoleOverrideMu.Unlock()

		consoleMetaMu.Lock()
		consoleMetaLoaded = false
		consoleMetaValid = false
		consoleMetaMu.Unlock()
	}
}

func currentConsoleDist() (fs.FS, uint64) {
	consoleOverrideMu.RLock()
	ov, gen := consoleOverrideFS, consoleOverrideGen
	consoleOverrideMu.RUnlock()
	if ov != nil {
		return ov, gen
	}
	return builtinConsoleDist(), gen
}

// ConsoleDist returns the embedded pre-gzipped console filesystem, or nil when
// built without -tags embed_console.
func ConsoleDist() fs.FS {
	fsys, _ := currentConsoleDist()
	return fsys
}

// EmbeddedConsoleMeta returns the validated metadata of the embedded KNet
// Console, or (zero, false) when no valid embedded console is present.
func EmbeddedConsoleMeta() (ConsoleMeta, bool) {
	fsys, gen := currentConsoleDist()
	if fsys == nil {
		return ConsoleMeta{}, false
	}
	consoleMetaMu.RLock()
	if consoleMetaLoaded && consoleMetaGen == gen {
		meta, ok := consoleMetaVal, consoleMetaValid
		consoleMetaMu.RUnlock()
		return meta, ok
	}
	consoleMetaMu.RUnlock()

	raw, err := fs.ReadFile(fsys, "console-meta.json")
	if err != nil {
		return ConsoleMeta{}, false
	}
	var meta ConsoleMeta
	if err := json.Unmarshal(raw, &meta); err != nil || meta.ID == "" || meta.Version == "" {
		return ConsoleMeta{}, false
	}
	if _, err := fs.Stat(fsys, "index.html.gz"); err != nil {
		return ConsoleMeta{}, false
	}

	consoleMetaMu.Lock()
	consoleMetaGen = gen
	consoleMetaLoaded = true
	consoleMetaVal = meta
	consoleMetaValid = true
	consoleMetaMu.Unlock()
	return meta, true
}

// HasEmbeddedConsole reports whether this binary embeds the pre-gzipped KNet Console.
func HasEmbeddedConsole() bool {
	_, ok := EmbeddedConsoleMeta()
	return ok
}

// ServeConsoleFile serves a file from the embedded pre-gzipped KNet Console.
// Returns handled=true if it wrote a response (including 304 or 404 for missing
// assets), or handled=false when the caller should fall back (e.g., no embedded
// console or sw.js not present so cleanupWorker can run).
func ServeConsoleFile(w http.ResponseWriter, r *http.Request, cleanPath string) bool {
	meta, ok := EmbeddedConsoleMeta()
	if !ok {
		return false
	}
	fsys := ConsoleDist()
	if fsys == nil {
		return false
	}

	if strings.Contains(cleanPath, "..") || strings.ContainsRune(cleanPath, '\\') {
		http.NotFound(w, r)
		return true
	}
	name := strings.TrimPrefix(path.Clean("/"+cleanPath), "/")
	if name == "" || name == "." {
		name = "index.html"
	}
	// Never expose internal metadata or raw .gz archive paths directly.
	if name == "console-meta.json" || strings.HasSuffix(name, ".gz") || strings.Contains(name, "..") {
		http.NotFound(w, r)
		return true
	}

	gzName := name + ".gz"
	gzBytes, err := fs.ReadFile(fsys, gzName)
	if err != nil {
		if strings.HasPrefix(name, "assets/") {
			http.NotFound(w, r)
			return true
		}
		if name == "sw.js" {
			// Let handleSPA serve cleanupWorker to unregister legacy service workers.
			return false
		}
		// SPA history fallback.
		name = "index.html"
		gzBytes, err = fs.ReadFile(fsys, "index.html.gz")
		if err != nil {
			return false
		}
	}

	w.Header().Add("Vary", "Accept-Encoding")
	w.Header().Set("Content-Type", consoleContentType(name))

	// ETag / If-None-Match for non-shell resources.
	if name != "index.html" && name != "sw.js" {
		if fm, ok := meta.Files[name]; ok && fm.SHA256 != "" {
			tag := `"` + fm.SHA256[:min(16, len(fm.SHA256))] + `"`
			if r.Header.Get("If-Match") == "" && etagMatches(r.Header.Get("If-None-Match"), tag) {
				w.Header().Set("ETag", tag)
				setConsoleCacheControl(w, name)
				w.WriteHeader(http.StatusNotModified)
				return true
			}
			w.Header().Set("ETag", tag)
		}
	}
	setConsoleCacheControl(w, name)

	if acceptsGzip(r.Header.Get("Accept-Encoding")) {
		w.Header().Set("Content-Encoding", "gzip")
		w.Header().Set("Content-Length", strconv.Itoa(len(gzBytes)))
		w.WriteHeader(http.StatusOK)
		if r.Method != http.MethodHead {
			_, _ = w.Write(gzBytes)
		}
		return true
	}

	// Transparent decompression fallback for clients that do not accept gzip.
	gr, err := gzip.NewReader(bytes.NewReader(gzBytes))
	if err != nil {
		http.Error(w, "embedded asset decode failed", http.StatusInternalServerError)
		return true
	}
	defer gr.Close()
	if fm, ok := meta.Files[name]; ok && fm.Size > 0 {
		w.Header().Set("Content-Length", strconv.FormatInt(fm.Size, 10))
	}
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, gr)
	}
	return true
}

func setConsoleCacheControl(w http.ResponseWriter, name string) {
	switch {
	case strings.HasPrefix(name, "assets/"):
		w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	case name == "index.html" || name == "sw.js":
		w.Header().Set("Cache-Control", "no-store")
	default:
		w.Header().Set("Cache-Control", "no-cache")
	}
}

func consoleContentType(name string) string {
	ext := strings.ToLower(path.Ext(name))
	switch ext {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".json":
		return "application/json; charset=utf-8"
	case ".wasm":
		return "application/wasm"
	case ".woff2":
		return "font/woff2"
	case ".png":
		return "image/png"
	case ".webp":
		return "image/webp"
	case ".ico":
		return "image/x-icon"
	}
	if ct := mime.TypeByExtension(ext); ct != "" {
		return ct
	}
	return "application/octet-stream"
}

func etagMatches(header, tag string) bool {
	if header == "" {
		return false
	}
	for _, part := range strings.Split(header, ",") {
		cand := strings.TrimSpace(part)
		if cand == "*" || strings.TrimPrefix(cand, "W/") == tag {
			return true
		}
	}
	return false
}

// acceptsGzip checks RFC 9110 Accept-Encoding for gzip with q > 0.
func acceptsGzip(header string) bool {
	for _, raw := range strings.Split(header, ",") {
		parts := strings.Split(strings.TrimSpace(raw), ";")
		if len(parts) == 0 {
			continue
		}
		enc := strings.ToLower(strings.TrimSpace(parts[0]))
		if enc != "gzip" && enc != "x-gzip" {
			continue
		}
		q := 1.0
		for _, param := range parts[1:] {
			kv := strings.SplitN(strings.TrimSpace(param), "=", 2)
			if len(kv) == 2 && strings.EqualFold(strings.TrimSpace(kv[0]), "q") {
				if v, err := strconv.ParseFloat(strings.TrimSpace(kv[1]), 64); err == nil {
					q = v
				}
			}
		}
		if q > 0 {
			return true
		}
	}
	return false
}
