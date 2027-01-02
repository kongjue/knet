package server

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"zteplus/internal/config"
	"zteplus/internal/model"
	"zteplus/internal/rpkg"
	"zteplus/internal/rpkghost"
	"zteplus/web"
)

type marketUpdater interface {
	MarketClient() *http.Client
	TryPackageWork() (func(), bool)
	PluginUpdateTargets() []rpkghost.UpdateTarget
	PluginUpdateStatus(rpkghost.UpdateTarget, string)
	PluginAutoInstall(context.Context, rpkghost.UpdateTarget, int64, io.ReaderAt, int64) error
}

type marketUpdateResultRecorder interface {
	PluginUpdateResult(rpkghost.UpdateTarget, string, string)
}

type marketUpdateMetaRecorder interface {
	PluginUpdateMeta(rpkghost.UpdateTarget, rpkghost.UpdateMeta)
}

func recordPluginUpdateMeta(b marketUpdater, t rpkghost.UpdateTarget, meta rpkghost.UpdateMeta) {
	if rec, ok := b.(marketUpdateMetaRecorder); ok {
		rec.PluginUpdateMeta(t, meta)
		return
	}
	if rec, ok := b.(marketUpdateResultRecorder); ok {
		rec.PluginUpdateResult(t, meta.Status, meta.LatestVersion)
		return
	}
	b.PluginUpdateStatus(t, meta.Status)
}

func sortUpdateTargets(targets []rpkghost.UpdateTarget) []rpkghost.UpdateTarget {
	embedded := web.HasEmbeddedConsole()
	out := make([]rpkghost.UpdateTarget, 0, len(targets))
	for _, t := range targets {
		if embedded {
			id := strings.ToLower(strings.TrimSpace(t.ID))
			if id == "knet-console" || id == "homelab-ui" {
				continue
			}
		}
		out = append(out, t)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].IsRuntime != out[j].IsRuntime {
			return out[i].IsRuntime
		}
		return false
	})
	return out
}

func (s *Server) commitPluginUpdateMeta(b marketUpdater, t rpkghost.UpdateTarget, meta rpkghost.UpdateMeta, seq uint64) {
	if s != nil && seq > 0 {
		s.pluginUpdateSeqMu.Lock()
		if s.pluginUpdateSeqMap == nil {
			s.pluginUpdateSeqMap = map[string]uint64{}
		}
		if seq < s.pluginUpdateSeqMap[t.ID] {
			s.pluginUpdateSeqMu.Unlock()
			return
		}
		s.pluginUpdateSeqMap[t.ID] = seq
		s.pluginUpdateSeqMu.Unlock()
	}
	recordPluginUpdateMeta(b, t, meta)
}

func (s *Server) commitPluginUpdateResult(b marketUpdater, t rpkghost.UpdateTarget, status, latestVersion string, seq uint64) {
	s.commitPluginUpdateMeta(b, t, rpkghost.UpdateMeta{Status: status, LatestVersion: latestVersion}, seq)
}

func (s *Server) checkUpdates(ctx context.Context) {
	b, ok := s.be.(marketUpdater)
	if !ok {
		return
	}
	timer := time.NewTimer(2 * time.Minute)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		for _, t := range sortUpdateTargets(b.PluginUpdateTargets()) {
			if ctx.Err() != nil {
				return
			}
			seq := s.pluginUpdateSeq.Add(1)
			c := prepareMarketDownloadClient(b.MarketClient())
			c.Jar = nil
			check, done := context.WithTimeout(ctx, marketMetaTimeout+marketDownloadMaxTimeout+marketInstallTimeout)
			meta := s.checkReleaseMetaWithSeq(check, c, b, t, true, seq)
			done()
			s.commitPluginUpdateMeta(b, t, meta, seq)
		}
		timer.Reset(24 * time.Hour)
	}
}

type pluginUpdateCheckItem struct {
	ID                 string `json:"id"`
	Repo               string `json:"repo"`
	CurrentVersion     string `json:"current_version,omitempty"`
	LatestVersion      string `json:"latest_version,omitempty"`
	Channel            string `json:"channel,omitempty"`
	Comparison         int    `json:"comparison,omitempty"`
	LatestIsPrerelease bool   `json:"latest_is_prerelease,omitempty"`
	ChannelFallback    bool   `json:"channel_fallback,omitempty"`
	Status             string `json:"status"`
	TimedOut           bool   `json:"timed_out,omitempty"`
}

