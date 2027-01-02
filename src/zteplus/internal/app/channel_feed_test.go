package app

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	"zteplus/internal/config"
	"zteplus/internal/model"
	"zteplus/internal/server"
	"zteplus/internal/util"
)

func signedKNetManifest(t *testing.T, priv ed25519.PrivateKey, product, build, pkgURL string, pkg []byte) []byte {
	t.Helper()
	man := server.UpdateManifest{
		Version:        "2.3.7",
		ProductVersion: product,
		ProductBuild:   build,
		PublishedAt:    "2026-12-30T04:00:00Z",
		URL:            pkgURL,
		SHA256:         util.SHA256Hex(pkg),
		Size:           int64(len(pkg)),
		Notes:          "测试发布说明",
	}
	man.ManifestSignature = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, canonicalManifestPayload(man)))
	raw, err := json.Marshal(man)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestReleaseChannelMigrationAndSwitchNoSideEffects(t *testing.T) {
	pub, _ := testKey(t)
	asHomelabBuild(t, pub)
	a := newFeatureApp(t, nil, noNetwork(t))

	// Legacy empty or unknown channel migrates safely to stable.
	if st := a.UpdateStatus(); st.Channel != config.UpdateChannelStable || len(st.AvailableChannels) != 2 {
		t.Fatalf("default channel=%q available=%v", st.Channel, st.AvailableChannels)
	}
	if err := a.store.Update(func(c *config.Config) error { c.Update.Channel = "nightly-unknown"; return nil }); err != nil {
		t.Fatal(err)
	}
	if ch := a.UpdateChannel(); ch != config.UpdateChannelStable {
		t.Fatalf("legacy unknown channel migrated to %q, want stable", ch)
	}

	// Invalid channel PATCH is rejected without modifying config.
	bad := "canary"
	if _, err := a.UpdateSettings(t.Context(), server.UpdateSettingsPatch{Channel: &bad}); !errors.Is(err, errInvalidChannel) {
		t.Fatalf("invalid channel err=%v, want errInvalidChannel", err)
	}

	// Switching to beta and back to stable does not contact network, restart, downgrade, or auto-install.
	beta := config.UpdateChannelBeta
	st, err := a.UpdateSettings(t.Context(), server.UpdateSettingsPatch{Channel: &beta})
	if err != nil || st.Channel != config.UpdateChannelBeta || st.Pending {
		t.Fatalf("switch beta: %+v err=%v", st, err)
	}
	stable := config.UpdateChannelStable
	st, err = a.UpdateSettings(t.Context(), server.UpdateSettingsPatch{Channel: &stable})
	if err != nil || st.Channel != config.UpdateChannelStable || st.Pending {
		t.Fatalf("switch stable: %+v err=%v", st, err)
	}
}

