package server_test

import (
	"crypto/ed25519"
	"errors"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"zteplus/internal/config"
	"zteplus/internal/devmock"
	"zteplus/internal/rpkghost"
	"zteplus/internal/server"
)

// Keep authentication synthetic, but exercise the real durable selection store.
type diskConsole struct {
	*consoleMock
	store *config.Store
}

func (b *diskConsole) ConsoleSelection() (string, string) { return b.store.ConsoleSelection() }
func (b *diskConsole) SetConsoleSelection(id, sha string) error {
	return b.store.Update(func(c *config.Config) error { c.ConsoleID, c.ConsoleSHA256 = id, sha; return nil })
}

func TestConsoleMCPProcessRestart(t *testing.T) {
	t.Setenv("ZTEPLUS_WEB_DIR", "")
	if dir := os.Getenv("KNET_TEST_CRASH_ROOT"); dir != "" {
		runCrashConsole(t, dir, os.Getenv("KNET_TEST_CUT"))
		t.Fatal("child did not reach cut")
	}
	for _, cut := range []string{"trial", "confirmed", "before-registry", "committed"} {
		t.Run(cut, func(t *testing.T) {
			dir := t.TempDir()
			cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestConsoleMCPProcessRestart$")
			cmd.Env = append(os.Environ(), "TMPDIR="+dir, "KNET_TEST_CRASH_ROOT="+dir, "KNET_TEST_CUT="+cut)
			out, err := cmd.CombinedOutput()
			var exit *exec.ExitError
			if !errors.As(err, &exit) || exit.ExitCode() != 73 {
				t.Fatalf("child: %v %s", err, out)
			}
			root := filepath.Join(dir, "packages")
			slots := func() string {
				entries, err := os.ReadDir(filepath.Join(root, "tiny-ui"))
				if err != nil {
					t.Fatal(err)
				}
				names := ""
				for _, entry := range entries {
					names += entry.Name() + ";"
				}
				return names
			}
			before := slots()
			_ = rpkghost.PeekInventory(root, "startup")
			if slots() != before {
				t.Fatal("inventory modified disk")
			}
			for reboot := 0; reboot < 2; reboot++ {
				b, c, ts := openDiskConsole(t, dir, nil)
				tok := enableConsoleUpdateMCP(t, c, true, true)
				_, status, failed, _ := mcpCallTool(t, ts, tok, "console_status", nil)
				if failed || status["mcp_trial"] != nil {
					t.Fatal("trial survived restart or status failed")
				}
				want := 1
				if cut == "confirmed" {
					want = 2
				}
				if !strings.Contains(getRootBody(t, ts), "tiny-ui@1.0.0+"+strconv.Itoa(want)) {
					t.Fatalf("restart %d lost selected revision %d", reboot, want)
				}
				live, why := b.Host.ConsolePage("tiny-ui")
				if why != "" || (cut == "committed" && live.Revision != 1) || (cut != "committed" && live.Revision != 2) {
					t.Fatalf("inconsistent live slot %d: %s", live.Revision, why)
				}
				prev, why := b.Host.PreviousConsole("tiny-ui")
				if cut == "committed" && why != "no_backup" || cut != "committed" && (why != "" || prev.Revision != 1) {
					t.Fatalf("previous slot %d: %s", prev.Revision, why)
				}
				if strings.Contains(slots(), ".rollback-") {
					t.Fatal("stale rollback files")
				}
				for _, name := range []string{"config", "values.json"} {
					if _, err := os.Stat(filepath.Join(root, "tiny-ui", name)); err != nil {
						t.Fatal(err)
					}
					_, err := os.Stat(filepath.Join(root, "tiny-ui", name+".prev"))
					if cut == "committed" && !os.IsNotExist(err) || cut != "committed" && err != nil {
						t.Fatalf("unexpected backup state for %s", name)
					}
				}
				ts.Close()
				b.Host.Close()
			}
		})
	}
}

func openDiskConsole(t *testing.T, dir string, armed *atomic.Bool) (*diskConsole, *client, *httptest.Server) {
	be, err := devmock.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(be.Close)
	if err := be.SetPasswordHash(consoleTestHash()); err != nil {
		t.Fatal(err)
	}
	store, err := config.OpenWithDataDir(filepath.Join(dir, "config.json"), dir)
	if err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(dir, "packages")
	host, err := rpkghost.New(rpkghost.Options{Root: root, Runtime: t.TempDir(), Free: func(string) (int64, error) {
		if armed != nil && armed.Load() {
			if _, err := os.Stat(filepath.Join(root, "tiny-ui", "values.json.prev")); os.IsNotExist(err) {
				os.Exit(73)
			}
		}
		return 128 << 20, nil
	}})
	if err != nil {
		t.Fatal(err)
	}
	b := &diskConsole{&consoleMock{root: root, SignedRouter: &devmock.SignedRouter{Backend: be, Host: host}}, store}
	ts := httptest.NewServer(server.New(b, server.Config{}).Handler())
	t.Cleanup(ts.Close)
	c := newClient(t, ts)
	c.login()
	return b, c, ts
}

func runCrashConsole(t *testing.T, dir, cut string) {
	var armed atomic.Bool
	b, c, ts := openDiskConsole(t, dir, &armed)
	_, key, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	first := installConsole(t, b.Host, 1, 0, key)
	if err := b.SetConsoleSelection(first.ID, first.PackageSHA256); err != nil {
		t.Fatal(err)
	}
	installConsole(t, b.Host, 2, 0, key)
	tok := enableConsoleUpdateMCP(t, c, true, true)
	_, start, failed, _ := mcpCallTool(t, ts, tok, "console_trial_start", map[string]any{"id": first.ID, "dry_run": false})
	if failed {
		t.Fatal("start")
	}
	if cut == "trial" {
		os.Exit(73)
	}
	_, _, failed, _ = mcpCallTool(t, ts, tok, "console_trial_confirm", map[string]any{"token": start["trial"].(map[string]any)["token"], "dry_run": false})
	if failed {
		t.Fatal("confirm")
	}
	if cut == "confirmed" {
		os.Exit(73)
	}
	armed.Store(cut == "before-registry")
	_, _, failed, _ = mcpCallTool(t, ts, tok, "console_rollback", map[string]any{"mode": "package_rollback", "dry_run": false})
	if failed {
		t.Fatal("rollback")
	}
	if cut == "committed" {
		os.Exit(73)
	}
}
