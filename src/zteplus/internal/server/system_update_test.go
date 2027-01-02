package server

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"zteplus/internal/config"
	"zteplus/internal/model"
	"zteplus/internal/rpkg"
	"zteplus/internal/rpkghost"
)

type systemUpdateTestBackend struct {
	Backend
	updateStatus  UpdateStatus
	previewFn     func(context.Context, UpdatePreviewRequest) (UpdatePreview, error)
	items         []rpkghost.Item
	releaseKey    ed25519.PublicKey
	channel       string
	tx            SystemUpdateTx
	marketClient  *http.Client
	recordedMetas map[string]rpkghost.UpdateMeta
}

func (b *systemUpdateTestBackend) UpdateStatus() UpdateStatus { return b.updateStatus }
func (b *systemUpdateTestBackend) UpdateChannel() string {
	if b.channel == "" {
		return config.UpdateChannelStable
	}
	return b.channel
}
func (b *systemUpdateTestBackend) PreviewUpdate(ctx context.Context, req UpdatePreviewRequest) (UpdatePreview, error) {
	if b.previewFn != nil {
		return b.previewFn(ctx, req)
	}
	return UpdatePreview{
		Source:                "upload",
		Confirm:               "tok-1",
		Version:               "2.3.7",
		ProductVersion:        "0.8.4-beta.1",
		CurrentProductVersion: "0.8.3",
		Signed:                true,
		SignatureState:        "verified",
		Checks:                []rpkg.Check{{ID: "arch", Status: "ok", Message: "arm64 程序，与本机一致"}},
	}, nil
}
func (b *systemUpdateTestBackend) ReadSystemUpdateTx() (SystemUpdateTx, error) { return b.tx, nil }
func (b *systemUpdateTestBackend) SaveSystemUpdateTx(tx SystemUpdateTx) error {
	b.tx = tx
	return nil
}
func (b *systemUpdateTestBackend) RPKGList() rpkghost.Inventory {
	return rpkghost.Inventory{Available: true, Items: b.items}
}
func (b *systemUpdateTestBackend) RPKGConfigFiles(string) (map[string]string, error) { return nil, nil }
func (b *systemUpdateTestBackend) RPKGInspect(ctx context.Context, r io.ReaderAt, size int64, key ed25519.PublicKey) (*rpkg.Report, error) {
	return rpkg.InspectWithLimits(ctx, r, size, key, rpkg.MaxPackage, rpkg.MaxExpanded)
}
func (b *systemUpdateTestBackend) RPKGPackageKey(ctx context.Context, r io.ReaderAt, size int64, key ed25519.PublicKey) ed25519.PublicKey {
	if len(key) != 0 || len(b.releaseKey) == 0 {
		return key
	}
	if rep, err := rpkg.InspectWithLimits(ctx, r, size, nil, rpkg.MaxPackage, rpkg.MaxExpanded); err == nil && rep.Publisher == rpkg.Digest(b.releaseKey) {
		return b.releaseKey
	}
	return key
}
func (b *systemUpdateTestBackend) RPKGInstall(context.Context, io.ReaderAt, int64, ed25519.PublicKey, string, int64) (rpkghost.Item, error) {
	return rpkghost.Item{}, nil
}
func (b *systemUpdateTestBackend) RPKGConfigure(context.Context, string, rpkghost.ConfigPatch) (rpkghost.Item, error) {
	return rpkghost.Item{}, nil
}
func (b *systemUpdateTestBackend) RPKGStart(context.Context, string) (rpkghost.Item, error) {
	return rpkghost.Item{}, nil
}
func (b *systemUpdateTestBackend) RPKGStop(context.Context, string) (rpkghost.Item, error) {
	return rpkghost.Item{}, nil
}
func (b *systemUpdateTestBackend) RPKGRestart(context.Context, string) (rpkghost.Item, error) {
	return rpkghost.Item{}, nil
}
func (b *systemUpdateTestBackend) RPKGRollback(context.Context, string) (rpkghost.Item, error) {
	return rpkghost.Item{}, nil
}
func (b *systemUpdateTestBackend) RPKGRemove(context.Context, string) error { return nil }
func (b *systemUpdateTestBackend) RPKGLogs(string) (string, error)          { return "", nil }
func (b *systemUpdateTestBackend) RPKGRunAction(context.Context, string, string) (rpkghost.ActionResult, error) {
	return rpkghost.ActionResult{}, nil
}
func (b *systemUpdateTestBackend) RPKGServeUI(http.ResponseWriter, *http.Request, string, string) {}
func (b *systemUpdateTestBackend) RPKGPlacements() []rpkghost.Placement                           { return nil }
func (b *systemUpdateTestBackend) MarketClient() *http.Client                                     { return b.marketClient }
func (b *systemUpdateTestBackend) TryPackageWork() (func(), bool)                                 { return func() {}, true }
func (b *systemUpdateTestBackend) PluginUpdateTargets() []rpkghost.UpdateTarget                   { return nil }
func (b *systemUpdateTestBackend) PluginUpdateStatus(rpkghost.UpdateTarget, string)               {}
func (b *systemUpdateTestBackend) PluginUpdateMeta(t rpkghost.UpdateTarget, meta rpkghost.UpdateMeta) {
	if b.recordedMetas == nil {
		b.recordedMetas = map[string]rpkghost.UpdateMeta{}
	}
	b.recordedMetas[t.ID] = meta
}
func (b *systemUpdateTestBackend) PluginAutoInstall(context.Context, rpkghost.UpdateTarget, int64, io.ReaderAt, int64) error {
	return nil
}