type pluginUpdateCheckResp struct {
	Checked   int                     `json:"checked"`
	Available int                     `json:"available"`
	Failed    int                     `json:"failed"`
	Items     []pluginUpdateCheckItem `json:"items"`
}

// handleRPKGCheckUpdates performs an on-demand read-only update check across
// all marketplace-tracked installed plugins without triggering auto-install.
func (s *Server) handleRPKGCheckUpdates(w http.ResponseWriter, r *http.Request) {
	b, ok := s.be.(marketUpdater)
	if !ok {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "插件更新检查暂不可用")
		return
	}
	s.pluginUpdateCheckMu.Lock()
	if s.pluginUpdateChecking {
		s.pluginUpdateCheckMu.Unlock()
		writeError(w, http.StatusConflict, "busy", "正在检查插件更新，请稍候")
		return
	}
	s.pluginUpdateChecking = true
	s.pluginUpdateCheckMu.Unlock()
	defer func() {
		s.pluginUpdateCheckMu.Lock()
		s.pluginUpdateChecking = false
		s.pluginUpdateCheckMu.Unlock()
	}()

	targets := sortUpdateTargets(b.PluginUpdateTargets())
	if len(targets) == 0 {
		writeJSON(w, http.StatusOK, pluginUpdateCheckResp{Items: []pluginUpdateCheckItem{}})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()

	client := prepareMarketMetaClient(b.MarketClient())
	client.Jar = nil

	results := make([]pluginUpdateCheckItem, len(targets))
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup
	for i, t := range targets {
		wg.Add(1)
		go func(idx int, target rpkghost.UpdateTarget) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				results[idx] = pluginUpdateCheckItem{
					ID:             target.ID,
					Repo:           target.Repo,
					CurrentVersion: target.Version,
					Status:         "failed",
					TimedOut:       ctx.Err() == context.DeadlineExceeded,
				}
				return
			}
			seq := s.pluginUpdateSeq.Add(1)
			meta := s.checkReleaseMetaWithSeq(ctx, client, b, target, false, seq)
			checkErr := ctx.Err()
			if checkErr != nil {
				meta = rpkghost.UpdateMeta{Status: "failed", Channel: meta.Channel}
			} else {
				s.commitPluginUpdateMeta(b, target, meta, seq)
			}
			results[idx] = pluginUpdateCheckItem{
				ID:                 target.ID,
				Repo:               target.Repo,
				CurrentVersion:     target.Version,
				LatestVersion:      meta.LatestVersion,
				Channel:            meta.Channel,
				Comparison:         meta.Comparison,
				LatestIsPrerelease: meta.LatestIsPrerelease,
				ChannelFallback:    meta.ChannelFallback,
				Status:             meta.Status,
				TimedOut:           checkErr == context.DeadlineExceeded,
			}
		}(i, t)
	}
	wg.Wait()

	resp := pluginUpdateCheckResp{
		Checked: len(results),
		Items:   results,
	}
	for _, it := range results {
		switch it.Status {
		case "available", "manual":
			resp.Available++
		case "failed":
			resp.Failed++
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

func checkRelease(ctx context.Context, c *http.Client, b marketUpdater, t rpkghost.UpdateTarget) string {
	status, _ := checkReleaseDetailed(ctx, c, b, t, true)
	return status
}

func checkReleaseDetailed(ctx context.Context, c *http.Client, b marketUpdater, t rpkghost.UpdateTarget, allowAutoInstall bool) (string, string) {
	return (&Server{}).checkReleaseDetailed(ctx, c, b, t, allowAutoInstall)
}

func (s *Server) checkReleaseDetailed(ctx context.Context, c *http.Client, b marketUpdater, t rpkghost.UpdateTarget, allowAutoInstall bool) (string, string) {
	return s.checkReleaseDetailedWithSeq(ctx, c, b, t, allowAutoInstall, 0)
}

func (s *Server) checkReleaseDetailedWithSeq(ctx context.Context, c *http.Client, b marketUpdater, t rpkghost.UpdateTarget, allowAutoInstall bool, seq uint64) (string, string) {
	meta := s.checkReleaseMetaWithSeq(ctx, c, b, t, allowAutoInstall, seq)
	return meta.Status, meta.LatestVersion
}

func (s *Server) checkReleaseMetaWithSeq(ctx context.Context, c *http.Client, b marketUpdater, t rpkghost.UpdateTarget, allowAutoInstall bool, seq uint64) rpkghost.UpdateMeta {
	if !validRepo(t.Repo) {
		return rpkghost.UpdateMeta{Status: "manual"}
	}
	channel := effectiveMarketRepoChannel(t.Repo, "", s.systemUpdateChannel())
	pinned := model.OwnBuild() && t.Repo == rpkghost.KNetPluginRepo(t.ID)
	missingKey := t.ID + "@" + channel
	if pinned {
		s.marketCache.mu.Lock()
		missing := time.Now().Before(s.marketCache.missingKNet[missingKey])
		s.marketCache.mu.Unlock()
		if missing {
			return rpkghost.UpdateMeta{Status: "no_release", Channel: channel}
		}
	}
	metaCtx, metaCancel := context.WithTimeout(ctx, marketMetaTimeout)
	mirrorBudget := marketMirrorHeaderTimeout
	if !allowAutoInstall {
		// Leave room for direct GitHub fallback across multiple batches of four
		// while giving domestic broadband enough headroom for cold-miss RTT.
		mirrorBudget = min(mirrorBudget, 3*time.Second)
	}
	rel, metaErr := fetchMarketReleaseForChannelWithBudget(metaCtx, c, t.Repo, channel, nil, mirrorBudget)
	metaCancel()
	if pinned && errors.Is(metaErr, errMarketNotFound) {
		s.marketCache.mu.Lock()
		if s.marketCache.missingKNet == nil {
			s.marketCache.missingKNet = make(map[string]time.Time)
		}
		s.marketCache.missingKNet[missingKey] = time.Now().Add(15 * time.Minute)
		s.marketCache.mu.Unlock()
		return rpkghost.UpdateMeta{Status: "no_release", Channel: channel}
	}
	if metaErr != nil || rel.Tag == "" {
		return rpkghost.UpdateMeta{Status: "failed", Channel: channel}
	}
	s.marketCache.putReleaseForChannelIfNewer(t.Repo, channel, rel, seq)
	latest := strings.TrimSpace(rel.Tag)
	order, comparable := rpkghost.ComparePluginVersions(rel.Tag, t.Version)
	baseMeta := rpkghost.UpdateMeta{
		LatestVersion:      latest,
		Channel:            channel,
		Comparison:         order,
		LatestIsPrerelease: rel.Prerelease,
		ChannelFallback:    rel.ChannelFallback,
	}
	if comparable && order <= 0 {
		baseMeta.Status = "current"
		return baseMeta
	}
	isUSB := t.StorageLocation == rpkghost.StorageUSB
	maxPkgCap := int64(rpkg.MaxPackage)
	if isUSB {
		maxPkgCap = rpkghost.USBMaxPackage
	}
	var rpkgs []marketAsset
	hasAnyRPKG := false
	for _, a := range rel.Assets {
		name := strings.ToLower(a.Name)
		if a.State != "uploaded" || a.ID <= 0 || !rpkg.IsPackageName(name) || a.Size <= 0 {
			continue
		}
		arch, _ := classifyMarketAsset(a.Name)
		if arch != "" && arch != "any" && arch != marketHostArch() {
			continue
		}
		hasAnyRPKG = true
		if a.ID == t.AssetID {
			baseMeta.Status = "current"
			return baseMeta
		}
		if a.Size > maxPkgCap {
			continue
		}
		rpkgs = append(rpkgs, a)
	}
	if !hasAnyRPKG {
		baseMeta.Status = "current"
		baseMeta.LatestVersion = ""
		return baseMeta
	}
	if !comparable {
		baseMeta.Status = "available"
		return baseMeta
	}
	if len(rpkgs) == 0 {
		baseMeta.Status = "manual"
		return baseMeta
	}
	// Never auto-install prerelease/beta versions.
	if isKNetConsoleRepo(t.Repo) || !allowAutoInstall || !t.Auto || !t.Verified || channel == config.UpdateChannelBeta || rel.Prerelease {
		baseMeta.Status = "available"
		return baseMeta
	}
	candidates := make([]marketAsset, 0, len(rpkgs))
	for _, a := range rpkgs {
		_, vTag := classifyMarketAsset(a.Name)
		if t.RequiresSharedRuntime {
			if vTag != "shared" {
				continue
			}
		} else if vTag == "shared" {
			continue
		}
		candidates = append(candidates, a)
	}
	if len(candidates) == 0 {
		baseMeta.Status = "manual"
		return baseMeta
	}
	internalReclaimable := t.DiskBytes
	if isUSB {
		internalReclaimable = 0
	}
	host := marketHostInfoWithRepo(b, internalReclaimable, nil, false, t.Repo)
	if isUSB {
		if !host.USBBound || host.USBFreeBytes < 0 {
			baseMeta.Status = "manual"
			return baseMeta
		}
		// Dual-slot USB upgrades keep the live slot intact while staging the new slot,
		// so do not credit live t.DiskBytes against available USB free space.
	}
	_, rec, _, _, ambiguous := selectMarketPackageWithTarget(candidates, host, isUSB)
	fits := rec.FitsStorage
	if isUSB {
		fits = rec.FitsUSB
	}
	if rec.ID <= 0 || !rec.ArchMatch || !fits || ambiguous {
		baseMeta.Status = "manual"
		return baseMeta
	}
	a := rec
	release, ok := b.TryPackageWork()
	if !ok {
		baseMeta.Status = "available"
		return baseMeta
	}
	defer release()
	var (
		stageRoot  *os.Root
		f          *os.File
		tmpRelName string
		tmpPath    string
	)
	defer func() {
		if f != nil {
			_ = f.Close()
		}
		if stageRoot != nil {
			if tmpRelName != "" {
				_ = stageRoot.Remove(tmpRelName)
			}
			_ = stageRoot.Close()
		} else if tmpPath != "" {
			_ = os.Remove(tmpPath)
		}
	}()
	freeCheckDir := os.TempDir()
	floor := int64(config.DefaultFlashFloorBytes)
	if isUSB {
		root, dir, err := openUSBStageHandle(b)
		if err != nil {
			baseMeta.Status = "manual"
			return baseMeta
		}
		stageRoot = root
		freeCheckDir = dir
		floor = rpkghost.USBFloorBytes
	}
	if free, e := tmpFreeSpace(freeCheckDir); e != nil || free < a.Size+floor {
		baseMeta.Status = "manual"
		return baseMeta
	}
	if stageRoot != nil {
		var e error
		f, tmpRelName, e = createTempInStageRoot(stageRoot, "zteplus-market-")
		if e != nil {
			baseMeta.Status = "failed"
			return baseMeta
		}
		tmpPath = f.Name()
	} else {
		var e error
		f, e = os.CreateTemp("", "zteplus-market-*.rpkg")
		if e != nil {
			baseMeta.Status = "failed"
			return baseMeta
		}
		tmpPath = f.Name()
	}
	dlClient := prepareMarketDownloadClient(c)
	defer dlClient.CloseIdleConnections()
	dlCtx, dlCancel := context.WithTimeout(ctx, marketDownloadMaxTimeout)
	n, e := downloadMarketAssetWithMirrors(dlCtx, dlClient, t.Repo, a, f, false, nil)
	dlErr := dlCtx.Err()
	dlCancel()
	if e != nil || n != a.Size || dlErr != nil || ctx.Err() != nil {
		baseMeta.Status = "failed"
		return baseMeta
	}
	installCtx, installCancel := context.WithTimeout(ctx, marketInstallTimeout)
	defer installCancel()
	if err := takeSnapshot(installCtx, b, SnapshotBeforePlugin, t.ID+" 自动更新"); err != nil {
		// Nobody is there to accept an update without a backup: leave it to the user.
		baseMeta.Status = "manual"
		return baseMeta
	}
	if b.PluginAutoInstall(installCtx, t, a.ID, f, n) != nil {
		baseMeta.Status = "manual"
		return baseMeta
	}
	baseMeta.Status = "updated"
	return baseMeta
}
