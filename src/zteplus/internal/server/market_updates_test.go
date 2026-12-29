package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"zteplus/internal/config"
	"zteplus/internal/model"
	"zteplus/internal/rpkghost"
)

type updateStub struct {
	client            *http.Client
	locked, installed bool
}

func (b *updateStub) MarketClient() *http.Client { return b.client }
func (b *updateStub) TryPackageWork() (func(), bool) {
	b.locked = true
	return func() { b.locked = false }, true
}
func (b *updateStub) PluginUpdateTargets() []rpkghost.UpdateTarget     { return nil }
func (b *updateStub) PluginUpdateStatus(rpkghost.UpdateTarget, string) {}
func (b *updateStub) PluginAutoInstall(_ context.Context, _ rpkghost.UpdateTarget, id int64, f io.ReaderAt, n int64) error {
	var body [4096]byte
	if _, e := f.ReadAt(body[:], 0); e != nil || n != 4096 || body[4095] != 'z' || id != 15 || !b.locked {
		return marketChanged
	}
	b.installed = true
	return nil
}

func TestCheckRelease(t *testing.T) {
	disableMarketAPIMirror(t)
	b := new(updateStub)
	downloads := 0
	release := `{"tag_name":"v3.0.0","assets":[{"state":"uploaded","name":"demo-arm64.rpkg","id":15,"size":4096},{"state":"uploaded","name":"demo-lite.rpkg","id":16,"size":4096}]}`
	payload := strings.Repeat("z", 4096)
	b.client = &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		raw := release
		switch req.URL.String() {
		case "https://api.github.com/repos/example/sample/releases/latest":
		case "https://api.github.com/repos/example/sample/releases/assets/15":
			downloads++
			raw = payload
		default:
			t.Fatal("unexpected target")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(raw))}, nil
	})}
	target := rpkghost.UpdateTarget{Version: "1.0.0", ID: "demo", Repo: "example/sample", AssetID: 15}
	expect := func(want string) {
		t.Helper()
		got := checkRelease(t.Context(), b.client, b, target)
		if got != want || b.locked {
			t.Fatalf("got %s, expected %s", got, want)
		}
	}
	expect("current")
	target.AssetID = 12
	expect("available")
	if downloads != 0 {
		t.Fatal("automatic download without opt-in")
	}
	target.Auto = true
	expect("available")
	target.Verified = true
	expect("updated")
	if downloads != 1 || !b.installed {
		t.Fatal("download missing")
	}
	b.installed = false
	payload += "x"
	expect("failed")
	if b.installed {
		t.Fatal("bad length")
	}
	target.Repo = "bad/.."
	expect("manual")
}

type storageUpdateStub struct {
	client     *http.Client
	status     model.Status
	locked     bool
	pickedID   int64
	pickedSize int64
}

func (b *storageUpdateStub) MarketClient() *http.Client { return b.client }
func (b *storageUpdateStub) Status() model.Status       { return b.status }
func (b *storageUpdateStub) TryPackageWork() (func(), bool) {
	b.locked = true
	return func() { b.locked = false }, true
}
func (b *storageUpdateStub) PluginUpdateTargets() []rpkghost.UpdateTarget     { return nil }
func (b *storageUpdateStub) PluginUpdateStatus(rpkghost.UpdateTarget, string) {}
func (b *storageUpdateStub) PluginAutoInstall(_ context.Context, _ rpkghost.UpdateTarget, id int64, _ io.ReaderAt, n int64) error {
	b.pickedID = id
	b.pickedSize = n
	return nil
}