func TestBetaChannelSemverDiscoveryAndPerChannelCache(t *testing.T) {
	pub, priv := testKey(t)
	asHomelabBuild(t, pub)
	model.ProductVersion, model.ProductBuild = "0.8.3", "202612290000"

	pkgStable := []byte("stable-pkg-bytes")
	pkgBeta10 := []byte("beta10-pkg-bytes")
	stableManifest := signedKNetManifest(t, priv, "0.8.3", "202612290000", "https://github.com/kongjue/knet/releases/download/v0.8.3/zteplus.xz", pkgStable)
	beta10Manifest := signedKNetManifest(t, priv, "0.8.4-beta.10", "202612301200", "https://github.com/kongjue/knet/releases/download/v0.8.4-beta.10/zteplus.xz", pkgBeta10)

	// Releases list includes draft (ignored), missing-manifest (ignored), beta.2, beta.10, and stable 0.8.3.
	// SemVer 2.0.0 must select 0.8.4-beta.10 over 0.8.4-beta.2 and 0.8.3.
	releasesJSON := `[
		{"tag_name":"v0.9.0-beta.1","draft":true,"prerelease":true,"assets":[{"id":1,"name":"manifest.json","size":512,"state":"uploaded"}]},
		{"tag_name":"v0.8.5-beta.1","draft":false,"prerelease":true,"assets":[{"id":2,"name":"zteplus.xz","size":1024,"state":"uploaded"}]},
		{"tag_name":"v0.8.4-beta.2","draft":false,"prerelease":true,"assets":[{"id":3,"name":"manifest.json","size":512,"state":"uploaded"}]},
		{"tag_name":"v0.8.4-beta.10","draft":false,"prerelease":true,"assets":[{"id":4,"name":"manifest.json","size":512,"state":"uploaded"}]},
		{"tag_name":"v0.8.3","draft":false,"prerelease":false,"assets":[{"id":5,"name":"manifest.json","size":512,"state":"uploaded"}]}
	]`

	var apiCalls atomic.Int32
	a := newFeatureApp(t, nil, func(o *Options) {
		o.UpdateHTTPClient = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			switch r.URL.String() {
			case homelabManifestURL:
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(string(stableManifest)))}, nil
			case homelabReleasesAPI:
				apiCalls.Add(1)
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(releasesJSON))}, nil
			case "https://github.com/kongjue/knet/releases/download/v0.8.4-beta.10/manifest.json":
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(string(beta10Manifest)))}, nil
			default:
				t.Errorf("unexpected URL requested: %s", r.URL.String())
				return &http.Response{StatusCode: 404, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(""))}, nil
			}
		})}
	})

	// 1. On stable channel, sees 0.8.3 (up to date, no prerelease).
	chkStable, err := a.CheckUpdate(t.Context(), "")
	if err != nil || chkStable.HasUpdate || chkStable.Channel != config.UpdateChannelStable || chkStable.LatestProductVersion != "0.8.3" {
		t.Fatalf("stable check=%+v err=%v", chkStable, err)
	}

	// 2. Switch to beta channel -> sees 0.8.4-beta.10 (SemVer numeric comparison: 10 > 2).
	beta := config.UpdateChannelBeta
	if _, err := a.UpdateSettings(t.Context(), server.UpdateSettingsPatch{Channel: &beta}); err != nil {
		t.Fatal(err)
	}
	chkBeta, err := a.CheckUpdate(t.Context(), "")
	if err != nil || !chkBeta.HasUpdate || chkBeta.Channel != config.UpdateChannelBeta || chkBeta.LatestProductVersion != "0.8.4-beta.10" || !chkBeta.LatestIsPrerelease {
		t.Fatalf("beta check=%+v err=%v", chkBeta, err)
	}

	// 3. Switch back to stable -> per-channel cache returns stable view, never leaks beta update!
	stable := config.UpdateChannelStable
	st, err := a.UpdateSettings(t.Context(), server.UpdateSettingsPatch{Channel: &stable})
	if err != nil {
		t.Fatal(err)
	}
	if st.Channel != config.UpdateChannelStable || st.CheckState != "up_to_date" || st.LastCheck == nil || st.LastCheck.LatestProductVersion != "0.8.3" {
		t.Fatalf("per-channel cache leaked across channels: %+v", st)
	}
}

func TestStableChannelRejectsPrereleaseAndNeverDowngradesBeta(t *testing.T) {
	pub, priv := testKey(t)
	asHomelabBuild(t, pub)
	pkg := []byte("pkg")
	betaMan := signedKNetManifest(t, priv, "0.8.4-beta.1", "202612300100", "https://github.com/kongjue/knet/releases/download/v0.8.4-beta.1/zteplus.xz", pkg)
	stableMan := signedKNetManifest(t, priv, "0.8.3", "202612290000", "https://github.com/kongjue/knet/releases/download/v0.8.3/zteplus.xz", pkg)

	var body atomic.Value
	body.Store(string(betaMan))
	a := newFeatureApp(t, nil, func(o *Options) {
		o.UpdateHTTPClient = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body.Load().(string)))}, nil
		})}
	})

	// Defense-in-depth: official stable channel refuses a prerelease manifest.
	if _, err := a.CheckUpdate(t.Context(), ""); !errors.Is(err, errPrereleaseOnStable) {
		t.Fatalf("stable accepted prerelease manifest: err=%v", err)
	}

	// User running 0.8.4-beta.1 switches back to stable where latest is 0.8.3 -> no downgrade!
	model.ProductVersion, model.ProductBuild = "0.8.4-beta.1", "202612300100"
	body.Store(string(stableMan))
	chk, err := a.CheckUpdate(t.Context(), "")
	if err != nil || chk.HasUpdate || chk.Comparison >= 0 || !strings.Contains(chk.ChannelMessage, "不会自动降级") {
		t.Fatalf("ahead-of-stable check=%+v err=%v", chk, err)
	}
	if _, err := a.PreviewUpdate(t.Context(), server.UpdatePreviewRequest{Action: "fetch"}); !errors.Is(err, errOnlineVersion) {
		t.Fatalf("online fetch must refuse downgrade from beta to older stable: err=%v", err)
	}
}

