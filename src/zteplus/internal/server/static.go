package server

import (
	"bytes"
	"io"
	"mime"
	"net/http"
	"os"
	"path"
	"strings"
	"time"

	"zteplus/web"
)

// handleSPA serves the embedded SPA with history fallback.  /api/* never falls
// through to index.html.
func (s *Server) handleSPA(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "only GET/HEAD is supported")
		return
	}
	p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	if strings.HasPrefix(p, "api/") {
		http.NotFound(w, r)
		return
	}
	if !strings.HasPrefix(p, "assets/") {
		w.Header().Add("Vary", "Cookie")
	}
	dist := web.Dist()
	original := true
	var safe bool
	b, ok := s.be.(consoleBackend)
	if ok {
		_, safe = b.ConsoleHost()
	}
	// A trial build can swap the console's files without restarting the daemon.
	if dir := os.Getenv("ZTEPLUS_WEB_DIR"); dir != "" && !safe {
		if root, err := os.OpenRoot(dir); err == nil {
			defer root.Close()
			if st, e := root.Stat("index.html"); e == nil && st.Mode().IsRegular() {
				dist = root.FS()
				original = false
			}
		}
	}
	if original && p != "rescue.js" {
		rescueRequested := false
		if cookie, e := r.Cookie(rescueCookie); e == nil && cookie.Value == "1" {
			rescueRequested = true
		}
		if !safe && !rescueRequested && web.HasEmbeddedConsole() {
			if web.ServeConsoleFile(w, r, p) {
				return
			}
		} else if ok {
			name, data, reason := s.consoleUI.file(b, w, r, p)
			if reason == "not_modified" {
				return
			}
			if reason == "unknown" {
				http.NotFound(w, r)
				return
			}
			if data != nil {
				w.Header().Set("Content-Type", contentType(name))
				switch {
				case strings.HasPrefix(name, "assets/"):
					w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
				case name == "index.html" || name == "sw.js":
					w.Header().Set("Cache-Control", "no-store")
				default:
					w.Header().Set("Cache-Control", "no-cache")
				}
				http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(data))
				return
			}
		}
	}
	if original && p == "sw.js" {
		w.Header().Set("Content-Type", contentType(p))
		w.Header().Set("Cache-Control", "no-store")
		http.ServeContent(w, r, p, time.Time{}, strings.NewReader(cleanupWorker))
		return
	}
	serve := func(name string) bool {
		f, err := dist.Open(name)
		if err != nil {
			return false
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil || st.IsDir() {
			return false
		}
		w.Header().Set("Content-Type", contentType(name))
		if strings.HasPrefix(name, "assets/") {
			w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
		} else if name == "index.html" || name == "sw.js" {
			w.Header().Set("Cache-Control", "no-store")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		http.ServeContent(w, r, name, st.ModTime(), f.(io.ReadSeeker))
		return true
	}
	if p == "" {
		if !serve("index.html") {
			http.NotFound(w, r)
		}
		return
	}
	if serve(p) {
		return
	}
	if strings.HasPrefix(p, "assets/") {
		http.NotFound(w, r)
		return
	}
	// History fallback: unknown non-asset path returns the SPA shell.
	if serve("index.html") {
		return
	}
	http.NotFound(w, r)
}

func contentType(name string) string {
	ext := strings.ToLower(path.Ext(name))
	switch ext {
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
	}
	if ct := mime.TypeByExtension(ext); ct != "" {
		return ct
	}
	return "application/octet-stream"
}

const cleanupWorker = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
 await self.registration.unregister();
 const keys = await caches.keys();
 await Promise.all(keys.filter(k => /^(knet|homelab)-shell-/.test(k)).map(k => caches.delete(k)));
})()));`

func (c *consoleState) file(b consoleBackend, w http.ResponseWriter, r *http.Request, name string) (string, []byte, string) {
	c.Lock()
	page, t, _ := c.resolve(b, r)
	boot := c.startupActive
	c.Unlock()
	if page.ID == "" {
		return "", nil, ""
	}
	if name == "" {
		name = "index.html"
	}
	tag := ""
	if name != "index.html" && name != "sw.js" && !strings.HasPrefix(name, "assets/") {
		tag = page.ETag(name)
		if tag != "" && r.Header.Get("If-Match") == "" {
			for _, candidate := range strings.Split(r.Header.Get("If-None-Match"), ",") {
				candidate = strings.TrimSpace(candidate)
				if candidate == "*" || strings.TrimPrefix(candidate, "W/") == tag {
					w.Header().Set("ETag", tag)
					w.Header().Set("Cache-Control", "no-cache")
					w.WriteHeader(http.StatusNotModified)
					return name, nil, "not_modified"
				}
			}
		}
	}
	data, why := page.Read(name)
	if why == "" && tag != "" {
		w.Header().Set("ETag", tag)
	}
	if why == "unknown" && !strings.HasPrefix(name, "assets/") && name != "sw.js" {
		name = "index.html"
		data, why = page.Read(name)
	}
	if !boot && why != "" && why != "unknown" {
		c.Lock()
		defer c.Unlock()
		if t != nil {
			key := consoleSession(r)
			if c.trials[key] == *t {
				delete(c.trials, key)
				c.record(page.ID, why)
				if c.confirmed.ID != "" && c.confirmed.SHA256 != page.SHA256 {
					if old, reason := c.confirmed.Read(name); reason == "" {
						return name, old, ""
					}
				}
			}
		} else if id, sha := b.ConsoleSelection(); id == page.ID && sha == page.SHA256 {
			c.record(id, why)
			_ = b.SetConsoleSelection("", "")
		}
	}
	return name, data, why
}