func makeTestKPKG(t *testing.T, man rpkg.Manifest, priv ed25519.PrivateKey) []byte {
	t.Helper()
	dir := t.TempDir()
	man.Format = 1
	if man.Arch == "" {
		man.Arch = rpkg.ArchAny
	}
	rawMan, err := json.Marshal(man)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), rawMan, 0o644); err != nil {
		t.Fatal(err)
	}
	if man.Kind == rpkg.KindPage {
		siteDir := filepath.Join(dir, "site")
		if err := os.MkdirAll(siteDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(siteDir, "index.html"), []byte("<!doctype html><meta name=\"console-ui\" content=\"knet-console@0.8.4+1\">"), 0o644); err != nil {
			t.Fatal(err)
		}
	} else {
		binDir := filepath.Join(dir, "bin")
		if err := os.MkdirAll(binDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(binDir, "run.sh"), []byte("#!/bin/sh\necho ok\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	var out bytes.Buffer
	if _, err := rpkg.Pack(t.Context(), dir, &out, rpkg.PackOptions{PrivateKey: priv}); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func uploadMultipartPackage(t *testing.T, h http.HandlerFunc, targetURL, filename string, data []byte) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	part, err := mw.CreateFormFile("package", filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, targetURL, &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	w := httptest.NewRecorder()
	h(w, req)
	return w
}

func TestInspectPackageByVerifiedMetadataNotExtension(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	_, otherPriv, _ := ed25519.GenerateKey(nil)

	be := &systemUpdateTestBackend{
		releaseKey: pub,
		updateStatus: UpdateStatus{
			Version:        "2.3.7",
			ProductVersion: "0.8.3",
		},
		items: []rpkghost.Item{
			{ID: "knet-console", Manifest: rpkg.Manifest{ID: "knet-console", Name: "KNet Console", Version: "0.8.3", Kind: rpkg.KindPage, Console: &rpkg.ConsoleSpec{ContractMajor: 1, MinMinor: 0}}},
			{ID: "zteclash", Manifest: rpkg.Manifest{ID: "zteclash", Name: "ZTEClash", Version: "1.0.5", Kind: rpkg.KindService, Provides: []rpkg.ProvidedSpec{{Capability: "proxy"}}}},
		},
	}
	s := &Server{be: be}

	// 1. XZ base package renamed to .bin -> still identified as "base" on scope=system, rejected on scope=plugin!
	fakeXZ := append(append([]byte(nil), xzStreamMagic...), []byte("payload")...)
	w := uploadMultipartPackage(t, s.handleSystemPackageInspect, "/api/v1/system/update/inspect-package?scope=system", "renamed-package.bin", fakeXZ)
	if w.Code != http.StatusOK {
		t.Fatalf("base inspect failed: %d %s", w.Code, w.Body.String())
	}
	var res SystemPackageInspect
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil || res.Kind != "base" || !res.RequiresRestart {
		t.Fatalf("unexpected base inspect: %+v err=%v", res, err)
	}
	w = uploadMultipartPackage(t, s.handleSystemPackageInspect, "/api/v1/system/update/inspect-package?scope=plugin", "disguised.kpkg", fakeXZ)
	if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "wrong_target") {
		t.Fatalf("plugin scope must reject xz base package: %d %s", w.Code, w.Body.String())
	}

	// 2. Signed Console UI .kpkg renamed to .xz -> identified as console_ui on system scope, rejected on plugin scope!
	uiPkg := makeTestKPKG(t, rpkg.Manifest{
		ID:      "knet-console",
		Name:    "KNet Console",
		Version: "0.8.4-beta.2",
		Kind:    rpkg.KindPage,
		Console: &rpkg.ConsoleSpec{ContractMajor: model.ContractMajor, MinMinor: 0},
		WebUI:   &rpkg.WebUISpec{StaticDir: "site", Path: "/", Mount: "standalone", Title: "KNet Console"},
	}, priv)
	w = uploadMultipartPackage(t, s.handleSystemPackageInspect, "/api/v1/system/update/inspect-package?scope=system", "misnamed.xz", uiPkg)
	if w.Code != http.StatusOK {
		t.Fatalf("console_ui inspect failed: %d %s", w.Code, w.Body.String())
	}
	res = SystemPackageInspect{}
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil || res.Kind != "console_ui" || res.RequiresRestart || !res.Compatible || res.RpkgReport == nil || res.RpkgReport.SignatureStatus != rpkg.SigVerified {
		t.Fatalf("unexpected console_ui inspect: %+v err=%v", res, err)
	}
	w = uploadMultipartPackage(t, s.handleSystemPackageInspect, "/api/v1/system/update/inspect-package?scope=plugin", "knet-console.kpkg", uiPkg)
	if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "系统更新") {
		t.Fatalf("plugin scope must reject console UI package: %d %s", w.Code, w.Body.String())
	}

	// 3. Incompatible Console UI (min_minor > ContractMinor) -> blocked!
	incompatUI := makeTestKPKG(t, rpkg.Manifest{
		ID:      "knet-console",
		Name:    "KNet Console",
		Version: "0.9.0",
		Kind:    rpkg.KindPage,
		Console: &rpkg.ConsoleSpec{ContractMajor: model.ContractMajor, MinMinor: model.ContractMinor + 1},
		WebUI:   &rpkg.WebUISpec{StaticDir: "site", Path: "/", Mount: "standalone", Title: "KNet Console"},
	}, priv)
	w = uploadMultipartPackage(t, s.handleSystemPackageInspect, "/api/v1/system/update/inspect-package?scope=system", "ui-future.kpkg", incompatUI)
	if w.Code != http.StatusOK {
		t.Fatalf("incompat UI inspect status=%d %s", w.Code, w.Body.String())
	}
	res = SystemPackageInspect{}
	_ = json.Unmarshal(w.Body.Bytes(), &res)
	if !res.Blocked || res.Compatible {
		t.Fatalf("incompatible UI must be blocked: %+v", res)
	}

	// 4. Proxy plugin -> rejected on system scope, accepted as proxy_plugin on plugin scope (with AlreadyInstalled=true)!
	proxyPkg := makeTestKPKG(t, rpkg.Manifest{
		ID:       "zteclash",
		Name:     "ZTEClash",
		Version:  "1.0.6",
		Kind:     rpkg.KindService,
		Entry:    "bin/run.sh",
		Provides: []rpkg.ProvidedSpec{{Capability: "proxy", Adapter: "zteclash/1"}},
	}, priv)
	w = uploadMultipartPackage(t, s.handleSystemPackageInspect, "/api/v1/system/update/inspect-package?scope=system", "zteclash.kpkg", proxyPkg)
	if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "插件管理") {
		t.Fatalf("system scope must reject proxy plugin: %d %s", w.Code, w.Body.String())
	}
	w = uploadMultipartPackage(t, s.handleSystemPackageInspect, "/api/v1/system/update/inspect-package?scope=plugin", "zteclash.kpkg", proxyPkg)
	if w.Code != http.StatusOK {
		t.Fatalf("plugin scope failed for proxy: %d %s", w.Code, w.Body.String())
	}
	res = SystemPackageInspect{}
	_ = json.Unmarshal(w.Body.Bytes(), &res)
	if res.Kind != "proxy_plugin" || !res.AlreadyInstalled || res.CurrentVersion != "1.0.5" || res.TargetVersion != "1.0.6" {
		t.Fatalf("unexpected proxy inspect: %+v", res)
	}

	// 5. Ordinary third-party page plugin (no console contract) -> accepted on plugin scope, rejected on system scope!
	pagePkg := makeTestKPKG(t, rpkg.Manifest{
		ID:      "lan-board",
		Name:    "LAN Board",
		Version: "1.0.0",
		Kind:    rpkg.KindPage,
		WebUI:   &rpkg.WebUISpec{StaticDir: "site", Path: "/", Mount: "menu", Title: "LAN Board"},
	}, otherPriv)
	w = uploadMultipartPackage(t, s.handleSystemPackageInspect, "/api/v1/system/update/inspect-package?scope=system", "lan-board.kpkg", pagePkg)
	if w.Code != http.StatusConflict {
		t.Fatalf("system scope must reject ordinary page plugin: %d %s", w.Code, w.Body.String())
	}
	w = uploadMultipartPackage(t, s.handleSystemPackageInspect, "/api/v1/system/update/inspect-package?scope=plugin", "lan-board.kpkg", pagePkg)
	if w.Code != http.StatusOK {
		t.Fatalf("plugin scope must accept ordinary page plugin: %d %s", w.Code, w.Body.String())
	}

	// 6. Spoofed / fake / garbage file -> rejected on both scopes!
	for _, scope := range []string{"system", "plugin"} {
		w = uploadMultipartPackage(t, s.handleSystemPackageInspect, "/api/v1/system/update/inspect-package?scope="+scope, "spoofed.kpkg", []byte("not-a-real-package"))
		if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "invalid_package") {
			t.Fatalf("scope=%s must reject spoofed file: %d %s", scope, w.Code, w.Body.String())
		}
	}
}

