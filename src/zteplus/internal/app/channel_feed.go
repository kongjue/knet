package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"

	"zteplus/internal/config"
	"zteplus/internal/model"
	"zteplus/internal/rpkghost"
	"zteplus/internal/server"
)

const (
	homelabBetaFallbackMessage = "测试渠道暂时不可用，当前仅检查正式版更新"
	homelabAheadChannelMessage = "当前运行测试版（高于稳定版），切回稳定版不会自动降级"
	maxReleasesAPIBytes        = 512 << 10
)

// homelabReleasesAPI points to the official KNet GitHub Releases list API for
// per-component discovery. Overridable only in package-internal unit tests.
var homelabReleasesAPI = "https://api.github.com/repos/kongjue/knet/releases?per_page=20"

type githubReleaseAsset struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Size  int64  `json:"size"`
	State string `json:"state"`
}

type githubReleaseItem struct {
	TagName    string               `json:"tag_name"`
	Draft      bool                 `json:"draft"`
	Prerelease bool                 `json:"prerelease"`
	Assets     []githubReleaseAsset `json:"assets"`
}

var (
	errInvalidChannel     = errors.New("不支持的更新渠道，仅支持稳定版（stable）或测试版（beta）")
	errPrereleaseOnStable = errors.New("稳定版渠道不接受测试版清单，请切换测试版渠道后重试")
)

// isPrereleaseVersion reports whether raw is a SemVer version with a prerelease suffix.
func isPrereleaseVersion(raw string) bool {
	v, ok := parseSemver(raw)
	return ok && v.pre != ""
}

// UpdateChannel returns the active normalized release channel ("stable" or "beta").
func (a *App) UpdateChannel() string {
	if a == nil || a.store == nil {
		return config.UpdateChannelStable
	}
	return a.store.Get().Update.EffectiveChannel()
}

func isDefaultHomelabManifestURL(raw string) bool {
	s := strings.TrimSpace(raw)
	return s == "" || s == homelabManifestURL || config.IsOfficialUpdateURL(s)
}

func homelabTagManifestURL(tag string) (string, bool) {
	tag = strings.TrimSpace(tag)
	if tag == "" || strings.ContainsAny(tag, "/\\?#\r\n ") || strings.Contains(tag, "..") {
		return "", false
	}
	u := "https://github.com/kongjue/knet/releases/download/" + url.PathEscape(tag) + "/manifest.json"
	if !isKNetReleaseURL(u) {
		return "", false
	}
	return u, true
}

