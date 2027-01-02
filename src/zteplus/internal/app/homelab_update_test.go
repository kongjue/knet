package app

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"zteplus/internal/config"
	"zteplus/internal/model"
	"zteplus/internal/server"
	"zteplus/internal/util"
)

func asHomelabBuild(t *testing.T, publicKey string) {
	t.Helper()
	stamp, key, product, build := buildStamp, HomelabReleasePublicKey, model.ProductVersion, model.ProductBuild
	t.Cleanup(func() {
		SetBuildStamp(stamp)
		HomelabReleasePublicKey, model.ProductVersion, model.ProductBuild = key, product, build
	})
	SetBuildStamp("2.3.7+abc")
	model.ProductVersion, model.ProductBuild = "0.8.0", "202612290000"
	HomelabReleasePublicKey = publicKey
}

func testKey(t *testing.T) (string, ed25519.PrivateKey) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(pub), priv
}

// noNetwork fails the test on any outgoing update request.
func noNetwork(t *testing.T) func(*Options) {
	return func(o *Options) {
		o.UpdateHTTPClient = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			t.Errorf("unexpected request to %s", r.URL)
			return nil, errors.New("no network")
		})}
		o.UpdateURLValidator = func(string) error { return nil }
	}
}

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestHomelabDefaultSource(t *testing.T) {
	key, _ := testKey(t)
	asHomelabBuild(t, key)
	a := newFeatureApp(t, nil, noNetwork(t))
	for _, saved := range []string{"", config.DefaultUpdateManifestURL, "https://dl.zteplus.org/latest/manifest.json"} {
		if err := a.store.Update(func(c *config.Config) error { c.Update.ManifestURL = saved; return nil }); err != nil {
			t.Fatal(err)
		}
		a.updateMu.Lock()
		a.updateLastCheck = &server.UpdateCheck{ManifestURL: config.DefaultUpdateManifestURL, LatestVersion: "2.3.9", HasUpdate: true}
		a.updateLastCheckErr = "官方源不可用"
		a.updateMu.Unlock()
		st := a.UpdateStatus()
		if st.DefaultManifestURL != homelabManifestURL || st.LastCheck != nil || st.ManifestURL != homelabManifestURL {
			t.Fatalf("saved source %q: %+v", saved, st)
		}
		if got, err := homelabUpdateSource(a.store.Get().Update, ""); err != nil || got != homelabManifestURL {
			t.Fatalf("source=%q err=%v", got, err)
		}
	}
	official := config.DefaultUpdateManifestURL
	if _, err := a.CheckUpdate(t.Context(), official); !errors.Is(err, errOfficialSource) {
		t.Fatalf("official address in a request: %v", err)
	}
	if _, err := a.UpdateSettings(t.Context(), server.UpdateSettingsPatch{ManifestURL: &official}); !errors.Is(err, errOfficialSource) {
		t.Fatalf("official address in the settings: %v", err)
	}
}

func TestHomelabUpdateWithoutKey(t *testing.T) {
	for name, key := range map[string]string{"none": "", "broken": "x", "official": BuiltinReleasePublicKey} {
		t.Run(name, func(t *testing.T) {
			asHomelabBuild(t, key)
			a := newFeatureApp(t, nil, noNetwork(t))
			own := "https://updates.example.com/manifest.json"
			st, err := a.UpdateSettings(t.Context(), server.UpdateSettingsPatch{ManifestURL: &own})
			if err != nil || st.CheckState != "no_key" || st.ManifestURL != own {
				t.Fatalf("%+v err=%v", st, err)
			}
			if _, err := a.PreviewUpdate(t.Context(), server.UpdatePreviewRequest{Action: "fetch"}); !errors.Is(err, errNoUpdateKey) {
				t.Fatalf("fetch err=%v", err)
			}
			pkg, _ := testBinaryPackage("-manual")
			if _, err := a.PreviewUpdate(t.Context(), server.UpdatePreviewRequest{Data: pkg, Version: "2.3.8-homelab"}); err != nil {
				t.Fatalf("manual upload was refused: %v", err)
			}
		})
	}
}

