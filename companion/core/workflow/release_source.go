package workflow

import (
	"errors"
	"net/url"
	"strings"
)

// Release source for KNet Tool.
//
// Everything here is empty by default: online install, update checks and tool
// self-update stay off until our own release source is live. A build turns
// them on by injecting values, for example:
//
//	-X zteplus-companion/core/workflow.DefaultManifestURL=https://github.com/kongjue/knet/releases/latest/download/manifest.json
//	-X zteplus-companion/core/workflow.DefaultOfficialCDNBase=https://dl.example.org/
//	-X zteplus-companion/core/workflow.DefaultMirrorPrefixes=https://mirror-a.example/,https://mirror-b.example/
//
// DefaultReleasePageURL is optional; when empty it is derived from
// DefaultManifestURL. No value may point at the upstream project.
var (
	// DefaultManifestURL is the signed manifest used when neither a local
	// package nor a custom manifest URL is given. Empty: online sources off.
	DefaultManifestURL = ""
	// DefaultOfficialCDNBase is an optional CDN that mirrors the release
	// assets of DefaultManifestURL as "<base><tag|latest>/<asset>".
	DefaultOfficialCDNBase = ""
	// DefaultReleasePageURL is the release page shown in update checks.
	DefaultReleasePageURL = ""
	// DefaultMirrorPrefixes is a comma-separated list of HTTPS prefixes used
	// as GitHub download mirrors. Parsed into DefaultGitHubMirrorPrefixes.
	DefaultMirrorPrefixes = ""
)

// DefaultGitHubMirrorPrefixes are the built-in HTTPS acceleration prefixes used
// as primary/fallback mirrors for GitHub Releases downloads. Every fetched
// manifest stays Ed25519-verified and every binary SHA-256 verified.
var DefaultGitHubMirrorPrefixes = buildMirrorPrefixes(DefaultOfficialCDNBase, DefaultMirrorPrefixes)

// ErrOnlineSourceDisabled is returned for online install, update checks and
// tool self-update while no release source of our own is configured.
var ErrOnlineSourceDisabled = errors.New("在线更新尚未开放，请使用本地安装包")

// OnlineSourceConfigured reports whether a release source was configured at
// build time.
func OnlineSourceConfigured() bool {
	return strings.TrimSpace(DefaultManifestURL) != ""
}

func buildMirrorPrefixes(cdn, csv string) []string {
	out := []string{}
	if c := strings.TrimSpace(cdn); c != "" {
		out = append(out, c)
	}
	for _, p := range strings.Split(csv, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// releaseRepoPath returns "/owner/repo" when DefaultManifestURL is a
// github.com release URL, else "".
func releaseRepoPath() string {
	u, err := url.Parse(strings.TrimSpace(DefaultManifestURL))
	if err != nil || !strings.EqualFold(u.Scheme, "https") || !strings.EqualFold(u.Host, "github.com") {
		return ""
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) < 3 || parts[0] == "" || parts[1] == "" || parts[2] != "releases" {
		return ""
	}
	return "/" + parts[0] + "/" + parts[1]
}

// releasePageURL returns DefaultReleasePageURL or one derived from the
// configured GitHub manifest.
func releasePageURL() string {
	if p := strings.TrimSpace(DefaultReleasePageURL); p != "" {
		return p
	}
	if repo := releaseRepoPath(); repo != "" {
		return "https://github.com" + repo + "/releases/latest"
	}
	return ""
}
