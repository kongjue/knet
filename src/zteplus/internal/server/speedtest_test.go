package server

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestSpeedMeasureCountsWork(t *testing.T) {
	step := func(ctx context.Context, n *atomic.Int64) error {
		select {
		case <-ctx.Done():
		case <-time.After(10 * time.Millisecond):
			n.Add(12_500) // two of these every 10 ms are 20 Mbps
		}
		return nil
	}
	points := 0
	res := measure(context.Background(), 2500*time.Millisecond, 2, step, func(speedPoint) { points++ })
	if res.mbps < 10 || res.mbps > 21 || points < 8 || len(res.samples) != points {
		t.Fatalf("got %.1f Mbps, %d points, %d samples", res.mbps, points, len(res.samples))
	}
}

func TestSpeedUploadCountsBody(t *testing.T) {
	var got atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		n, _ := io.Copy(io.Discard, r.Body)
		got.Add(n)
	}))
	defer srv.Close()
	var count atomic.Int64
	req, _ := http.NewRequest(http.MethodPost, srv.URL, io.NopCloser(&zeroBody{left: 3 << 20, count: &count}))
	req.ContentLength = 3 << 20
	res, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if got.Load() != 3<<20 || count.Load() < 3<<20-64<<10 {
		t.Fatalf("server got %d, counted %d", got.Load(), count.Load())
	}
}

func TestSpeedPublicIPv4(t *testing.T) {
	for ip, want := range map[string]bool{"100.64.0.2": false, "10.1.155.122": false, "100.70.0.1": false, "113.96.1.1": true, "2409::1": false} {
		if got := publicIPv4(netip.MustParseAddr(ip)); got != want {
			t.Errorf("publicIPv4(%s) = %v", ip, got)
		}
	}
}

func TestSpeedLANDownIsCapped(t *testing.T) {
	w := httptest.NewRecorder()
	handleLANDown(w, httptest.NewRequest(http.MethodGet, "/x?bytes=300000", nil))
	if w.Body.Len() != 300000 {
		t.Fatalf("sent %d bytes", w.Body.Len())
	}
	w = httptest.NewRecorder()
	handleLANUp(w, httptest.NewRequest(http.MethodPost, "/x", strings.NewReader(strings.Repeat("a", maxLANUp+1))))
	if w.Code != http.StatusBadRequest {
		t.Fatalf("oversized upload answered %d", w.Code)
	}
}

func TestSpeedMeasureKeepsLastError(t *testing.T) {
	res := measure(t.Context(), 600*time.Millisecond, 2, func(context.Context, *atomic.Int64) error {
		return errors.New("403 Forbidden")
	}, func(speedPoint) {})
	if res.bytes != 0 || res.err == nil || res.err.Error() != "403 Forbidden" {
		t.Fatalf("bytes %d err %v", res.bytes, res.err)
	}
}
