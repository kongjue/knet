package app

import (
	"io"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"zteplus/internal/hwprofile"
	"zteplus/internal/server"
)

func TestRegression17FeedRetry(t *testing.T) {
	now := time.Now().Add(24 * time.Hour).Truncate(time.Second)
	a := replayApp(t, hwprofile.TierStandard, &now, &atomic.Int32{})
	if err := a.commitAd(0, &snapshot{Text: "old.example.net\n", URL: "https://feed.example.org/list"}, true, false); err != nil {
		t.Fatal(err)
	}
	f := a.feedByKind("adblock")
	calls := 0
	a.opts.UpdateHTTPClient.Transport = testRoundTripFunc(func(*http.Request) (*http.Response, error) {
		calls++
		if calls == 2 {
			return &http.Response{StatusCode: 503, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(""))}, nil
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("new.example.net\n"))}, nil
	})
	dir := a.adRuntimeDir()
	if dir == "" {
		t.Fatal("no runtime dir")
	}
	if err := os.Rename(dir, dir+".saved"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dir, nil, 0600); err != nil {
		t.Fatal(err)
	}
	_, err := a.refreshAllAdsLocked(t.Context(), "adblock", f)
	if err == nil || calls != 1 {
		t.Fatalf("expected staging failure: %v calls=%d", err, calls)
	}
	if err := os.Remove(dir); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(dir+".saved", dir); err != nil {
		t.Fatal(err)
	}
	lookup := func(domain string) {
		t.Helper()
		if st, e := a.Feed(t.Context(), "adblock", server.FeedRequest{Action: "lookup", Domain: domain}); e != nil || st.Decision != "blocked" {
			t.Fatalf("rule missing: %s %v", domain, e)
		}
	}
	lookup("old.example.net")
	if f.status.Error == "" || f.failureStage != "apply" || !f.next.Equal(now.Add(15*time.Minute)) {
		t.Fatalf("missing retry after staging failure: stage=%q next=%v", f.failureStage, f.next)
	}
	now = now.Add(14 * time.Minute)
	a.feedTick(t.Context())
	if calls != 1 {
		t.Fatal("early retry")
	}
	now = now.Add(time.Minute)
	a.feedTick(t.Context())
	if calls != 2 || f.status.Error == "" || !f.next.Equal(now.Add(15*time.Minute)) {
		t.Fatalf("HTTP failure: calls=%d stage=%s next=%v", calls, f.failureStage, f.next)
	}
	lookup("old.example.net")
	now = now.Add(15 * time.Minute)
	a.feedTick(t.Context())
	if calls != 3 || f.status.Error != "" || !f.next.Equal(now.Add(2*time.Hour)) {
		t.Fatalf("retry failed: calls=%d err=%s", calls, f.status.Error)
	}
	lookup("new.example.net")
}