func TestSingleComponentPlanAndInterruptedBatch(t *testing.T) {
	be := &systemUpdateTestBackend{
		channel: config.UpdateChannelBeta,
		updateStatus: UpdateStatus{
			Version:           "2.3.7",
			ProductVersion:    "0.8.3",
			Channel:           config.UpdateChannelBeta,
			AvailableChannels: []string{"stable", "beta"},
			CheckState:        "update_available",
			OnlineEnabled:     true,
			Backup:            &UpdateBackupInfo{Exists: true, ProductVersion: "0.8.2"},
			LastCheck: &UpdateCheck{
				LatestVersion:        "2.3.7",
				LatestProductVersion: "0.8.4-beta.1",
				HasUpdate:            true,
				Comparison:           1,
				Channel:              config.UpdateChannelBeta,
				LatestIsPrerelease:   true,
			},
		},
		items: []rpkghost.Item{
			{
				ID:                "knet-console",
				Manifest:          rpkg.Manifest{ID: "knet-console", Name: "KNet Console", Version: "0.8.3", Kind: rpkg.KindPage, Console: &rpkg.ConsoleSpec{ContractMajor: 1, MinMinor: 0}},
				MarketRepo:        "kongjue/knet",
				UpdateStatus:      "available",
				LatestVersion:     "0.8.4-beta.2",
				UpdateComparison:  1,
				RollbackAvailable: true,
				PreviousVersion:   "0.8.2",
			},
			{
				// Proxy must NEVER be included in System Update plan!
				ID:            "zteclash",
				Manifest:      rpkg.Manifest{ID: "zteclash", Name: "ZTEClash", Version: "1.0.5", Kind: rpkg.KindService, Provides: []rpkg.ProvidedSpec{{Capability: "proxy"}}},
				MarketRepo:    "kongjue/knet-proxy",
				UpdateStatus:  "available",
				LatestVersion: "1.0.6",
			},
		},
	}
	s := &Server{be: be}

	get := func() SystemUpdatePlan {
		return (&Server{be: be}).buildSystemUpdatePlan(httptest.NewRequest(http.MethodGet, "/", nil))
	}
	post := func(body string, want int) {
		t.Helper()
		w := httptest.NewRecorder()
		s.handleSystemUpdateTx(w, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)))
		if w.Code != want {
			t.Fatalf("%s: %d %s", body, w.Code, w.Body.String())
		}
	}
	if p := get().UpdatePlan; !p.HasUpdate || p.Staged || !p.RequiresRestart || strings.Join(p.Components, ",") != "base" {
		t.Fatalf("expected base only: %+v", p)
	}
	for _, body := range []string{`{"action":"start","plan":["base","console_ui"]}`, `{"action":"start","plan":["base","base"]}`} {
		post(body, 409)
	}
	for _, phase := range []string{"base_pending", "base_done_ui_pending", "ui_pending", "ui_trial", "ui_failed", "completed"} {
		be.tx = SystemUpdateTx{ID: "old", Plan: []string{"base", "console_ui"}, Applied: []string{"base"}, Phase: phase, BaseTo: "0.8.3", Error: "incompatible"}
		post(`{"action":"advance","phase":"ui_pending"}`, 409)
		post(`{"action":"start","plan":["console_ui"]}`, 409)
		if p := get(); p.UpdatePlan.HasUpdate || p.RollbackPlan.Available || p.Transaction.Phase != phase || p.Transaction.Error != "incompatible" {
			t.Fatalf("unsafe resume: %+v", p)
		}
	}
	be.updateStatus.Pending = true
	post(`{"action":"clear"}`, 409)
	post(`{"action":" clear "}`, 409)
	be.updateStatus.Pending = false
	post(`{"action":"clear"}`, 200)
	const start = `{"action":"start","plan":["base"],"base_from":"0.8.3","base_to":"0.8.4"}`
	post(start, 200)
	post(start, 409)
	post(`{"action":"advance","phase":"completed"}`, 409)
	be.updateStatus.ProductVersion = "0.8.4"
	be.updateStatus.Pending = true
	if get().Transaction.Phase != "base_pending" {
		t.Fatal("pending health")
	}
	be.updateStatus.Pending = false
	be.updateStatus.Backup = nil
	if p := get(); p.Transaction.Phase != "completed" || p.RollbackPlan.Available {
		t.Fatal("confirmed base with reclaimed backup must not offer UI rollback")
	}
	post(`{"action":"start","plan":["console_ui"],"ui_to":"0.8.4"}`, 200)
	post(`{"action":"advance","phase":"ui_trial"}`, 200)
	be.items[0].Manifest.Version = "0.8.4"
	if get().Transaction.Phase != "ui_trial" {
		t.Fatal("installation alone cannot confirm a trial")
	}
	post(`{"action":"fail","phase":"ui_failed","error":"incompatible"}`, 200)
	if p := get(); p.Transaction.Phase != "ui_failed" || p.RollbackPlan.Available {
		t.Fatal("UI failure must not roll back the base")
	}
}