func TestHomelabUpdateFromOwnSource(t *testing.T) {
	ownKey, ownPriv := testKey(t)
	officialKey, officialPriv := testKey(t)
	builtin := BuiltinReleasePublicKey
	BuiltinReleasePublicKey = officialKey
	t.Cleanup(func() { BuiltinReleasePublicKey = builtin })
	asHomelabBuild(t, ownKey)

	pkg, _ := testBinaryPackage(model.PackageMarker + "KNET-BUILD:0.8.1+202701010000@2.3.8;")
	var man server.UpdateManifest
	var downloads atomic.Int32
	var srv *httptest.Server
	mux := http.NewServeMux()
	mux.HandleFunc("/manifest.json", func(w http.ResponseWriter, r *http.Request) { _ = json.NewEncoder(w).Encode(man) })
	mux.HandleFunc("/zteplus.xz", func(w http.ResponseWriter, r *http.Request) { downloads.Add(1); _, _ = w.Write(pkg) })
	srv = httptest.NewTLSServer(mux)
	defer srv.Close()
	sign := func(product string, manifestKey, packageKey ed25519.PrivateKey) {
		product, build, _ := strings.Cut(product, "+")
		man = server.UpdateManifest{Version: "2.3.8", ProductVersion: product, ProductBuild: build, URL: srv.URL + "/zteplus.xz", SHA256: util.SHA256Hex(pkg), Size: int64(len(pkg)), PublishedAt: "2026-12-29T00:00:00Z"}
		if packageKey != nil {
			man.Signature = base64.StdEncoding.EncodeToString(ed25519.Sign(packageKey, pkg))
		}
		if manifestKey != nil {
			man.ManifestSignature = base64.StdEncoding.EncodeToString(ed25519.Sign(manifestKey, canonicalManifestPayload(man)))
		}
	}
	a := newFeatureApp(t, nil, func(o *Options) {
		o.UpdateHTTPClient = srv.Client()
		o.UpdateURLValidator = func(raw string) error {
			if strings.HasPrefix(raw, srv.URL) {
				return nil
			}
			return errors.New("unexpected address")
		}
	})
	source := srv.URL + "/manifest.json"
	if _, err := a.UpdateSettings(t.Context(), server.UpdateSettingsPatch{ManifestURL: &source}); err != nil {
		t.Fatal(err)
	}
	fetch := server.UpdatePreviewRequest{Action: "fetch", Version: "2.3.9"}

	for _, bad := range []struct {
		name                    string
		version                 string
		manifestKey, packageKey ed25519.PrivateKey
	}{
		{"unsigned", "0.8.1", nil, nil},
		{"unsigned manifest, own package", "0.8.1", nil, ownPriv},
		{"official manifest", "0.8.1", officialPriv, nil},
		{"official version", "", ownPriv, nil},
		{"broken version", "0.8", ownPriv, nil},
	} {
		sign(bad.version, bad.manifestKey, bad.packageKey)
		if check, err := a.CheckUpdate(t.Context(), ""); err == nil {
			t.Errorf("%s: check accepted %+v", bad.name, check)
		}
		if _, err := a.PreviewUpdate(t.Context(), fetch); err == nil {
			t.Errorf("%s: package accepted", bad.name)
		}
	}
	if n := downloads.Load(); n != 0 {
		t.Fatalf("%d packages downloaded before their manifest was trusted", n)
	}
	sign("0.8.1+202701010000", ownPriv, officialPriv)
	if _, err := a.PreviewUpdate(t.Context(), fetch); err == nil {
		t.Error("a package with the official signature was accepted")
	}
	if _, err := a.PreviewUpdate(t.Context(), server.UpdatePreviewRequest{Action: "fetch", URL: srv.URL + "/zteplus.xz", SHA256: man.SHA256}); !errors.Is(err, errDirectPackage) {
		t.Errorf("direct address: %v", err)
	}

	for _, old := range []string{"0.8.0+202612290000", "0.8.0+202612280000", "0.7.9+202701010000"} {
		sign(old, ownPriv, nil)
		if _, err := a.PreviewUpdate(t.Context(), fetch); !errors.Is(err, errOnlineVersion) {
			t.Fatalf("old preview %s: %v", old, err)
		}
	}
	for version, want := range map[string]bool{
		"0.8.0+202612290000": false, "0.8.0+202612290001": true, "0.8.0+202612280000": false, "0.8.0": false,
		"0.7.9+202701010000": false, "0.8.1-rc1": true, "0.8.1+202601010000": true,
	} {
		sign(version, ownPriv, nil)
		if check, err := a.CheckUpdate(t.Context(), ""); err != nil || check.HasUpdate != want || check.CurrentProductVersion != "0.8.0" || !strings.HasPrefix(version, check.LatestProductVersion) {
			t.Errorf("%s: %+v err=%v", version, check, err)
		}
	}
	// A build from before product versions is ours, but older than any other.
	sign("", ownPriv, nil)
	man.Version = "2.3.9-homelab"
	man.ManifestSignature = base64.StdEncoding.EncodeToString(ed25519.Sign(ownPriv, canonicalManifestPayload(man)))
	if check, err := a.CheckUpdate(t.Context(), ""); err != nil || check.HasUpdate {
		t.Errorf("build without a product version: %+v err=%v", check, err)
	}
	// The signature covers the product version.
	sign("0.8.1", ownPriv, nil)
	man.ProductVersion = "0.9.0"
	if check, err := a.CheckUpdate(t.Context(), ""); err == nil {
		t.Errorf("a changed product version was accepted: %+v", check)
	}
	sign("0.9.0", ownPriv, ownPriv)
	if _, err := a.PreviewUpdate(t.Context(), fetch); !errors.Is(err, errOtherPackage) {
		t.Errorf("package and manifest disagree: %v", err)
	}
	own := pkg
	pkg, _ = testBinaryPackage("-unmarked")
	sign("0.8.1", ownPriv, ownPriv)
	if _, err := a.PreviewUpdate(t.Context(), fetch); !errors.Is(err, errOfficialPackage) {
		t.Errorf("a package without our marker: %v", err)
	}
	pkg = own
	sign("0.8.1+202701010000", ownPriv, ownPriv)
	if _, err := a.CheckUpdate(t.Context(), ""); err != nil {
		t.Fatal(err)
	}
	if st := a.UpdateStatus(); st.CheckState != "update_available" || st.LastCheck == nil {
		t.Fatalf("status: %+v", st)
	}
	if p, err := a.PreviewUpdate(t.Context(), server.UpdatePreviewRequest{Action: "fetch"}); err != nil || !p.Signed || p.Version != "2.3.8" || p.ProductVersion != "0.8.1" || p.ProductBuild != "202701010000" || p.CurrentProductVersion != "0.8.0" {
		t.Fatalf("our own release was refused: %+v err=%v", p, err)
	}
	before := model.ProductVersion
	for _, v := range []string{"0.8.1", "0.8.2"} {
		model.ProductVersion = v
		model.ProductBuild = "202701010000"
		if _, err := a.ApplyUpdate(t.Context(), a.updatePending.token); !errors.Is(err, errOnlineVersion) {
			t.Fatalf("stale apply: %v", err)
		}
	}
	oldPkg, _ := testBinaryPackage(model.PackageMarker + "KNET-BUILD:0.7.9+202612280000@2.3.7;")
	oldPreview, err := a.PreviewUpdate(t.Context(), server.UpdatePreviewRequest{Data: oldPkg})
	if err != nil {
		t.Fatal(err)
	}
	warned := false
	for _, check := range oldPreview.Checks {
		if check.ID == "version" && check.Status == "warn" {
			warned = true
		}
	}
	if !warned {
		t.Fatal("missing manual downgrade warning")
	}
	model.ProductBuild = "202612290000"
	model.ProductVersion = before
	for name, key := range map[string]ed25519.PrivateKey{"own": ownPriv, "official": officialPriv} {
		sig := base64.StdEncoding.EncodeToString(ed25519.Sign(key, pkg))
		if _, err := a.PreviewUpdate(t.Context(), server.UpdatePreviewRequest{Data: pkg, Signature: sig}); err != nil {
			t.Errorf("manual upload with the %s signature was refused: %v", name, err)
		}
	}
	seedUpdatePackage(t, a, oldPkg)
	preview, err := a.PreviewUpdate(t.Context(), fetch)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.ApplyUpdate(t.Context(), preview.Confirm); err != nil {
		t.Fatalf("newer apply: %v", err)
	}
}

