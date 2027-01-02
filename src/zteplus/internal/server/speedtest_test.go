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

func TestParseOoklaServerAndPreference(t *testing.T) {
	node, ok := parseOoklaServer(ooklaServerEntry{
		URL:     "http://speed.example.net:8080/speedtest/upload.php",
		Name:    "Shenzhen",
		Sponsor: "China Telecom",
	})
	if !ok {
		t.Fatal("expected valid ookla server")
	}
	if node.Kind != "ookla" || node.Label != "Shenzhen · China Telecom" {
		t.Fatalf("unexpected node metadata: %+v", node)
	}
	if node.PingURL != "http://speed.example.net:8080/speedtest/latency.txt" ||
		node.DownURL != "http://speed.example.net:8080/speedtest/random4000x4000.jpg" ||
		node.UpURL != "http://speed.example.net:8080/speedtest/upload.php" {
		t.Fatalf("unexpected derived URLs: %+v", node)
	}

	// Reject malformed / non-HTTP / credentialed URLs
	for _, bad := range []string{"", "ftp://example.com/upload.php", "http://user:pass@example.com/upload.php"} {
		if _, ok := parseOoklaServer(ooklaServerEntry{URL: bad}); ok {
			t.Fatalf("expected invalid url %q to be rejected", bad)
		}
	}
}

func TestDiscoverOoklaNodesPrefersHTTP(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `[
			{"url":"https://tls.example.net:8080/speedtest/upload.php","name":"TLSNode","sponsor":"ISP-A"},
			{"url":"http://plain.example.net:8080/speedtest/upload.php","name":"HTTPNode","sponsor":"ISP-B"}
		]`)
	}))
	defer srv.Close()

	nodes := discoverOoklaNodes(t.Context(), srv.Client(), srv.URL)
	if len(nodes) != 2 {
		t.Fatalf("got %d nodes, want 2", len(nodes))
	}
	if nodes[0].Label != "HTTPNode · ISP-B" {
		t.Fatalf("expected HTTP node first, got %q", nodes[0].Label)
	}
}

func TestTrimmedMeanMbpsDropsDipsAndSpikes(t *testing.T) {
	samples := []speedPoint{
		{MS: 500, Mbps: 100},  // ignored (before rampUp)
		{MS: 1000, Mbps: 200}, // ignored (before rampUp)
		{MS: 2000, Mbps: 400}, // slow dip -> trimmed (bottom 20%)
		{MS: 2250, Mbps: 450}, // slow dip -> trimmed
		{MS: 2500, Mbps: 920},
		{MS: 2750, Mbps: 930},
		{MS: 3000, Mbps: 940},
		{MS: 3250, Mbps: 950},
		{MS: 3500, Mbps: 940},
		{MS: 3750, Mbps: 930},
		{MS: 4000, Mbps: 950},
		{MS: 4250, Mbps: 1800}, // buffer flush spike -> trimmed (top 10%)
	}
	got, ok := trimmedMeanMbps(samples, 2000)
	if !ok {
		t.Fatal("expected trimmed mean ok")
	}
	if got < 920 || got > 955 {
		t.Fatalf("trimmedMeanMbps = %.1f, expected steady ~937 Mbps", got)
	}
}

func TestLineProbesIncludeFiveVendorsWithOpenAI(t *testing.T) {
	if len(lineProbes) != 5 {
		t.Fatalf("len(lineProbes) = %d, want 5", len(lineProbes))
	}
	want := []string{"apple", "cloudflare", "google", "github", "openai"}
	for i, id := range want {
		if lineProbes[i].id != id {
			t.Fatalf("lineProbes[%d].id = %q, want %q", i, lineProbes[i].id, id)
		}
	}
}
