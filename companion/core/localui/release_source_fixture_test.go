package localui

import (
	"os"
	"strings"
	"testing"

	"zteplus-companion/core/workflow"
)

// Test fixture: KNet Tool ships with no release source, so online install,
// update checks and self-update are off. Tests of those flows run as if a
// build had injected one; tests of the shipped default call
// withoutReleaseSource.
const (
	fixtureManifestURL = "https://github.com/kongjue/knet/releases/latest/download/manifest.json"
	fixtureCDNBase     = "https://dl.knet.example/"
	fixtureMirrors     = "https://gh-proxy.org/,https://edgeone.gh-proxy.org/,https://gh-proxy.com/"
)

func useFixtureReleaseSource() {
	workflow.DefaultManifestURL = fixtureManifestURL
	workflow.DefaultOfficialCDNBase = fixtureCDNBase
	workflow.DefaultMirrorPrefixes = fixtureMirrors
	workflow.DefaultReleasePageURL = "https://github.com/kongjue/knet/releases/latest"
	workflow.DefaultGitHubMirrorPrefixes = append([]string{fixtureCDNBase}, strings.Split(fixtureMirrors, ",")...)
}

func withoutReleaseSource(t *testing.T) {
	t.Helper()
	workflow.DefaultManifestURL = ""
	workflow.DefaultOfficialCDNBase = ""
	workflow.DefaultMirrorPrefixes = ""
	workflow.DefaultReleasePageURL = ""
	workflow.DefaultGitHubMirrorPrefixes = []string{}
	t.Cleanup(useFixtureReleaseSource)
}

func TestMain(m *testing.M) {
	useFixtureReleaseSource()
	os.Exit(m.Run())
}