func TestCheckReleaseMachineAware(t *testing.T) {
	disableMarketAPIMirror(t)
	const MiB = int64(1 << 20)
	origFree := tmpFreeSpace
	t.Cleanup(func() { tmpFreeSpace = origFree })
	tmpFreeSpace = func(string) (int64, error) { return 64 * MiB, nil }

	// Payload sized small enough for fast tests while release JSON declares realistic MiB sizes.
	// Note: checkRelease verifies downloaded length == declared asset size, so use real MiB sizes only when needed;
	// allocate reusable zero slices once for speed.
	fullSize := 19 * MiB
	slimSize := 6 * MiB
	fullPayload := make([]byte, fullSize)
	slimPayload := make([]byte, slimSize)

	newClient := func(releaseJSON string, assets map[string][]byte) *http.Client {
		return &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
			if req.URL.Path == "/repos/example/ts/releases/latest" {
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(releaseJSON)), Request: req}, nil
			}
			if data, ok := assets[req.URL.Path]; ok {
				return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(data)), ContentLength: int64(len(data)), Request: req}, nil
			}
			t.Fatalf("unexpected download route: %s", req.URL.Path)
			return nil, nil
		})}
	}

	dualJSON := `{"tag_name":"v2.0.0","assets":[` +
		`{"state":"uploaded","name":"tailscale-arm64.rpkg","id":10,"size":19922944},` +
		`{"state":"uploaded","name":"tailscale-arm64-slim.rpkg","id":11,"size":6291456}` +
		`]}`
	dualAssets := map[string][]byte{
		"/repos/example/ts/releases/assets/10": fullPayload,
		"/repos/example/ts/releases/assets/11": slimPayload,
	}

	run := func(free, disk int64, relJSON string, assets map[string][]byte) (string, int64) {
		t.Helper()
		b := &storageUpdateStub{
			client: newClient(relJSON, assets),
			status: model.Status{
				Storage: model.StorageStatus{
					PluginFreeBytes:        free,
					PluginFloorBytes:       config.DefaultFlashFloorBytes,
					PluginInstallableBytes: max(0, free-config.DefaultFlashFloorBytes),
				},
			},
		}
		target := rpkghost.UpdateTarget{Version: "1.0.0",
			ID:        "tailscale",
			Repo:      "example/ts",
			AssetID:   1,
			Auto:      true,
			Verified:  true,
			DiskBytes: disk,
		}
		got := checkRelease(t.Context(), b.client, b, target)
		if b.locked {
			t.Fatal("package lock leaked")
		}
		return got, b.pickedID
	}

	// 1. Big flash (30 MiB free) -> auto-updates full.
	if got, id := run(30*MiB, 0, dualJSON, dualAssets); got != "updated" || id != 10 {
		t.Fatalf("big flash=(%s,%d) want (updated,10)", got, id)
	}

	// 2. Tight flash BE5100 (10 MiB free -> 7.5 MiB installable) -> auto-updates slim.
	if got, id := run(10*MiB, 0, dualJSON, dualAssets); got != "updated" || id != 11 {
		t.Fatalf("tight flash=(%s,%d) want (updated,11)", got, id)
	}

	// 3. Installed slim upgrade on tight flash (3.4 MiB free + 6.0 MiB reclaimable DiskBytes).
	const free34 = 34 * MiB / 10
	if got, id := run(free34, slimSize, dualJSON, dualAssets); got != "updated" || id != 11 {
		t.Fatalf("slim upgrade=(%s,%d) want (updated,11)", got, id)
	}

	// 4. Insufficient space for even slim (3.0 MiB free, fresh install) -> manual without downloading.
	if got, id := run(3*MiB, 0, dualJSON, map[string][]byte{}); got != "manual" || id != 0 {
		t.Fatalf("insufficient space=(%s,%d) want (manual,0)", got, id)
	}

	// Reclaimed space must also cover the deficit below the flash floor and the reserve.
	if got, id := run(config.DefaultFlashFloorBytes-1, slimSize, dualJSON, nil); got != "manual" || id != 0 {
		t.Fatalf("below floor=(%s,%d) want (manual,0)", got, id)
	}

	// 5. Ambiguous dual same-arch same-variant assets -> fail closed with manual without downloading.
	ambJSON := `{"tag_name":"v2.0.0","assets":[` +
		`{"state":"uploaded","name":"foo-arm64-a.rpkg","id":20,"size":4096},` +
		`{"state":"uploaded","name":"foo-arm64-b.rpkg","id":21,"size":4096}` +
		`]}`
	if got, id := run(30*MiB, 0, ambJSON, map[string][]byte{}); got != "manual" || id != 0 {
		t.Fatalf("ambiguous=(%s,%d) want (manual,0)", got, id)
	}
}

func TestCheckReleaseRangeResume(t *testing.T) {
	disableMarketAPIMirror(t)
	marketRetryBackoff = 5 * time.Millisecond
	marketIdleStallTimeout = 200 * time.Millisecond

	origFree := tmpFreeSpace
	t.Cleanup(func() { tmpFreeSpace = origFree })
	tmpFreeSpace = func(string) (int64, error) { return 64 << 20, nil }

	payload := bytes.Repeat([]byte("z"), 4096)
	release := `{"tag_name":"v3.0.0","assets":[{"state":"uploaded","name":"demo-arm64.rpkg","id":15,"size":4096}]}`
	var attempts atomic.Int32
	b := new(updateStub)
	b.client = &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.Path == "/repos/example/sample/releases/latest" {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(release)), Request: req}, nil
		}
		if attempts.Add(1) == 1 {
			return &http.Response{
				StatusCode:    http.StatusOK,
				Body:          &failAfterReadCloser{data: payload[:1024], err: io.ErrUnexpectedEOF},
				Header:        http.Header{"Etag": {`"upd-etag"`}},
				ContentLength: int64(len(payload)),
				Request:       req,
			}, nil
		}
		if req.Header.Get("Range") != "bytes=1024-" || req.Header.Get("If-Range") != `"upd-etag"` {
			t.Fatalf("unexpected resume headers: Range=%q If-Range=%q", req.Header.Get("Range"), req.Header.Get("If-Range"))
		}
		rest := payload[1024:]
		return &http.Response{
			StatusCode: http.StatusPartialContent,
			Body:       io.NopCloser(bytes.NewReader(rest)),
			Header: http.Header{
				"Etag":          {`"upd-etag"`},
				"Content-Range": {fmt.Sprintf("bytes 1024-4095/%d", len(payload))},
			},
			ContentLength: int64(len(rest)),
			Request:       req,
		}, nil
	})}
	target := rpkghost.UpdateTarget{Version: "1.0.0", ID: "demo", Repo: "example/sample", AssetID: 12, Auto: true, Verified: true}
	if got := checkRelease(t.Context(), b.client, b, target); got != "updated" || !b.installed || b.locked || attempts.Load() != 2 {
		t.Fatalf("checkRelease resume=(%s,installed=%v,locked=%v,attempts=%d)", got, b.installed, b.locked, attempts.Load())
	}
}

type installBudgetStub struct {
	client    *http.Client
	onInstall func(context.Context) error
	locked    bool
}

func (b *installBudgetStub) MarketClient() *http.Client { return b.client }
func (b *installBudgetStub) TryPackageWork() (func(), bool) {
	b.locked = true
	return func() { b.locked = false }, true
}
func (b *installBudgetStub) PluginUpdateTargets() []rpkghost.UpdateTarget     { return nil }
func (b *installBudgetStub) PluginUpdateStatus(rpkghost.UpdateTarget, string) {}
func (b *installBudgetStub) PluginAutoInstall(ctx context.Context, _ rpkghost.UpdateTarget, _ int64, _ io.ReaderAt, _ int64) error {
	return b.onInstall(ctx)
}

