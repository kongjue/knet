package main

import (
	"net/http/httptest"
	"testing"
)

func TestLocalHandler(t *testing.T) {
	const host = "127.0.0.1:12345"
	for _, tc := range []struct {
		name, method, host, origin string
		want                       int
	}{
		{"local", "GET", host, "http://" + host, 200},
		{"wrong host", "GET", "invalid.example", "", 403},
		{"wrong origin", "GET", host, "null", 403},
		{"no upload endpoint", "POST", host, "http://" + host, 405},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, "http://"+tc.host+"/", nil)
			req.Header.Set("Origin", tc.origin)
			res := httptest.NewRecorder()
			newHandler(host).ServeHTTP(res, req)
			if res.Code != tc.want {
				t.Fatalf("status = %d, want %d", res.Code, tc.want)
			}
		})
	}
}