func TestMarketChannelIsolationAndNoBetaAutoInstall(t *testing.T) {
	disableMarketAPIMirror(t)
	oldProd := model.ProductVersion
	t.Cleanup(func() { model.ProductVersion = oldProd })
	model.ProductVersion = "0.8.3"

	var requestedPaths []string
	client := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		requestedPaths = append(requestedPaths, req.URL.RequestURI())
		switch req.URL.RequestURI() {
		case "/repos/kongjue/knet/releases?per_page=20":
			body := `[
				{"tag_name":"v0.8.4-beta.2","draft":false,"prerelease":true,"assets":[{"state":"uploaded","id":99,"name":"knet-console-0.8.4-beta.2-any.kpkg","size":4096}]},
				{"tag_name":"v0.8.3","draft":false,"prerelease":false,"assets":[{"state":"uploaded","id":98,"name":"knet-console-0.8.3-any.kpkg","size":4096}]}
			]`
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
		case "/repos/kongjue/knet-proxy/releases/latest":
			body := `{"tag_name":"v1.0.6","draft":false,"prerelease":false,"assets":[{"state":"uploaded","id":77,"name":"knet-proxy-1.0.6-arm64.kpkg","size":4096}]}`
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
		default:
			t.Fatalf("unexpected market request: %s", req.URL.RequestURI())
			return nil, nil
		}
	})}

	be := &systemUpdateTestBackend{channel: config.UpdateChannelBeta, marketClient: client}
	s := &Server{be: be}

	// 1. Console UI on beta channel discovers v0.8.4-beta.2, MUST NOT auto-install even with Auto=true, Verified=true!
	uiTarget := rpkghost.UpdateTarget{ID: "knet-console", Repo: "kongjue/knet", Version: "0.8.3", AssetID: 1, Auto: true, Verified: true}
	meta := s.checkReleaseMetaWithSeq(t.Context(), client, be, uiTarget, true, 1)
	if meta.Status != "available" || meta.LatestVersion != "v0.8.4-beta.2" || !meta.LatestIsPrerelease || meta.Channel != config.UpdateChannelBeta {
		t.Fatalf("console beta check meta=%+v", meta)
	}

	// 2. Proxy plugin stays on stable (/releases/latest) even when system channel is beta!
	proxyTarget := rpkghost.UpdateTarget{ID: "zteclash", Repo: "kongjue/knet-proxy", Version: "1.0.5", AssetID: 1, Auto: false, Verified: true}
	pMeta := s.checkReleaseMetaWithSeq(t.Context(), client, be, proxyTarget, false, 2)
	if pMeta.Status != "available" || pMeta.Channel != config.UpdateChannelStable || pMeta.LatestVersion != "v1.0.6" {
		t.Fatalf("proxy must stay on stable by default: %+v", pMeta)
	}
}

