package app

import (
	"crypto/ed25519"
	"errors"
	"strings"

	"zteplus/internal/config"
	"zteplus/internal/model"
	"zteplus/internal/server"
)

// Our own builds (model.OwnBuild) take online updates only from our own
// source and only with our own signature. Official builds keep the upstream
// behaviour. A package picked by hand can always be uploaded.

// HomelabReleasePublicKey is our Ed25519 release key (base64, 32 bytes). It is
// empty in the source and set at build time with
// -ldflags "-X zteplus/internal/app.HomelabReleasePublicKey=...". Without it
// online updates stay off.
var HomelabReleasePublicKey = ""

const homelabManifestURL = "https://github.com/kongjue/knet/releases/latest/download/manifest.json"

// homelabKeyRef stands for that key where a key file path is expected.
const homelabKeyRef = "builtin:homelab"

var (
	errNoRelease       = errors.New("还没有发布可用更新")
	errOnlineVersion   = errors.New("在线更新只允许安装更高版本，请手动上传或退回上一版")
	errNoUpdateKey     = errors.New("这个版本没有写入更新公钥，不能在线更新，只支持手动上传安装包")
	errOfficialSource  = errors.New("KNet Console 不使用官方更新源，请填写自己的更新源地址")
	errOfficialPackage = errors.New("更新源提供的不是 KNet Console，已停止安装")
	errUnsignedSource  = errors.New("更新源的发布清单没有签名，已停止更新")
	errOtherPackage    = errors.New("下载的安装包与发布清单写的产品版本不一致，已停止安装")
	errDirectPackage   = errors.New("KNet Console 只能从更新源安装，或手动上传安装包")
)

func homelabBuild() bool { return model.OwnBuild() }

// homelabKey returns nil when no usable key was built in. The official key is
// refused as well, so a build mistake cannot open the door to upstream.
func homelabKey() ed25519.PublicKey {
	text := strings.TrimSpace(HomelabReleasePublicKey)
	if text == "" {
		return nil
	}
	key, err := DecodeEd25519PublicKey(text)
	if err != nil {
		return nil
	}
	if official, err := DecodeEd25519PublicKey(BuiltinReleasePublicKey); err == nil && key.Equal(official) {
		return nil
	}
	return key
}

// homelabUpdateSource returns the manifest address to use; asked is an address
// given with the request and may be empty.
func homelabUpdateSource(cfg config.UpdateConfig, asked string) (string, error) {
	if asked = strings.TrimSpace(asked); config.IsOfficialUpdateURL(asked) {
		return "", errOfficialSource
	}
	source := asked
	if source == "" {
		source = strings.TrimSpace(cfg.ManifestURL)
	}
	// Unset or inherited upstream settings use the KNet default.
	if source == "" || config.IsOfficialUpdateURL(source) {
		source = homelabManifestURL
	}
	if homelabKey() == nil {
		return "", errNoUpdateKey
	}
	return source, nil
}

// onlineUpdateKey names the key for everything an update source delivers.
func (a *App) onlineUpdateKey(cfg config.Config) string {
	if homelabBuild() {
		return homelabKeyRef
	}
	return a.updatePublicKeyPath(cfg)
}

// checkHomelabManifest runs after signature verification, which upstream skips
// for a manifest without any signature.
func checkHomelabManifest(man server.UpdateManifest) error {
	switch {
	case !homelabBuild():
		return nil
	case strings.TrimSpace(man.ManifestSignature) == "":
		return errUnsignedSource
	case !manifestRelease(man).own || config.IsOfficialUpdateURL(man.URL):
		return errOfficialPackage
	}
	return nil
}

// homelabUpdateStatus drops whatever refers to the official source, including
// results an earlier build left behind.
func homelabUpdateStatus(out *server.UpdateStatus, cfg config.UpdateConfig) {
	out.DefaultManifestURL = homelabManifestURL
	out.Channel = cfg.EffectiveChannel()
	out.AvailableChannels = []string{config.UpdateChannelStable, config.UpdateChannelBeta}
	out.IsPrerelease = isPrereleaseVersion(model.ProductVersion)
	if strings.TrimSpace(out.ManifestURL) == "" || config.IsOfficialUpdateURL(out.ManifestURL) {
		out.ManifestURL = homelabManifestURL
	}
	source, err := homelabUpdateSource(cfg, "")
	if last := out.LastCheck; last != nil {
		validURL := last.ManifestURL == source || (source == homelabManifestURL && isKNetReleaseURL(last.ManifestURL))
		validChannel := last.Channel == "" || last.Channel == out.Channel
		if !validURL || !validChannel || (!last.NoRelease && last.LatestProductVersion == "" && !model.IsHomelabBuild(last.LatestVersion)) {
			out.LastCheck = nil
			if out.CheckState == "update_available" || out.CheckState == "up_to_date" {
				out.CheckState = "unchecked"
			}
		} else {
			out.ChannelFallback = last.ChannelFallback
			out.ChannelMessage = last.ChannelMessage
		}
	}
	if !out.OnlineEnabled {
		return
	}
	if err == nil {
		if out.LastCheck != nil && out.LastCheck.NoRelease && out.LastCheckError == "" {
			out.CheckState = "no_release"
			out.CheckMessage = errNoRelease.Error()
		}
		return
	}
	out.AutoCheck, out.LastCheck, out.LastCheckError = false, nil, ""
	out.CheckState, out.CheckMessage = "no_source", err.Error()
	if errors.Is(err, errNoUpdateKey) {
		out.CheckState = "no_key"
	}
}

func checkOnlineVersion(source, product, build string) error {
	if !homelabBuild() || source != "fetch" {
		return nil
	}
	next := relVer{product: product, build: build, own: true}
	if !model.ValidProductVersion(product) || next.compare(currentRelease()) <= 0 {
		return errOnlineVersion
	}
	return nil
}