func TestCheckReleaseSeparateInstallBudget(t *testing.T) {
	disableMarketAPIMirror(t)
	marketMetaTimeout = 100 * time.Millisecond
	marketDownloadMaxTimeout = 80 * time.Millisecond
	marketInstallTimeout = 400 * time.Millisecond
	marketIdleStallTimeout = 500 * time.Millisecond

	origFree := tmpFreeSpace
	t.Cleanup(func() { tmpFreeSpace = origFree })
	tmpFreeSpace = func(string) (int64, error) { return 64 << 20, nil }

	payload := bytes.Repeat([]byte("z"), 4096)
	release := `{"tag_name":"v3.0.0","assets":[{"state":"uploaded","name":"demo-arm64.rpkg","id":15,"size":4096}]}`
	client := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.Path == "/repos/example/sample/releases/latest" {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(release)), Request: req}, nil
		}
		return &http.Response{
			StatusCode:    http.StatusOK,
			Body:          &slowChunkReader{data: payload, chunk: len(payload), interval: 55 * time.Millisecond},
			ContentLength: int64(len(payload)),
			Request:       req,
		}, nil
	})}

	// 1. Slow download near marketDownloadMaxTimeout still gives PluginAutoInstall its own marketInstallTimeout budget.
	target := rpkghost.UpdateTarget{Version: "1.0.0", ID: "demo", Repo: "example/sample", AssetID: 12, Auto: true, Verified: true}
	var remainingAtInstall time.Duration
	b := &installBudgetStub{
		client: client,
		onInstall: func(ctx context.Context) error {
			dl, ok := ctx.Deadline()
			if !ok {
				return fmt.Errorf("missing install deadline")
			}
			remainingAtInstall = time.Until(dl)
			// Exceeds the ~25ms left on dlCtx, well within marketInstallTimeout (400ms).
			select {
			case <-time.After(110 * time.Millisecond):
				return ctx.Err()
			case <-ctx.Done():
				return ctx.Err()
			}
		},
	}
	checkCtx, checkCancel := context.WithTimeout(t.Context(), marketMetaTimeout+marketDownloadMaxTimeout+marketInstallTimeout)
	defer checkCancel()
	if got := checkRelease(checkCtx, client, b, target); got != "updated" || b.locked {
		t.Fatalf("checkRelease separate install budget got=%s locked=%v remaining=%v", got, b.locked, remainingAtInstall)
	}
	if remainingAtInstall < 250*time.Millisecond {
		t.Fatalf("installCtx did not receive independent marketInstallTimeout budget: remaining=%v", remainingAtInstall)
	}

	// 2. Parent ctx cancellation still cancels PluginAutoInstall promptly.
	parentCtx, parentCancel := context.WithCancel(t.Context())
	defer parentCancel()
	var installSawCancel atomic.Bool
	b2 := &installBudgetStub{
		client: client,
		onInstall: func(ctx context.Context) error {
			parentCancel()
			select {
			case <-ctx.Done():
				installSawCancel.Store(true)
				return ctx.Err()
			case <-time.After(500 * time.Millisecond):
				return nil
			}
		},
	}
	if got := checkRelease(parentCtx, client, b2, target); got != "manual" || !installSawCancel.Load() || b2.locked {
		t.Fatalf("parent cancel propagation got=%s sawCancel=%v locked=%v", got, installSawCancel.Load(), b2.locked)
	}
}

func TestCheckReleaseUsesMirrorsWithDigest(t *testing.T) {
	disableMarketAPIMirror(t)
	origFree := tmpFreeSpace
	t.Cleanup(func() { tmpFreeSpace = origFree })
	tmpFreeSpace = func(string) (int64, error) { return 64 << 20, nil }

	const (
		mirror = "https://m1.example.test/"
		pkgURL = "https://github.com/example/sample/releases/download/v3/demo-arm64.rpkg"
	)
	marketMirrorPrefixes = []string{mirror}
	payload := bytes.Repeat([]byte("z"), 4096)
	poisoned := bytes.Repeat([]byte("x"), 4096)
	pkgSHA := sha256HexBytes(payload)
	release := fmt.Sprintf(
		`{"tag_name":"v3.0.0","assets":[{"state":"uploaded","name":"demo-arm64.rpkg","id":15,"size":4096,"digest":"sha256:%s","browser_download_url":%q}]}`,
		pkgSHA, pkgURL,
	)

	var hits []string
	b := new(updateStub)
	b.client = &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		switch req.URL.String() {
		case "https://api.github.com/repos/example/sample/releases/latest":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(release)), ContentLength: int64(len(release)), Request: req}, nil
		case mirror + pkgURL:
			hits = append(hits, "mirror")
			return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(poisoned)), ContentLength: int64(len(poisoned)), Request: req}, nil
		case "https://api.github.com/repos/example/sample/releases/assets/15":
			hits = append(hits, "direct")
			return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(payload)), ContentLength: int64(len(payload)), Request: req}, nil
		default:
			t.Fatalf("unexpected URL: %s", req.URL.String())
			return nil, nil
		}
	})}
	target := rpkghost.UpdateTarget{Version: "1.0.0", ID: "demo", Repo: "example/sample", AssetID: 12, Auto: true, Verified: true}
	if got := checkRelease(t.Context(), b.client, b, target); got != "updated" || !b.installed || b.locked {
		t.Fatalf("checkRelease mirror fallback=(%s,installed=%v,locked=%v)", got, b.installed, b.locked)
	}
	if strings.Join(hits, ",") != "mirror,direct" {
		t.Fatalf("hits=%v want mirror,direct", hits)
	}
}