func TestUnifiedConsoleReleaseFilter(t *testing.T) {
	old := model.ProductVersion
	t.Cleanup(func() { model.ProductVersion = old })
	model.ProductVersion = "0.9.0"
	const repo = "kongjue/knet"
	var calls int
	client := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		var body string
		switch req.URL.RequestURI() {
		case "/repos/kongjue/knet/releases/latest":
			body = `{"tag_name":"v0.9.3","assets":[{"state":"uploaded","id":1,"name":"manifest.json","size":200}]}`
		case "/repos/kongjue/knet/releases?per_page=20":
			body = `[
   {"tag_name":"v0.9.4-beta.1","assets":[{"state":"uploaded","id":2,"name":"knet-console-0.9.4-beta.1-any.kpkg","size":200}]},
   {"tag_name":"v0.9.3","assets":[{"state":"uploaded","id":3,"name":"knet-proxy-0.9.3-arm64.kpkg","size":200}]},
   {"tag_name":"v0.9.2","assets":[{"state":"uploaded","id":4,"name":"knet-console-0.9.1-any.kpkg","size":200}]},
   {"tag_name":"v0.9.1","assets":[{"state":"uploaded","id":5,"name":"knet-console-0.9.1-any.kpkg","size":200},{"state":"uploaded","id":6,"name":"knet-console-0.9.1.kpkg","size":200}]},
   {"tag_name":"v0.9.0","assets":[{"state":"uploaded","id":7,"name":"knet-console-0.9.0-any.kpkg","size":200},{"state":"uploaded","id":8,"name":"zteplus.xz","size":200},{"state":"uploaded","id":9,"name":"foreign.kpkg","size":200},{"state":"uploaded","id":10,"name":"foreign.pub","size":32}]}
  ]`
		default:
			t.Errorf("unexpected request %v", req.URL)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
	})}
	rel, err := fetchMarketRelease(t.Context(), client, repo, nil)
	if err != nil || calls != 2 || rel.Tag != "v0.9.0" || len(rel.Assets) != 1 || rel.Assets[0].ID != 7 {
		t.Fatalf("calls=%d rel=%+v err=%v", calls, rel, err)
	}
	rep := &rpkg.Report{Manifest: rpkg.Manifest{ID: "knet-console", Version: "0.9.0", Arch: rpkg.ArchAny, Console: &rpkg.ConsoleSpec{ContractMajor: 1}}, SignatureStatus: rpkg.SigVerified}
	if !verifiedConsoleAsset(rep, rel.Tag) || verifiedConsoleAsset(rep, "v0.9.1") {
		t.Fatal("version check")
	}
	rep.SignatureStatus = ""
	if verifiedConsoleAsset(rep, rel.Tag) {
		t.Fatal("unsigned accepted")
	}
	s := &Server{}
	meta := s.checkReleaseMetaWithSeq(t.Context(), client, &systemUpdateTestBackend{}, rpkghost.UpdateTarget{Repo: repo, ID: "knet-console", Version: "0.8.3", Verified: true, Auto: true}, true, 1)
	if meta.Status != "available" || meta.LatestVersion != "v0.9.0" {
		t.Fatalf("auto-installed or missed update: %+v", meta)
	}
}

