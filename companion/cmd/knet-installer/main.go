package main

import (
	_ "embed"
	"fmt"
	"log"
	"net"
	"net/http"
	"time"
)

//go:embed index.html
var page []byte

//go:embed app.js
var script []byte

//go:embed icon.svg
var icon []byte

func newHandler(host string) http.Handler {
	mux := http.NewServeMux()
	serve := func(path, contentType string, data []byte) {
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", contentType)
			_, _ = w.Write(data)
		})
	}
	serve("/{$}", "text/html; charset=utf-8", page)
	serve("/app.js", "text/javascript; charset=utf-8", script)
	serve("/icon.svg", "image/svg+xml", icon)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != host || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "http://"+host) {
			http.Error(w, "来源校验失败", http.StatusForbidden)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
		mux.ServeHTTP(w, r)
	})
}

func main() {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	host := listener.Addr().String()
	fmt.Printf("KNet 安装向导预览  http://%s/\n", host)
	server := &http.Server{
		Handler:           newHandler(host),
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	log.Fatal(server.Serve(listener))
}