type usbUpdateStub struct {
	client        *http.Client
	status        model.Status
	usbBound      bool
	usbFree       int64
	stageDir      string
	locked        bool
	pickedID      int64
	pickedSize    int64
	installedPath string
}

func (b *usbUpdateStub) MarketClient() *http.Client { return b.client }
func (b *usbUpdateStub) Status() model.Status       { return b.status }
func (b *usbUpdateStub) ActiveUSBFreeSpace() (int64, bool) {
	if !b.usbBound {
		return 0, false
	}
	return b.usbFree, true
}
func (b *usbUpdateStub) ActiveUSBStageDir() (string, error) {
	if b.stageDir == "" {
		return "", rpkghost.ErrUSBUnavailable
	}
	return b.stageDir, nil
}
func (b *usbUpdateStub) TryPackageWork() (func(), bool) {
	b.locked = true
	return func() { b.locked = false }, true
}
func (b *usbUpdateStub) PluginUpdateTargets() []rpkghost.UpdateTarget     { return nil }
func (b *usbUpdateStub) PluginUpdateStatus(rpkghost.UpdateTarget, string) {}
func (b *usbUpdateStub) PluginAutoInstall(_ context.Context, _ rpkghost.UpdateTarget, id int64, f io.ReaderAt, n int64) error {
	b.pickedID = id
	b.pickedSize = n
	if file, ok := f.(*os.File); ok {
		b.installedPath = file.Name()
	}
	return nil
}

func TestCheckReleaseUSBAware(t *testing.T) {
	disableMarketAPIMirror(t)
	const MiB = int64(1 << 20)
	origFree := tmpFreeSpace
	t.Cleanup(func() { tmpFreeSpace = origFree })

	tmpDir := t.TempDir()
	usbStage := t.TempDir()
	t.Setenv("TMPDIR", tmpDir)

	var checkedDir string
	tmpFreeSpace = func(dir string) (int64, error) {
		checkedDir = dir
		return 256 * MiB, nil
	}

	// 1. Installed >32 MiB USB asset returns "current".
	bigSize := 34 * MiB
	bigPayload := make([]byte, bigSize)
	relJSON := fmt.Sprintf(`{"tag_name":"v2.0.0","assets":[{"state":"uploaded","name":"big-arm64.rpkg","id":50,"size":%d}]}`, bigSize)
	client := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/repos/example/big/releases/latest":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(relJSON)), Request: req}, nil
		case "/repos/example/big/releases/assets/50":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(bigPayload)), ContentLength: bigSize, Request: req}, nil
		default:
			t.Fatalf("unexpected route: %s", req.URL.Path)
			return nil, nil
		}
	})}
	stub := &usbUpdateStub{
		client:   client,
		usbBound: true,
		usbFree:  256 * MiB,
		stageDir: usbStage,
		status: model.Status{
			Storage: model.StorageStatus{
				PluginFreeBytes:  1 * MiB,
				PluginFloorBytes: config.DefaultFlashFloorBytes,
			},
		},
	}
	tCurrent := rpkghost.UpdateTarget{Version: "1.0.0",
		ID:              "big",
		Repo:            "example/big",
		AssetID:         50,
		Auto:            true,
		Verified:        true,
		DiskBytes:       bigSize,
		StorageLocation: rpkghost.StorageUSB,
	}
	if got := checkRelease(t.Context(), client, stub, tCurrent); got != "current" || stub.locked {
		t.Fatalf("installed >32 MiB USB asset got %s (locked=%v), want current", got, stub.locked)
	}

	// 2. USB auto-update stages in ActiveUSBStageDir (not /tmp), ignores internal flash scarcity,
	//    and cleans up the staged file.
	tUpgrade := tCurrent
	tUpgrade.AssetID = 49
	if got := checkRelease(t.Context(), client, stub, tUpgrade); got != "updated" || stub.pickedID != 50 || stub.locked {
		t.Fatalf("USB auto-update got %s picked=%d locked=%v, want updated/50", got, stub.pickedID, stub.locked)
	}
	if checkedDir != usbStage || filepath.Dir(stub.installedPath) != usbStage {
		t.Fatalf("USB update used checkedDir=%q installedPath=%q, want usbStage=%q", checkedDir, stub.installedPath, usbStage)
	}
	if entries, err := os.ReadDir(tmpDir); err != nil || len(entries) != 0 {
		t.Fatalf("TMPDIR must remain empty during USB auto-update: %v %v", entries, err)
	}
	if entries, err := os.ReadDir(usbStage); err != nil || len(entries) != 0 {
		t.Fatalf("USB stage file leaked: %v %v", entries, err)
	}

	// 3. Unbound USB returns "manual" without downloading.
	stub.usbBound = false
	stub.pickedID = 0
	if got := checkRelease(t.Context(), client, stub, tUpgrade); got != "manual" || stub.pickedID != 0 {
		t.Fatalf("unbound USB auto-update got %s picked=%d, want manual/0", got, stub.pickedID)
	}

	// 4. Standalone plugin must NOT silently auto-switch to a -shared-only release.
	sharedOnlyJSON := `{"tag_name":"v2.0.0","assets":[{"state":"uploaded","name":"demo-any-shared.rpkg","id":77,"size":2048}]}`
	sharedClient := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.Path != "/repos/example/demo/releases/latest" {
			t.Fatalf("should not download shared asset for standalone plugin: %s", req.URL.Path)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(sharedOnlyJSON)), Request: req}, nil
	})}
	standaloneStub := &usbUpdateStub{
		client: sharedClient,
		status: model.Status{
			Storage: model.StorageStatus{
				PluginFreeBytes:  30 * MiB,
				PluginFloorBytes: config.DefaultFlashFloorBytes,
			},
		},
	}
	tStandalone := rpkghost.UpdateTarget{Version: "1.0.0",
		ID:                    "demo",
		Repo:                  "example/demo",
		AssetID:               1,
		Auto:                  true,
		Verified:              true,
		StorageLocation:       rpkghost.StorageInternal,
		RequiresSharedRuntime: false,
	}
	if got := checkRelease(t.Context(), sharedClient, standaloneStub, tStandalone); got != "manual" || standaloneStub.pickedID != 0 {
		t.Fatalf("standalone auto-update picked shared release: got %s picked=%d, want manual/0", got, standaloneStub.pickedID)
	}

	// 5. Shared thin-shell plugin must NOT silently auto-switch to standalone full/slim release.
	standaloneOnlyJSON := `{"tag_name":"v2.0.0","assets":[` +
		`{"state":"uploaded","name":"demo-arm64.rpkg","id":80,"size":4096},` +
		`{"state":"uploaded","name":"demo-arm64-slim.rpkg","id":81,"size":2048}` +
		`]}`
	standaloneOnlyClient := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.Path != "/repos/example/demo/releases/latest" {
			t.Fatalf("should not download standalone asset for shared plugin: %s", req.URL.Path)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(standaloneOnlyJSON)), Request: req}, nil
	})}
	sharedStub := &usbUpdateStub{
		client: standaloneOnlyClient,
		status: model.Status{
			Storage: model.StorageStatus{
				PluginFreeBytes:  30 * MiB,
				PluginFloorBytes: config.DefaultFlashFloorBytes,
			},
		},
	}
	tShared := rpkghost.UpdateTarget{Version: "1.0.0",
		ID:                    "demo",
		Repo:                  "example/demo",
		AssetID:               1,
		Auto:                  true,
		Verified:              true,
		StorageLocation:       rpkghost.StorageInternal,
		RequiresSharedRuntime: true,
	}
	if got := checkRelease(t.Context(), standaloneOnlyClient, sharedStub, tShared); got != "manual" || sharedStub.pickedID != 0 {
		t.Fatalf("shared auto-update picked standalone release: got %s picked=%d, want manual/0", got, sharedStub.pickedID)
	}

	// 6. Shared target still auto-updates when a -shared.rpkg asset is present alongside standalone.
	mixedPayload := bytes.Repeat([]byte("s"), 2048)
	mixedJSON := `{"tag_name":"v2.0.0","assets":[` +
		`{"state":"uploaded","name":"demo-arm64.rpkg","id":82,"size":4096},` +
		`{"state":"uploaded","name":"demo-any-shared.rpkg","id":83,"size":2048}` +
		`]}`
	mixedClient := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/repos/example/demo/releases/latest":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(mixedJSON)), Request: req}, nil
		case "/repos/example/demo/releases/assets/83":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(mixedPayload)), ContentLength: int64(len(mixedPayload)), Request: req}, nil
		default:
			t.Fatalf("unexpected route: %s", req.URL.Path)
			return nil, nil
		}
	})}
	sharedStub.client = mixedClient
	if got := checkRelease(t.Context(), mixedClient, sharedStub, tShared); got != "updated" || sharedStub.pickedID != 83 {
		t.Fatalf("shared auto-update mixed release got (%s,%d), want (updated,83)", got, sharedStub.pickedID)
	}
}

