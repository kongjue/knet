package workflow

import (
	"os"
	"testing"
)

// Test fixture: the KNet Tool ships with no release source (online install,
// update checks and self-update off). Most mirror and signature tests need a
// configured source, so the package tests run as if a build had injected one.
// Tests of the unconfigured default use withoutReleaseSource.
const (
	fixtureManifestURL = "https://github.com/kongjue/knet/releases/latest/download/manifest.json"
	fixtureCDNBase     = "https://dl.knet.example/"
	fixtureMirrors     = "https://gh-proxy.org/,https://edgeone.gh-proxy.org/,https://gh-proxy.com/"
)

func useFixtureReleaseSource() {
	DefaultManifestURL = fixtureManifestURL
	DefaultOfficialCDNBase = fixtureCDNBase
	DefaultMirrorPrefixes = fixtureMirrors
	DefaultReleasePageURL = "https://github.com/kongjue/knet/releases/latest"
	DefaultGitHubMirrorPrefixes = buildMirrorPrefixes(DefaultOfficialCDNBase, DefaultMirrorPrefixes)
}

// withoutReleaseSource restores the shipped default (nothing configured) for
// one test.
func withoutReleaseSource(t *testing.T) {
	t.Helper()
	DefaultManifestURL = ""
	DefaultOfficialCDNBase = ""
	DefaultMirrorPrefixes = ""
	DefaultReleasePageURL = ""
	DefaultGitHubMirrorPrefixes = buildMirrorPrefixes("", "")
	t.Cleanup(useFixtureReleaseSource)
}

func TestMain(m *testing.M) {
	useFixtureReleaseSource()
	os.Exit(m.Run())
}
