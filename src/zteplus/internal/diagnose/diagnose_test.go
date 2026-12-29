package diagnose

import "testing"

func TestVerdict(t *testing.T) {
	tests := []struct {
		name string
		e    Evidence
		want string
	}{
		{"offline first", Evidence{Offline: true, Weak: true, LineDown: true}, "device"},
		{"paused", Evidence{Paused: true, LineFailed: true}, "device"},
		{"weak first", Evidence{Weak: true, LineDown: true, Filtered: true}, "wifi"},
		{"partial loss", Evidence{PartialLoss: true}, "device"},
		{"blocked route", Evidence{RouteBlocked: true, UpstreamOK: true}, "line"},
		{"standby available", Evidence{LineDown: true, OtherOK: true, Filtered: true}, "line"},
		{"tcp failure", Evidence{LineFailed: true, UpstreamOK: true}, "line"},
		{"control sites unreachable only", Evidence{LineFailed: true, SiteOK: true, LocalOK: true}, "ok"},
		{"blacklist before DNS", Evidence{Filtered: true, UpstreamOK: true, Proxy: "failed"}, "filter"},
		{"non-public", Evidence{Unsafe: true, UpstreamOK: true}, "unknown"},
		{"local failure", Evidence{UpstreamOK: true, Proxy: "failed"}, "dns"},
		{"no dns answers", Evidence{}, "unknown"},
		{"node failed", Evidence{LocalOK: true, Proxy: "failed", SiteOK: true}, "proxy"},
		{"rejected", Evidence{Proxy: "rejected", LocalOK: true}, "proxy"},
		{"missing from list", Evidence{Overseas: true, Proxy: "unlisted", LocalOK: true, SiteTested: true}, "proxy"},
		{"overseas but working", Evidence{Overseas: true, Proxy: "unlisted", SiteOK: true, LocalOK: true}, "ok"},
		{"node passed", Evidence{Proxy: "passed", LocalOK: true, SiteTested: true}, "ok"},
		{"only target failed", Evidence{LineOK: true, SiteTested: true, LocalOK: true}, "site"},
		{"no route evidence", Evidence{OtherOK: true, LocalOK: true, SiteTested: true}, "unknown"},
		{"success", Evidence{LocalOK: true, SiteOK: true}, "ok"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := tc.e.Verdict()
			if got.Cause != tc.want || got.Title == "" || got.Detail == "" || got.Actions == nil {
				t.Fatalf("%+v, want %s", got, tc.want)
			}
		})
	}
}
func TestParseTarget(t *testing.T) {
	for input, want := range map[string]Target{
		"": {"www.baidu.com", "443"}, "HTTPS://Example.COM./a?q=x#f": {"example.com", "443"},
		"http://www.example.com": {"www.example.com", "80"}, "example.com:80": {"example.com", "80"},
	} {
		if got, ok := ParseTarget(input); !ok || got != want {
			t.Errorf("unexpected %q -> %+v", input, got)
		}
	}
	for _, raw := range []string{"ftp://example.com", "https://x@example.com", "localhost", "metadata.google.internal", "web.local", "test.lan", "a.b.arpa", "https://127.0.0.1/", "169.254.169.254", "http://[::1]", "https://100.100.100.200", "10.0.0.1", "8.8.8.8", "0x7f.0.0.1", "127.1", "example.com:22", "example.com:", "foo..bar", "*.bad.com", "-bad.com", "bad-.com", "exa_mple.com", "//host.com", "http://%31%32%37.0.0.1", "foo.com\nbar.com"} {
		if got, ok := ParseTarget(raw); ok {
			t.Errorf("accepted %q as %+v", raw, got)
		}
	}
	if (Target{Host: "notgoogle.com"}).OverseasService() || !(Target{Host: "www.google.com"}).OverseasService() {
		t.Error("domain boundary")
	}
}
func TestPublicAnswers(t *testing.T) {
	if PublicAnswers(nil) || !PublicAnswers([]string{"1.1.1.1", "8.8.8.8"}) {
		t.Fatal("empty or valid answers")
	}
	for _, ip := range []string{"0.0.0.1", "127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.169.254", "100.100.100.200", "168.63.129.16", "198.18.0.3", "224.1.1.1", "255.255.255.255", "::1", "::ffff:127.0.0.1", "fe80::1", "fc00::1", "localhost", "bad.com"} {
		if PublicAnswers([]string{"1.1.1.1", ip}) {
			t.Errorf("accepted mixed answer %s", ip)
		}
	}
}