func TestUnifiedMarketSignedConsole(t *testing.T) {
	old := model.ProductVersion
	t.Cleanup(func() { model.ProductVersion = old })
	model.ProductVersion = "0.9.0"
	pub, priv, _ := rpkg.GenerateKeypair()
	_, other, _ := rpkg.GenerateKeypair()
	be := &systemUpdateTestBackend{releaseKey: pub}
	for _, tc := range []struct {
		name, version string
		key           ed25519.PrivateKey
		valid         bool
	}{
		{"valid", "0.9.0", priv, true},
		{"version mismatch", "0.9.1", priv, false},
		{"foreign publisher", "0.9.0", other, false},
		{"unsigned", "0.9.0", nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			pkg := makeTestKPKG(t, rpkg.Manifest{
				ID: "knet-console", Name: "KNet Console", Version: tc.version, Kind: rpkg.KindPage,
				Console: &rpkg.ConsoleSpec{ContractMajor: model.ContractMajor},
				WebUI:   &rpkg.WebUISpec{StaticDir: "site", Path: "/", Mount: "standalone", Title: "KNet Console"},
			}, tc.key)
			client := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
				var body []byte
				switch req.URL.Path {
				case "/repos/kongjue/knet/releases/latest":
					body = []byte(fmt.Sprintf(`{"tag_name":"v0.9.0","assets":[{"state":"uploaded","id":5,"name":"knet-console-0.9.0-any.kpkg","size":%d}]}`, len(pkg)))
				case "/repos/kongjue/knet/releases/assets/5":
					body = pkg
				default:
					t.Errorf("unexpected request %v", req.URL)
				}
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(bytes.NewReader(body)), ContentLength: int64(len(body)), Request: req}, nil
			})}
			for _, install := range []bool{false, true} {
				err := serveMarket(t.Context(), httptest.NewRecorder(), client, marketQuery{Repo: "kongjue/knet", Package: 5, Install: install}, be)
				if (err == nil) != tc.valid {
					t.Fatalf("install=%v err=%v", install, err)
				}
			}
		})
	}
}