type confinedRootUpdateStub struct {
	*usbUpdateStub
	openErr   error
	openCalls atomic.Int32
	dirCalls  atomic.Int32
}

func (b *confinedRootUpdateStub) OpenUSBStageRoot() (*os.Root, string, error) {
	b.openCalls.Add(1)
	if b.openErr != nil {
		return nil, "", b.openErr
	}
	root, err := os.OpenRoot(b.stageDir)
	if err != nil {
		return nil, "", err
	}
	return root, b.stageDir, nil
}

func (b *confinedRootUpdateStub) ActiveUSBStageDir() (string, error) {
	b.dirCalls.Add(1)
	return b.usbUpdateStub.ActiveUSBStageDir()
}

func TestCheckReleasePrefersOpenUSBStageRootWithoutFallback(t *testing.T) {
	disableMarketAPIMirror(t)
	const MiB = int64(1 << 20)
	origFree := tmpFreeSpace
	t.Cleanup(func() { tmpFreeSpace = origFree })
	tmpFreeSpace = func(string) (int64, error) { return 256 * MiB, nil }

	usbStage := t.TempDir()
	payload := bytes.Repeat([]byte("u"), 4096)
	relJSON := `{"tag_name":"v2.0.0","assets":[{"state":"uploaded","name":"usb-arm64.rpkg","id":90,"size":4096}]}`
	client := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/repos/example/usb/releases/latest":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(relJSON)), Request: req}, nil
		case "/repos/example/usb/releases/assets/90":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(payload)), ContentLength: int64(len(payload)), Request: req}, nil
		default:
			t.Fatalf("unexpected route: %s", req.URL.Path)
			return nil, nil
		}
	})}
	stub := &confinedRootUpdateStub{
		usbUpdateStub: &usbUpdateStub{
			client:   client,
			usbBound: true,
			usbFree:  256 * MiB,
			stageDir: usbStage,
		},
	}
	target := rpkghost.UpdateTarget{Version: "1.0.0",
		ID:              "usb",
		Repo:            "example/usb",
		AssetID:         1,
		Auto:            true,
		Verified:        true,
		StorageLocation: rpkghost.StorageUSB,
	}
	if got := checkRelease(t.Context(), client, stub, target); got != "updated" || stub.pickedID != 90 {
		t.Fatalf("confined root update got (%s,%d), want (updated,90)", got, stub.pickedID)
	}
	if stub.openCalls.Load() != 1 || stub.dirCalls.Load() != 0 {
		t.Fatalf("expected OpenUSBStageRoot=1 ActiveUSBStageDir=0, got %d/%d", stub.openCalls.Load(), stub.dirCalls.Load())
	}
	if entries, err := os.ReadDir(usbStage); err != nil || len(entries) != 0 {
		t.Fatalf("confined USB stage file leaked: %v %v", entries, err)
	}

	// Error from OpenUSBStageRoot must fail closed without falling back to ActiveUSBStageDir.
	stub.openErr = os.ErrNotExist
	stub.pickedID = 0
	if got := checkRelease(t.Context(), client, stub, target); got != "manual" || stub.pickedID != 0 || stub.dirCalls.Load() != 0 {
		t.Fatalf("expected manual without fallback, got=%s picked=%d dirCalls=%d", got, stub.pickedID, stub.dirCalls.Load())
	}
}

