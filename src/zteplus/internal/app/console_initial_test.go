package app

import (
	"bytes"
	"net/http/httptest"
	"testing"
	"zteplus/internal/rpkg"
)

func TestInitialConsoleControl(t *testing.T) {
	a := newTestApp(t)
	m := attachTestRPKGHost(t, a)
	call := func(method string, want int) {
		t.Helper()
		w := httptest.NewRecorder()
		a.control(w, httptest.NewRequest(method, "/console/enable?id=tiny-ui", nil))
		if w.Code != want {
			t.Fatalf("%d %s", w.Code, w.Body.String())
		}
	}
	call("POST", 400)
	data := packBackupTestPlugin(t, rpkg.Manifest{Format: 1, Kind: rpkg.KindPage, ID: "tiny-ui", Name: "Tiny", Arch: "any", Version: "1.0.0", Revision: 1, WebUI: &rpkg.WebUISpec{StaticDir: "site"}, Console: &rpkg.ConsoleSpec{ContractMajor: 1}}, nil, map[string]string{"site/index.html": "<meta name=\"console-ui\" content=\"tiny-ui@1.0.0+1\">"})
	if _, err := a.RPKGInstall(t.Context(), bytes.NewReader(data), int64(len(data)), nil, "", 0); err != nil {
		t.Fatal(err)
	}
	call("GET", 400)
	a.safeMode.Store(true)
	call("POST", 400)
	a.safeMode.Store(false)
	call("POST", 200)
	call("POST", 400)
	p, why := m.ConsolePage("tiny-ui")
	if id, sum := a.ConsoleSelection(); why != "" || id != p.ID || sum != p.SHA256 {
		t.Fatal(id, sum, why)
	}
}
