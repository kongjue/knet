package main

import (
	"bufio"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync/atomic"
	"time"
)

//go:embed index.html
var page string

//go:embed icon.svg
var icon string
var allowed = regexp.MustCompile(`^(zteplus\.xz|knet-console-[a-zA-Z0-9._+-]+\.(?i:kpkg|rpkg))$`)

type item struct {
	Name, Hash string
	OK         bool
}

func check(dir string) ([2]item, error) {
	var out [2]item
	bad := errors.New("invalid manifest")
	f, e := os.Open(filepath.Join(dir, "SHA256SUMS"))
	if e != nil {
		return out, e
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	for s.Scan() {
		h, n, ok := strings.Cut(s.Text(), "  ")
		if !ok || !allowed.MatchString(n) {
			continue
		}
		i := 0
		if n != "zteplus.xz" {
			i = 1
		}
		if _, e := hex.DecodeString(h); e != nil || len(h) != 64 || out[i].Name != "" {
			return out, bad
		}
		out[i] = item{n, strings.ToLower(h), false}
	}
	if s.Err() != nil || out[0].Name == "" || out[1].Name == "" {
		return out, bad
	}
	for i, v := range out {
		path := filepath.Join(dir, v.Name)
		st, e := os.Lstat(path)
		if e != nil || !st.Mode().IsRegular() || st.Size() == 0 {
			continue
		}
		file, e := os.Open(path)
		if e != nil {
			continue
		}
		hash := sha256.New()
		_, e = io.Copy(hash, file)
		file.Close()
		out[i].OK = e == nil && hex.EncodeToString(hash.Sum(nil)) == v.Hash
	}
	return out, nil
}
func main() {
	exe, e := os.Executable()
	if e != nil {
		return
	}
	files, e := check(filepath.Dir(exe))
	var payload []byte
	if e == nil {
		payload, _ = json.Marshal(files)
	} else {
		payload = []byte("null")
	}
	ln, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		return
	}
	host := ln.Addr().String()
	origin := "http://" + host
	b := make([]byte, 32)
	if _, e = rand.Read(b); e != nil {
		return
	}
	key := hex.EncodeToString(b)
	var used atomic.Bool
	srv := http.Server{ReadHeaderTimeout: 4 * time.Second, IdleTimeout: 10 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
		if r.Host != host {
			http.Error(w, "", 403)
			return
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			io.WriteString(w, page)
		case "GET /icon.svg":
			w.Header().Set("Content-Type", "image/svg+xml")
			io.WriteString(w, icon)
		case "POST /check":
			if r.Header.Get("Origin") != origin || r.Header.Get("Authorization") != "Bearer "+key || !used.CompareAndSwap(false, true) {
				http.Error(w, "", 403)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.Write(payload)
		default:
			http.NotFound(w, r)
		}
	})}
	url := origin + "/#" + key
	cmd := exec.Command("xdg-open", url)
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	}
	if cmd.Start() != nil {
		return
	}
	time.AfterFunc(5*time.Minute, func() { srv.Close() })
	srv.Serve(ln)
}
