package workflow

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestOnlineSourcesOffWithoutConfiguredSource(t *testing.T) {
	withoutReleaseSource(t)
	if OnlineSourceConfigured() {
		t.Fatal("no release source configured, but OnlineSourceConfigured() = true")
	}
	calls := 0
	deps := Deps{DownloadArtifact: func(context.Context, string, string) ([]byte, error) {
		calls++
		return nil, errors.New("must not download")
	}}
	if _, err := CheckUpdates(context.Background(), deps, UpdateCheckOptions{CurrentToolVersion: "2.3.7"}); !errors.Is(err, ErrOnlineSourceDisabled) {
		t.Fatalf("CheckUpdates err = %v, want ErrOnlineSourceDisabled", err)
	}
	if _, err := DownloadVerifiedToolUpdate(context.Background(), deps, UpdateCheckOptions{TargetOS: "windows", TargetArch: "amd64"}, nil); !errors.Is(err, ErrOnlineSourceDisabled) {
		t.Fatalf("DownloadVerifiedToolUpdate err = %v, want ErrOnlineSourceDisabled", err)
	}
	// A custom manifest URL does not get around it either.
	custom := "https://github.com/someone-else/zteplus/releases/latest/download/manifest.json"
	if _, err := CheckUpdates(context.Background(), deps, UpdateCheckOptions{ManifestURL: custom}); !errors.Is(err, ErrOnlineSourceDisabled) {
		t.Fatalf("CheckUpdates(custom) err = %v, want ErrOnlineSourceDisabled", err)
	}
	if _, err := DownloadVerifiedToolUpdate(context.Background(), deps, UpdateCheckOptions{ManifestURL: custom, TargetOS: "linux", TargetArch: "amd64"}, nil); !errors.Is(err, ErrOnlineSourceDisabled) {
		t.Fatalf("DownloadVerifiedToolUpdate(custom) err = %v, want ErrOnlineSourceDisabled", err)
	}
	if _, err := stageInstallArtifacts(context.Background(), deps, InstallOptions{ManifestURL: custom}, nil); !errors.Is(err, ErrOnlineSourceDisabled) {
		t.Fatalf("stageInstallArtifacts(custom) err = %v, want ErrOnlineSourceDisabled", err)
	}
	if calls != 0 {
		t.Fatalf("downloads attempted = %d, want 0", calls)
	}
	if len(DefaultGitHubMirrorPrefixes) != 0 {
		t.Fatalf("mirror prefixes = %v, want none", DefaultGitHubMirrorPrefixes)
	}
	if _, ok := OfficialCDNURL("https://github.com/kongjue/knet/releases/download/v1/zteplus.xz"); ok {
		t.Fatal("no CDN configured, but OfficialCDNURL mapped a URL")
	}
	if releasePageURL() != "" {
		t.Fatalf("releasePageURL() = %q, want empty", releasePageURL())
	}
	// Online install without a local package has nothing to fetch.
	if _, err := stageInstallArtifacts(context.Background(), deps, InstallOptions{}, nil); !errors.Is(err, ErrLocalPackageValidation) {
		t.Fatalf("stageInstallArtifacts err = %v, want ErrLocalPackageValidation", err)
	}
}

func TestReleasePageDerivedFromConfiguredManifest(t *testing.T) {
	withoutReleaseSource(t)
	DefaultManifestURL = "https://github.com/kongjue/knet/releases/latest/download/manifest.json"
	if got := releasePageURL(); got != "https://github.com/kongjue/knet/releases/latest" {
		t.Fatalf("releasePageURL() = %q", got)
	}
	if !isOfficialManifestURL("https://github.com/kongjue/knet/releases/download/v1/manifest.json") {
		t.Fatal("configured repo release must be official")
	}
	if isOfficialManifestURL("https://github.com/someone-else/zteplus/releases/latest/download/manifest.json") {
		t.Fatal("another repo must not be official")
	}
}

// The shipped defaults in release_source.go must stay empty; only a build may
// inject a source.
func TestShippedReleaseSourceDefaultsAreEmpty(t *testing.T) {
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, "release_source.go", nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, decl := range f.Decls {
		gd, ok := decl.(*ast.GenDecl)
		if !ok || gd.Tok != token.VAR {
			continue
		}
		for _, spec := range gd.Specs {
			vs := spec.(*ast.ValueSpec)
			for i, name := range vs.Names {
				switch name.Name {
				case "DefaultManifestURL", "DefaultOfficialCDNBase", "DefaultReleasePageURL", "DefaultMirrorPrefixes":
					lit, ok := vs.Values[i].(*ast.BasicLit)
					if !ok {
						t.Fatalf("%s must be a string literal", name.Name)
					}
					v, _ := strconv.Unquote(lit.Value)
					if v != "" {
						t.Fatalf("%s ships as %q, want empty", name.Name, v)
					}
					seen[name.Name] = true
				}
			}
		}
	}
	if len(seen) != 4 {
		t.Fatalf("found %v, want all four release source vars", seen)
	}
}