func TestCheckReleaseUSBDoesNotCreditLiveSlotDiskBytes(t *testing.T) {
	disableMarketAPIMirror(t)
	const MiB = int64(1 << 20)
	origFree := tmpFreeSpace
	t.Cleanup(func() { tmpFreeSpace = origFree })
	tmpFreeSpace = func(string) (int64, error) { return 256 * MiB, nil }

	// Asset is 10 MiB; USB free is USBFloorBytes + 4 MiB (budget < 4 MiB).
	// If live t.DiskBytes (12 MiB) were credited, budget would appear to fit 10 MiB.
	relJSON := fmt.Sprintf(`{"tag_name":"v2.0.0","assets":[{"state":"uploaded","name":"usb-arm64.rpkg","id":95,"size":%d}]}`, 10*MiB)
	client := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.Path != "/repos/example/usb/releases/latest" {
			t.Fatalf("must not download when dual-slot USB free space is insufficient: %s", req.URL.Path)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(relJSON)), Request: req}, nil
	})}
	stub := &usbUpdateStub{
		client:   client,
		usbBound: true,
		usbFree:  rpkghost.USBFloorBytes + 4*MiB,
		stageDir: t.TempDir(),
	}
	target := rpkghost.UpdateTarget{Version: "1.0.0",
		ID:              "usb",
		Repo:            "example/usb",
		AssetID:         1,
		Auto:            true,
		Verified:        true,
		DiskBytes:       12 * MiB,
		StorageLocation: rpkghost.StorageUSB,
	}
	if got := checkRelease(t.Context(), client, stub, target); got != "manual" || stub.pickedID != 0 {
		t.Fatalf("USB dual-slot update overestimated budget: got=%s picked=%d, want manual/0", got, stub.pickedID)
	}
}

func TestSortUpdateTargetsRuntimeFirst(t *testing.T) {
	in := []rpkghost.UpdateTarget{
		{ID: "alpha-service", IsRuntime: false},
		{ID: "zteplus-box", IsRuntime: true},
		{ID: "beta-task", IsRuntime: false},
		{ID: "extra-rt", IsRuntime: true},
	}
	got := sortUpdateTargets(in)
	if len(got) != 4 || got[0].ID != "zteplus-box" || got[1].ID != "extra-rt" || got[2].ID != "alpha-service" || got[3].ID != "beta-task" {
		t.Fatalf("sortUpdateTargets=%+v", got)
	}
	// Original slice must remain unchanged.
	if in[0].ID != "alpha-service" {
		t.Fatalf("sortUpdateTargets mutated input slice: %+v", in)
	}
}

type checkUpdatesStub struct {
	Backend
	client     *http.Client
	targets    []rpkghost.UpdateTarget
	mu         sync.Mutex
	results    map[string][2]string
	autoCalled atomic.Int32
}

func (b *checkUpdatesStub) MarketClient() *http.Client                   { return b.client }
func (b *checkUpdatesStub) TryPackageWork() (func(), bool)               { return func() {}, true }
func (b *checkUpdatesStub) PluginUpdateTargets() []rpkghost.UpdateTarget { return b.targets }
func (b *checkUpdatesStub) PluginUpdateStatus(t rpkghost.UpdateTarget, status string) {
	b.PluginUpdateResult(t, status, "")
}
func (b *checkUpdatesStub) PluginUpdateResult(t rpkghost.UpdateTarget, status, latest string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.results == nil {
		b.results = map[string][2]string{}
	}
	b.results[t.ID] = [2]string{status, latest}
}
func (b *checkUpdatesStub) PluginAutoInstall(context.Context, rpkghost.UpdateTarget, int64, io.ReaderAt, int64) error {
	b.autoCalled.Add(1)
	return nil
}

