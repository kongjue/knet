// Package diagnose contains the offline parts of the network checks.
package diagnose

import (
	"net/netip"
	"net/url"
	"regexp"
	"strings"
)

type Target struct {
	Host string
	Port string
}

var domain = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9][a-z0-9-]{0,57}[a-z0-9])$`)

// ParseTarget discards everything except the public DNS name and TCP port.
// In particular a pasted path, query or fragment never reaches probes or logs.
func ParseTarget(raw string) (Target, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		raw = "www.baidu.com"
	}
	if len(raw) > 2048 || strings.ContainsAny(raw, "\\ \r\n\t") {
		return Target{}, false
	}
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") || strings.HasSuffix(u.Host, ":") {
		return Target{}, false
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	if len(host) > 253 || !domain.MatchString(host) {
		return Target{}, false
	}
	for _, suffix := range []string{"local", "localdomain", "localhost", "internal", "lan", "home", "corp", "intranet", "arpa", "invalid", "test", "example", "onion", "alt"} {
		if strings.HasSuffix(host, "."+suffix) {
			return Target{}, false
		}
	}
	port := u.Port()
	if port == "" {
		port = "443"
		if u.Scheme == "http" {
			port = "80"
		}
	}
	if port != "80" && port != "443" {
		return Target{}, false
	}
	return Target{host, port}, true
}

var reserved = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("168.63.129.16/32"), netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"),
}

// Only A records are probed. Reject the entire answer on any non-public
// address, including mixed, malformed, mapped and synthetic Fake-IP answers.
func PublicAnswers(answers []string) bool {
	for _, raw := range answers {
		ip, err := netip.ParseAddr(raw)
		if err != nil || !ip.Is4() || !ip.IsGlobalUnicast() || ip.IsPrivate() {
			return false
		}
		for _, p := range reserved {
			if p.Contains(ip) {
				return false
			}
		}
	}
	return len(answers) > 0
}

// Known services only. A TLD or a failed connect is not evidence of location.
func (t Target) OverseasService() bool {
	for _, name := range []string{"google.com", "youtube.com", "googlevideo.com", "github.com", "githubusercontent.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "openai.com", "chatgpt.com", "reddit.com", "wikipedia.org", "netflix.com"} {
		if t.Host == name || strings.HasSuffix(t.Host, "."+name) {
			return true
		}
	}
	return false
}