// A release may contain only the UI. Select the highest eligible base
// release with an uploaded manifest; verify its signature separately.
func (a *App) discoverHomelabManifestURL(ctx context.Context, includeBeta bool) (string, error) {
	reqCtx, cancel := context.WithTimeout(ctx, updateManifestDirectTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, homelabReleasesAPI, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "KNet-Updater")

	baseClient := a.remoteHTTPClient()
	client := *baseClient
	client.CheckRedirect = func(*http.Request, []*http.Request) error {
		return errors.New("unexpected redirect from releases API")
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return "", errNoRelease
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("releases API HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxReleasesAPIBytes+1))
	if err != nil {
		return "", err
	}
	if len(body) > maxReleasesAPIBytes {
		return "", errors.New("releases API 响应过大")
	}
	var releases []githubReleaseItem
	if err := json.Unmarshal(body, &releases); err != nil {
		return "", err
	}
	var bestTag, bestVer, bestURL string
	for _, rel := range releases {
		if rel.Draft || !includeBeta && (rel.Prerelease || rpkghost.IsPrereleaseVersion(rel.TagName)) {
			continue
		}
		tag := strings.TrimSpace(rel.TagName)
		ver := strings.TrimPrefix(strings.TrimPrefix(tag, "v"), "V")
		if _, valid := rpkghost.ComparePluginVersions(tag, "0.0.0"); !valid || !model.ValidProductVersion(ver) {
			continue
		}
		hasManifest := false
		for _, asset := range rel.Assets {
			if asset.Name == "manifest.json" &&
				asset.State == "uploaded" && asset.ID > 0 && asset.Size > 0 && asset.Size <= maxUpdateManifestBytes {
				hasManifest = true
				break
			}
		}
		if !hasManifest {
			continue
		}
		manifestURL, ok := homelabTagManifestURL(tag)
		if !ok {
			continue
		}
		if bestTag == "" || compareReleaseVersions(ver, bestVer) > 0 {
			bestTag = tag
			bestVer = ver
			bestURL = manifestURL
		}
	}
	if bestURL == "" {
		return "", errNoRelease
	}
	return bestURL, nil
}

// resolveAndFetchHomelabManifest resolves the official KNet manifest for the
// requested channel ("stable" or "beta") and verifies its Ed25519 signature.
// When beta channel discovery is temporarily unreachable, it safely falls back
// to the official stable feed and reports channelFallback=true.
func (a *App) resolveAndFetchHomelabManifest(
	ctx context.Context,
	cfg config.Config,
	askedManifestURL string,
	channel string,
) (man server.UpdateManifest, usedURL string, usedMirror string, channelFallback bool, channelMsg string, err error) {
	ch, ok := config.NormalizeUpdateChannel(channel)
	if !ok {
		return server.UpdateManifest{}, "", "", false, "", errInvalidChannel
	}
	rawURL, err := homelabUpdateSource(cfg.Update, askedManifestURL)
	if err != nil {
		return server.UpdateManifest{}, "", "", false, "", err
	}
	usingOfficialDefault := strings.TrimSpace(askedManifestURL) == "" && isDefaultHomelabManifestURL(cfg.Update.ManifestURL)
	keyPath := a.onlineUpdateKey(cfg)

	if usingOfficialDefault && ch == config.UpdateChannelBeta {
		betaURL, discoverErr := a.discoverHomelabManifestURL(ctx, true)
		if discoverErr == nil {
			man, usedMirror, err = a.fetchVerifiedUpdateManifest(ctx, betaURL, keyPath)
			if err == nil {
				return man, betaURL, usedMirror, false, "", nil
			}
			// If fetching the selected beta manifest fails (and is not canceled), fall back to stable.
			if errors.Is(err, context.Canceled) || ctx.Err() != nil {
				return server.UpdateManifest{}, betaURL, "", false, "", err
			}
			discoverErr = err
		}
		if errors.Is(discoverErr, errNoRelease) {
			return server.UpdateManifest{}, homelabManifestURL, "", false, "", errNoRelease
		}
		if errors.Is(discoverErr, context.Canceled) || ctx.Err() != nil {
			return server.UpdateManifest{}, homelabManifestURL, "", false, "", discoverErr
		}
		// Fallback to stable official feed with explicit user-facing notice.
		man, usedMirror, err = a.fetchVerifiedUpdateManifest(ctx, homelabManifestURL, keyPath)
		if err != nil {
			return server.UpdateManifest{}, homelabManifestURL, "", true, homelabBetaFallbackMessage, err
		}
		if isPrereleaseVersion(man.ProductVersion) {
			return server.UpdateManifest{}, homelabManifestURL, "", true, homelabBetaFallbackMessage, errPrereleaseOnStable
		}
		return man, homelabManifestURL, usedMirror, true, homelabBetaFallbackMessage, nil
	}

	man, usedMirror, err = a.fetchVerifiedUpdateManifest(ctx, rawURL, keyPath)
	if usingOfficialDefault && ch == config.UpdateChannelStable && errors.Is(err, errNoRelease) {
		// Latest may be console-only. Never fall back on verification errors.
		found, discoveryErr := a.discoverHomelabManifestURL(ctx, false)
		if discoveryErr != nil {
			return server.UpdateManifest{}, rawURL, "", false, "", discoveryErr
		}
		rawURL = found
		man, usedMirror, err = a.fetchVerifiedUpdateManifest(ctx, rawURL, keyPath)
	}
	if err != nil {
		return server.UpdateManifest{}, rawURL, "", false, "", err
	}
	if usingOfficialDefault && ch == config.UpdateChannelStable && isPrereleaseVersion(man.ProductVersion) {
		return server.UpdateManifest{}, rawURL, "", false, "", errPrereleaseOnStable
	}
	return man, rawURL, usedMirror, false, "", nil
}