func TestHandleRPKGCheckUpdatesReadOnlyAndSingleFlight(t *testing.T) {
	disableMarketAPIMirror(t)

	gate := make(chan struct{})
	firstStarted := make(chan struct{})
	var releaseGateOnce sync.Once
	var gateActive atomic.Bool
	gateActive.Store(true)

	client := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/repos/MiohalationM/zteplus-plugin-ddns/releases/latest":
			if gateActive.CompareAndSwap(true, false) {
				close(firstStarted)
				<-gate
			}
			body := `{"tag_name":"v1.2.0","assets":[{"state":"uploaded","name":"ddns-arm64.rpkg","id":99,"size":4096}]}`
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
		case "/repos/MiohalationM/zteplus-plugin-same/releases/latest":
			// Different asset ID (e.g. locally imported) but exact same version v1.0.0 -> must report current, not available.
			body := `{"tag_name":"v1.0.0","assets":[{"state":"uploaded","name":"same-arm64.rpkg","id":88,"size":4096}]}`
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
		case "/repos/MiohalationM/zteplus-plugin-norpkg/releases/latest":
			// Release without any .rpkg asset yet -> must not trigger false update alert.
			body := `{"tag_name":"v2.0.0","assets":[{"state":"uploaded","name":"checksums.txt","id":77,"size":64}]}`
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
		case "/repos/MiohalationM/zteplus-plugin-fail/releases/latest":
			return &http.Response{StatusCode: 500, Body: io.NopCloser(strings.NewReader("err")), Request: req}, nil
		default:
			t.Fatalf("unexpected request during read-only check: %s", req.URL.String())
			return nil, nil
		}
	})}

	be := &checkUpdatesStub{
		client: client,
		targets: []rpkghost.UpdateTarget{
			{ID: "ddns", Version: "1.1.0", Repo: "MiohalationM/zteplus-plugin-ddns", AssetID: 10, Auto: true, Verified: true},
			{ID: "same", Version: "1.0.0", Repo: "MiohalationM/zteplus-plugin-same", AssetID: 1, Auto: false, Verified: true},
			{ID: "norpkg", Version: "1.0.0", Repo: "MiohalationM/zteplus-plugin-norpkg", AssetID: 1, Auto: false, Verified: true},
			{ID: "fail", Version: "1.0.0", Repo: "MiohalationM/zteplus-plugin-fail", AssetID: 1, Auto: false, Verified: true},
		},
	}
	s := &Server{be: be}
	s.marketCache.putRelease(be.targets[0].Repo, marketRelease{Tag: "old"})

	done := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		w := httptest.NewRecorder()
		s.handleRPKGCheckUpdates(w, httptest.NewRequest(http.MethodPost, "/api/v1/rpkg/check-updates", nil))
		done <- w
	}()

	<-firstStarted
	// Concurrent second check must be rejected with 409 Conflict (single-flight).
	w2 := httptest.NewRecorder()
	s.handleRPKGCheckUpdates(w2, httptest.NewRequest(http.MethodPost, "/api/v1/rpkg/check-updates", nil))
	if w2.Code != http.StatusConflict {
		releaseGateOnce.Do(func() { close(gate) })
		t.Fatalf("concurrent check-updates code=%d want 409", w2.Code)
	}
	releaseGateOnce.Do(func() { close(gate) })

	w1 := <-done
	if rel, ok := s.marketCache.getRelease(be.targets[0].Repo); !ok || rel.Tag != "v1.2.0" {
		t.Fatal("cached release stale")
	}
	if w1.Code != http.StatusOK {
		t.Fatalf("check-updates failed: %d %s", w1.Code, w1.Body.String())
	}
	var resp pluginUpdateCheckResp
	if err := json.Unmarshal(w1.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.Checked != 4 || resp.Available != 1 || resp.Failed != 1 || len(resp.Items) != 4 {
		t.Fatalf("unexpected summary: %+v", resp)
	}
	if be.autoCalled.Load() != 0 {
		t.Fatalf("on-demand check-updates must be read-only and never auto-install (calls=%d)", be.autoCalled.Load())
	}
	if got := be.results["ddns"]; got != [2]string{"available", "v1.2.0"} {
		t.Fatalf("ddns recorded=%v want [available v1.2.0]", got)
	}
	if got := be.results["same"]; got != [2]string{"current", "v1.0.0"} {
		t.Fatalf("same-version recorded=%v want [current v1.0.0]", got)
	}
	if got := be.results["norpkg"]; got != [2]string{"current", ""} {
		t.Fatalf("no-rpkg release recorded=%v want [current ]", got)
	}
	if got := be.results["fail"]; got != [2]string{"failed", ""} {
		t.Fatalf("failed recorded=%v want [failed ]", got)
	}
}

func TestUpdateVersionAndArchitectureGate(t *testing.T) {
	disableMarketAPIMirror(t)
	for _, tc := range []struct{ local, remote, arch, want string }{
		{"2.0.0", "v1.9.9", "any", "current"},
		{"1.0.0", "V1.0.0-rc.2", "any", "current"},
		{"1.0.0", "v1.0.0", "any", "current"},
		{"snapshot", "v2.0.0", "any", "available"},
		{"1.0.0", "v2", "any", "available"},
		{"1.0.0", "v2.0.0", "amd64", "current"},
		{"1.0.0", "v2.0.0", map[string]string{"arm64": "armv5", "armv5": "arm64"}[marketHostArch()], "current"},
	} {
		b := new(updateStub)
		c := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
			if !strings.HasSuffix(req.URL.Path, "/latest") {
				t.Fatal("unexpected download")
			}
			body := fmt.Sprintf(`{"tag_name":%q,"assets":[{"state":"uploaded","id":9,"name":"demo-%s.rpkg","size":100}]}`, tc.remote, tc.arch)
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
		})}
		target := rpkghost.UpdateTarget{ID: "demo", Repo: "example/demo", Version: tc.local, AssetID: 2, Auto: true, Verified: true}
		s := new(Server)
		for _, auto := range []bool{false, true} {
			got, _ := s.checkReleaseDetailed(t.Context(), c, b, target, auto)
			if got != tc.want || b.installed {
				t.Fatalf("%+v auto=%v got %s", tc, auto, got)
			}
			if rel, ok := s.marketCache.getRelease(target.Repo); !ok || rel.Tag != tc.remote {
				t.Fatal("missing cached release")
			}
		}
	}
}