// Disabling updates must prevent even the default source from being contacted.
func TestHomelabBackgroundCheckStaysOffline(t *testing.T) {
	key, _ := testKey(t)
	asHomelabBuild(t, key)
	a := newFeatureApp(t, nil, func(o *Options) {
		noNetwork(t)(o)
		o.UpdateCheckInitialDelay, o.UpdateCheckInterval = time.Millisecond, 5*time.Millisecond
	})
	off := false
	if _, err := a.UpdateSettings(t.Context(), server.UpdateSettingsPatch{OnlineEnabled: &off}); err != nil {
		t.Fatal(err)
	}
	a.maybeStartUpdateCheck(t.Context())
	time.Sleep(50 * time.Millisecond)
	if st := a.UpdateStatus(); st.CheckState != "disabled" || st.LastCheckError != "" {
		t.Fatalf("%+v", st)
	}
}

func TestKNetReleaseFallback(t *testing.T) {
	pub, priv := testKey(t)
	asHomelabBuild(t, pub)
	pkg := "verified-package"
	man := server.UpdateManifest{Version: "2.3.7", ProductVersion: "0.9.1", ProductBuild: "202612291900", URL: "https://github.com/kongjue/knet/releases/download/v0.9.1/zteplus.xz", SHA256: util.SHA256Hex([]byte(pkg)), Size: int64(len(pkg))}
	man.ManifestSignature = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, canonicalManifestPayload(man)))
	valid, _ := json.Marshal(man)
	man.ProductBuild = "202612291901"
	invalid, _ := json.Marshal(man)
	for _, good := range []bool{true, false} {
		var attempts atomic.Int32
		a := newFeatureApp(t, nil, func(o *Options) {
			o.UpdateHTTPClient = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
				attempts.Add(1)
				switch r.URL.Host {
				case "github.com", "gh-proxy.org", "edgeone.gh-proxy.org", "gh-proxy.com":
				default:
					t.Errorf("unexpected host %s", r.URL.Host)
				}
				ok := good && r.URL.Host == "edgeone.gh-proxy.org"
				body := string(invalid)
				if ok {
					body = string(valid)
				}
				if strings.HasSuffix(r.URL.Path, ".xz") {
					body = "corrupt"
					if ok {
						body = pkg
					}
				}
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
			})}
		})
		check, err := a.CheckUpdate(t.Context(), "")
		if (err == nil) != good || good && !check.HasUpdate || attempts.Load() < 3 {
			t.Fatalf("check good=%t attempts=%d err=%v", good, attempts.Load(), err)
		}
		f, err := os.Create(filepath.Join(t.TempDir(), "package"))
		if err != nil {
			t.Fatal(err)
		}
		_, err = a.fetchUpdatePackageWithMirrors(t.Context(), man.URL, man.SHA256, "", f)
		f.Close()
		if (err == nil) != good {
			t.Fatalf("package good=%t err=%v", good, err)
		}
		if err := a.validateRemoteURL("https://dl.zteplus.org/latest/manifest.json"); err == nil {
			t.Fatal("upstream host accepted")
		}
	}
}
func TestKNetReleaseMissing(t *testing.T) {
	pub, _ := testKey(t)
	asHomelabBuild(t, pub)
	var calls atomic.Int32
	a := newFeatureApp(t, nil, func(o *Options) {
		o.UpdateHTTPClient = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			calls.Add(1)
			return &http.Response{StatusCode: 404, Body: io.NopCloser(strings.NewReader("")), Header: make(http.Header)}, nil
		})}
	})
	for i := 0; i < 3; i++ {
		check, err := a.CheckUpdate(t.Context(), "")
		if err != nil || !check.NoRelease || check.HasUpdate || check.Notes != "还没有发布可用更新" {
			t.Fatalf("missing release %+v err=%v", check, err)
		}
	}
	if st := a.UpdateStatus(); st.CheckState != "no_release" || st.LastCheckError != "" || st.CheckMessage != errNoRelease.Error() || calls.Load() != 2 {
		t.Fatalf("status=%+v calls=%d", st, calls.Load())
	}
	custom := "https://updates.example.com/manifest.json"
	if _, err := a.UpdateSettings(t.Context(), server.UpdateSettingsPatch{ManifestURL: &custom}); err != nil {
		t.Fatal(err)
	}
	if _, err := a.CheckUpdate(t.Context(), ""); err == nil || calls.Load() != 3 {
		t.Fatalf("custom source 404: %v", err)
	}
}

func TestKNetRedirectPolicy(t *testing.T) {
	pub, _ := testKey(t)
	asHomelabBuild(t, pub)
	for _, host := range []string{"dl.zteplus.org", "release-assets.githubusercontent.com"} {
		var reached bool
		a := newFeatureApp(t, nil, func(o *Options) {
			o.UpdateHTTPClient = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
				if r.URL.Host == "github.com" {
					return &http.Response{StatusCode: 302, Header: http.Header{"Location": {"https://" + host + "/foo"}}, Body: http.NoBody, Request: r}, nil
				}
				reached = true
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("ok")), Request: r}, nil
			})}
		})
		_, err := a.fetchRemote(t.Context(), homelabManifestURL, 1024, io.Discard)
		if allowed := host != "dl.zteplus.org"; reached != allowed || (err == nil) != allowed {
			t.Fatalf("host=%s reached=%v err=%v", host, reached, err)
		}
	}
}
