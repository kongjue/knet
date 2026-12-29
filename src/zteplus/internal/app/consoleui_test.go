package app

import (
	"bytes"
	"fmt"
	"net/http/httptest"
	"testing"

	"zteplus/internal/rpkg"
	"zteplus/internal/server"
)

func TestConsoleUILifecycle(t *testing.T) {
	a := newTestApp(t)
	host := attachTestRPKGHost(t, a)
	srv := server.New(a, server.Config{})
	install := func(rev int) {
		t.Helper()
		data := packBackupTestPlugin(t, rpkg.Manifest{Format: 1, Kind: rpkg.KindPage, ID: "tiny-ui", Name: "Tiny", Arch: "any", Version: "1.0.0", Revision: int64(rev), WebUI: &rpkg.WebUISpec{StaticDir: "site"}, Console: &rpkg.ConsoleSpec{ContractMajor: 1}}, nil, map[string]string{"site/index.html": fmt.Sprintf(`<meta name="console-ui" content="tiny-ui@1.0.0+%d">`, rev)})
		if _, err := a.RPKGInstall(t.Context(), bytes.NewReader(data), int64(len(data)), nil, "", 0); err != nil {
			t.Fatal(err)
		}
	}
	approve := func() {
		t.Helper()
		page, why := host.ConsolePage("tiny-ui")
		if why != "" {
			t.Fatal(why)
		}
		if err := a.SetConsoleSelection(page.ID, page.SHA256); err != nil {
			t.Fatal(err)
		}
	}
	cleared := func() {
		t.Helper()
		if id, sum := a.ConsoleSelection(); id != "" || sum != "" {
			t.Fatal(id, sum)
		}
	}
	install(1)
	approve()
	t.Setenv("ZTEPLUS_WEB_DIR", "")
	a.pluginHost.signed.Store(nil)
	handler := srv.Handler()
	checkBoot := func(want bool) {
		t.Helper()
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", "/clients", nil))
		if w.Code != 200 || bytes.Contains(w.Body.Bytes(), []byte("tiny-ui@")) != want {
			t.Fatalf("startup page: %d %.100s", w.Code, w.Body.String())
		}
	}
	checkBoot(true)
	a.pluginHost.disabled.Store(true)
	checkBoot(false)
	a.pluginHost.disabled.Store(false)
	a.pluginHost.signed.Store(host)
	install(2)
	checkBoot(true)
	approve()
	// The console returns after disabling and recovering all plugins.
	if err := a.DisableAllPlugins(t.Context()); err != nil {
		t.Fatal(err)
	}
	checkBoot(false)
	if !a.RPKGList().Disabled {
		t.Fatal("not reported as disabled")
	}
	a.pluginHost.ready.Store(true)
	if err := a.RecoverPlugins(t.Context()); err != nil {
		t.Fatal(err)
	}
	checkBoot(true)
	if _, err := a.RPKGStop(t.Context(), "tiny-ui"); err != nil {
		t.Fatal(err)
	}
	cleared()
	if _, err := a.RPKGStart(t.Context(), "tiny-ui"); err != nil {
		t.Fatal(err)
	}
	approve()
	if err := a.RPKGRemove(t.Context(), "tiny-ui"); err != nil {
		t.Fatal(err)
	}
	cleared()
}