func TestMarketCheckMirrorBudgetAndFallback(t *testing.T) {
	oldProduct := model.ProductVersion
	t.Cleanup(func() { model.ProductVersion = oldProduct })
	model.ProductVersion = ""
	var direct, mirrors atomic.Int32
	b := new(checkUpdatesStub)
	for i := range 12 {
		id := fmt.Sprintf("demo%d", i)
		b.targets = append(b.targets, rpkghost.UpdateTarget{ID: id, Repo: "example/" + id, Version: "1.0.0"})
	}
	b.client = &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		body := `{"tag_name":"v1.0.0","assets":[]}`
		if req.URL.Host == "api.github.com" {
			direct.Add(1)
		} else {
			deadline, ok := req.Context().Deadline()
			if !ok || time.Until(deadline) > 3500*time.Millisecond {
				t.Error("mirror budget too long")
			}
			switch mirrors.Add(1) % 4 {
			case 0:
				return nil, context.DeadlineExceeded
			case 1:
				body = `{"tag_name":"v2.0.0"}`
			case 2:
				body = `{"tag_name":"v2.0.0","assets":null}`
			case 3:
				body = `{"tag_name":"v2.0.0","assets":{}}`
			}
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
	})}
	s := &Server{be: b}
	check := func(ctx context.Context) pluginUpdateCheckResp {
		w := httptest.NewRecorder()
		s.handleRPKGCheckUpdates(w, httptest.NewRequestWithContext(ctx, http.MethodPost, "/", nil))
		var resp pluginUpdateCheckResp
		if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
			t.Fatal(err)
		}
		return resp
	}
	if res := check(t.Context()); res.Failed != 0 || res.Checked != 12 || direct.Load() != 12 || mirrors.Load() != 12 {
		t.Fatalf("fallback failed %+v direct=%d", res, direct.Load())
	}
	ctx, cancel := context.WithTimeout(t.Context(), 0)
	defer cancel()
	res := check(ctx)
	if res.Failed != 12 {
		t.Fatalf("timeouts lost %+v", res)
	}
	for _, item := range res.Items {
		if !item.TimedOut || item.Status != "failed" {
			t.Fatalf("timeout: %+v", item)
		}
	}
}

func TestStaleBackgroundCheckDoesNotOverwriteNewerManualCheck(t *testing.T) {
	disableMarketAPIMirror(t)
	bgStarted := make(chan struct{})
	bgRelease := make(chan struct{})
	var bgCalls atomic.Int32

	c := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		if bgCalls.Add(1) == 1 {
			close(bgStarted)
			<-bgRelease
			// Older/stale background response sees v1.0.0.
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"tag_name":"v1.0.0","assets":[{"state":"uploaded","name":"demo-any.rpkg","id":10,"size":100}]}`)), Request: req}, nil
		}
		// Newer manual check sees v2.0.0.
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"tag_name":"v2.0.0","assets":[{"state":"uploaded","name":"demo-any.rpkg","id":20,"size":100}]}`)), Request: req}, nil
	})}

	target := rpkghost.UpdateTarget{ID: "demo", Version: "1.0.0", Repo: "example/demo", AssetID: 10, ETag: "etag-1"}
	be := &checkUpdatesStub{client: c, targets: []rpkghost.UpdateTarget{target}}
	s := &Server{be: be}

	// Start slow background check first (seq=1).
	bgDone := make(chan struct{})
	go func() {
		defer close(bgDone)
		seq := s.pluginUpdateSeq.Add(1)
		st, lat := s.checkReleaseDetailedWithSeq(t.Context(), c, be, target, false, seq)
		s.commitPluginUpdateResult(be, target, st, lat, seq)
	}()

	<-bgStarted

	// Run faster manual check (seq=2) -> must record available v2.0.0 and cache v2.0.0.
	w := httptest.NewRecorder()
	s.handleRPKGCheckUpdates(w, httptest.NewRequest(http.MethodPost, "/api/v1/rpkg/check-updates", nil))
	if w.Code != http.StatusOK {
		close(bgRelease)
		t.Fatalf("manual check failed: %d", w.Code)
	}

	// Release slow background check -> must NOT overwrite v2.0.0 status or cache!
	close(bgRelease)
	<-bgDone

	if got := be.results["demo"]; got != [2]string{"available", "v2.0.0"} {
		t.Fatalf("stale background check overwrote manual check: got %v, want [available v2.0.0]", got)
	}
	if rel, ok := s.marketCache.getRelease("example/demo"); !ok || rel.Tag != "v2.0.0" {
		t.Fatalf("stale background check reverted marketCache: ok=%v tag=%q", ok, rel.Tag)
	}
}

func TestKNetPluginNoRelease(t *testing.T) {
	old := model.ProductVersion
	t.Cleanup(func() { model.ProductVersion = old })
	model.ProductVersion = "0.8.1"
	for _, code := range []int{404, 403} {
		s := new(Server)
		calls := 0
		client := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
			if req.URL.Host != "api.github.com" {
				t.Fatalf("unexpected request %s", req.URL)
			}
			calls++
			return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader("")), Header: make(http.Header)}, nil
		})}
		for range 2 {
			status, _ := s.checkReleaseDetailed(t.Context(), client, new(updateStub), rpkghost.UpdateTarget{ID: "zteclash", Repo: "kongjue/knet-proxy"}, false)
			if code == 404 && status != "no_release" || code == 403 && status != "failed" {
				t.Fatalf("%d: %s", code, status)
			}
		}
		if code == 404 && calls != 1 || code == 403 && calls != 2 {
			t.Fatalf("%d: calls=%d", code, calls)
		}
	}
}