func TestBetaChannelUnavailableFallsBackToStableWithNotice(t *testing.T) {
	pub, priv := testKey(t)
	asHomelabBuild(t, pub)
	model.ProductVersion, model.ProductBuild = "0.8.2", "202612280000"
	pkg := []byte("stable-083")
	stableMan := signedKNetManifest(t, priv, "0.8.3", "202612290000", "https://github.com/kongjue/knet/releases/download/v0.8.3/zteplus.xz", pkg)

	a := newFeatureApp(t, nil, func(o *Options) {
		o.UpdateHTTPClient = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			if r.URL.String() == homelabReleasesAPI {
				return &http.Response{StatusCode: 403, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("rate limited"))}, nil
			}
			if r.URL.String() == homelabManifestURL {
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(string(stableMan)))}, nil
			}
			return &http.Response{StatusCode: 404, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(""))}, nil
		})}
	})

	beta := config.UpdateChannelBeta
	if _, err := a.UpdateSettings(t.Context(), server.UpdateSettingsPatch{Channel: &beta}); err != nil {
		t.Fatal(err)
	}
	chk, err := a.CheckUpdate(t.Context(), "")
	if err != nil || !chk.ChannelFallback || chk.ChannelMessage == "" || !chk.HasUpdate || chk.LatestProductVersion != "0.8.3" {
		t.Fatalf("beta fallback check=%+v err=%v", chk, err)
	}
	st := a.UpdateStatus()
	if !st.ChannelFallback || st.ChannelMessage == "" {
		t.Fatalf("status lost fallback notice: %+v", st)
	}
}

func TestStableBaseSkipsConsoleOnlyLatest(t *testing.T) {
	pub, priv := testKey(t)
	asHomelabBuild(t, pub)
	model.ProductVersion = "0.8.3"
	manifest := signedKNetManifest(t, priv, "0.9.0", "202701010100", "https://github.com/kongjue/knet/releases/download/v0.9.0/zteplus.xz", []byte("fixture"))
	a := newFeatureApp(t, nil, func(o *Options) {
		o.UpdateHTTPClient = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			code := 200
			body := ""
			switch r.URL.String() {
			case homelabManifestURL:
				code = 404
			case homelabReleasesAPI:
				body = `[
     {"tag_name":"v0.9.3-beta.1","assets":[{"id":4,"name":"manifest.json","size":123,"state":"uploaded"}]},
     {"tag_name":"v0.9.2","prerelease":true,"assets":[{"id":3,"name":"manifest.json","size":123,"state":"uploaded"}]},
     {"tag_name":"v0.9.1","assets":[{"id":2,"name":"knet-console-0.9.1-any.kpkg","size":123,"state":"uploaded"}]},
     {"tag_name":"v0.9.0","assets":[{"id":1,"name":"manifest.json","size":123,"state":"uploaded"}]}]`
			case "https://github.com/kongjue/knet/releases/download/v0.9.0/manifest.json":
				body = string(manifest)
			default:
				t.Errorf("unexpected request %s", r.URL)
				code = 404
			}
			return &http.Response{StatusCode: code, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
		})}
	})
	chk, err := a.CheckUpdate(t.Context(), "")
	if err != nil || !chk.HasUpdate || chk.LatestProductVersion != "0.9.0" {
		t.Fatalf("check=%+v err=%v", chk, err)
	}
}
