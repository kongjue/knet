package rpkghost

import (
	"crypto/ed25519"
	"errors"
	"slices"
	"strings"

	"zteplus/internal/model"
	"zteplus/internal/rpkg"
)

// Our builds ship their own proxy plugin and console. The marketplace matches
// packages by plugin ID alone, so upstream's release, or anybody's package
// with the same ID, could take their place. Uploading by hand stays possible.

var errOwnPlugin = errors.New("这个插件是 KNet Console 自己的版本，不能用插件市场里的包替换。需要更换时请手动上传安装包")

// upstreamProxyRepo publishes the original of our proxy plugin.
const upstreamProxyRepo = "longwudf/zteplus-plugin-zteclash"

func ownPlugin(m rpkg.Manifest) bool {
	return m.Console != nil || m.ID == "knet-proxy" || m.ID == "zteclash" ||
		slices.ContainsFunc(m.Provides, func(p rpkg.ProvidedSpec) bool { return p.Capability == "proxy" })
}

// KNetPluginRepo reserves these two names in both directions. A release cannot choose
// its destination via its manifest, or supply its own trust anchor.
func KNetPluginRepo(id string) string {
	switch id {
	case "knet-console":
		return "kongjue/knet"
	case "knet-proxy", "zteclash":
		return "kongjue/knet-proxy"
	}
	return ""
}

// A verified local install can discover updates. Only a successful online
// installation commits a repository and asset ID to the record.
func (m *Manager) updateRepo(rec *pluginRecord) string {
	if !model.OwnBuild() {
		return rec.MarketRepo
	}
	if repo := KNetPluginRepo(rec.Manifest.ID); repo != "" {
		key := m.o.ReleaseKey
		if len(key) != ed25519.PublicKeySize || rec.SignatureStatus != rpkg.SigVerified ||
			!key.Equal(rec.PublisherPubKey) || rec.Publisher != rpkg.Digest(key) ||
			rec.MarketRepo != "" && !strings.EqualFold(rec.MarketRepo, repo) {
			return ""
		}
		return repo
	}
	if ownPlugin(rec.Manifest) && strings.EqualFold(rec.MarketRepo, upstreamProxyRepo) {
		return ""
	}
	return rec.MarketRepo
}

func (m *Manager) checkMarketReplace(existing *managedPlugin, repo string, asset int64, rep *rpkg.Report, key ed25519.PublicKey) error {
	if repo == "" || !model.OwnBuild() {
		return nil
	}
	expected := KNetPluginRepo(rep.Manifest.ID)
	if expected != "" || strings.EqualFold(repo, KNetPluginRepo("knet-console")) || strings.EqualFold(repo, KNetPluginRepo("knet-proxy")) {
		if !strings.EqualFold(repo, expected) || asset <= 0 ||
			len(m.o.ReleaseKey) != ed25519.PublicKeySize || !m.o.ReleaseKey.Equal(key) ||
			rep.SignatureStatus != rpkg.SigVerified || rep.Publisher != rpkg.Digest(key) || rep.Manifest.Files == nil ||
			(rep.Manifest.Arch != rpkg.ArchARM64 && rep.Manifest.Arch != rpkg.ArchAny) {
			return errOwnPlugin
		}
	}
	if existing == nil {
		return nil
	}
	r := existing.rec
	if expected != "" || ownPlugin(r.Manifest) {
		if !strings.EqualFold(m.updateRepo(r), repo) || r.Publisher != rep.Publisher {
			return errOwnPlugin
		}
		if expected != "" && r.Manifest.Arch != rep.Manifest.Arch {
			return errOwnPlugin
		}
	}
	if order, ok := ComparePluginVersions(rep.Manifest.Version, r.Manifest.Version); !ok || order <= 0 {
		return errors.New("在线更新要求安装包版本高于当前版本")
	}
	return nil
}