func TestBuiltinReleaseKeyIsKNetKey(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "release.pub"))
	if err != nil {
		t.Skipf("release.pub not available: %v", err)
	}
	if got, want := BuiltinReleasePublicKey, strings.TrimSpace(string(raw)); got != want {
		t.Fatalf("BuiltinReleasePublicKey = %q, want release.pub %q", got, want)
	}
}

// No shipped source file may point at the upstream project's downloads,
// website, mirrors or signing key.
func TestNoUpstreamDownloadSourcesInShippedCode(t *testing.T) {
	root := filepath.Join("..", "..")
	banned := []string{
		"github.com/miohalationm/zteplus",
		"zteplus.org",
		"gh-proxy.",
		"wbdmnfgt8eioekednnmvhflo+aucdjqox52k1ljzc+4=",
	}
	exts := map[string]bool{".go": true, ".js": true, ".html": true, ".kt": true, ".swift": true, ".ps1": true, ".sh": true, ".xml": true, ".plist": true, ".yml": true, ".kts": true}
	var hits []string
	err := filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(root, path)
		rel = filepath.ToSlash(rel)
		if info.IsDir() {
			switch rel {
			case "cmd/knet-installer", "cmd/knet-preflight", "android/build", "android/.gradle":
				return filepath.SkipDir
			}
			return nil
		}
		if !exts[filepath.Ext(path)] || strings.HasSuffix(path, "_test.go") || strings.HasSuffix(path, "Tests.swift") || strings.Contains(rel, "/src/test/") {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		low := strings.ToLower(string(data))
		for _, b := range banned {
			if strings.Contains(low, b) {
				hits = append(hits, rel+": "+b)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) > 0 {
		t.Fatalf("upstream download sources in shipped code:\n%s", strings.Join(hits, "\n"))
	}
}

// A local package whose manifest is signed by any other key (such as the
// upstream release key) is never reported as official.
func TestLocalPackageSignedByOtherKeyIsNotOfficial(t *testing.T) {
	dir := t.TempDir()
	pkg := append([]byte{0xfd, '7', 'z', 'X', 'Z', 0}, []byte("payload")...)
	pkgPath := filepath.Join(dir, "zteplus.xz")
	if err := os.WriteFile(pkgPath, pkg, 0o600); err != nil {
		t.Fatal(err)
	}
	sum := fmt.Sprintf("%x", sha256.Sum256(pkg))
	m := releaseManifest{
		Version: "2.3.7", Build: "x", PublishedAt: "2026-01-01T00:00:00Z",
		URL: "https://github.com/someone-else/zteplus/releases/download/v2.3.7/zteplus.xz", SHA256: sum, Size: int64(len(pkg)),
		Files: []releaseEntry{{Kind: "zteplus", Name: "zteplus.xz", SHA256: sum, URL: "https://github.com/someone-else/zteplus/releases/download/v2.3.7/zteplus.xz"}},
	}
	_, other, _ := ed25519.GenerateKey(rand.Reader)
	payload, err := m.canonicalPayload()
	if err != nil {
		t.Fatal(err)
	}
	m.ManifestSignature = base64.StdEncoding.EncodeToString(ed25519.Sign(other, payload))
	raw, _ := json.Marshal(m)
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	info, err := PreviewLocalPackageForProduct(pkgPath, "zteplus")
	if err != nil {
		t.Fatal(err)
	}
	if info.Official {
		t.Fatal("package signed by a foreign key must not be official")
	}
	// The same check with no release source configured.
	withoutReleaseSource(t)
	if info, _ := PreviewLocalPackageForProduct(pkgPath, "zteplus"); info.Official {
		t.Fatal("package signed by a foreign key must not be official without a source")
	}
	// An unsigned manifest is not official either.
	m.ManifestSignature = ""
	raw, _ = json.Marshal(m)
	_ = os.WriteFile(filepath.Join(dir, "manifest.json"), raw, 0o600)
	if info, _ := PreviewLocalPackageForProduct(pkgPath, "zteplus"); info.Official {
		t.Fatal("unsigned manifest must not be official")
	}
}
