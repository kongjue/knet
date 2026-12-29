package server

import (
	"io"
	"net/http"
	"strings"
	"testing"

	"zteplus/internal/rpkghost"
)

// Our own releases publish .kpkg; upstream plugins still publish .rpkg. Both
// must be listed, matched and update-checked, in any letter case.
func TestMarketAcceptsKpkgAndRpkgAssets(t *testing.T) {
	disableMarketAPIMirror(t)
	body := `{"tag_name":"v1","assets":[` +
		`{"state":"uploaded","id":1,"name":"knet-console-0.8.0.kpkg","size":128},` +
		`{"state":"uploaded","id":2,"name":"ddns-arm64.rpkg","size":128},` +
		`{"state":"uploaded","id":3,"name":"ZTECLASH-ARM64.KPKG","size":128},` +
		`{"state":"uploaded","id":4,"name":"demo.kpkg.zip","size":128},` +
		`{"state":"uploaded","id":5,"name":"demo.pkg","size":128}]}`
	c := &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), ContentLength: int64(len(body)), Request: req}, nil
	})}
	rel, err := fetchMarketRelease(t.Context(), c, "a/demo", nil)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, a := range rel.Assets {
		names = append(names, a.Name)
	}
	if got := strings.Join(names, ","); got != "knet-console-0.8.0.kpkg,ddns-arm64.rpkg,ZTECLASH-ARM64.KPKG" {
		t.Fatalf("assets=%s", got)
	}
	for _, id := range []int64{1, 2, 3} {
		if pkg, _, ok := matchMarketAssets(rel, id, 0); !ok || pkg.ID != id {
			t.Fatalf("matchMarketAssets(%d)=%+v %v", id, pkg, ok)
		}
	}
	for _, id := range []int64{4, 5} {
		if _, _, ok := matchMarketAssets(rel, id, 0); ok {
			t.Fatalf("matchMarketAssets accepted asset %d", id)
		}
	}
	for name, arch := range map[string]string{"zteclash-1.0-arm64.kpkg": "arm64", "ZTECLASH-ARM64.KPKG": "arm64", "demo-any.kpkg": "any", "demo.kpkg": ""} {
		if got, _ := classifyMarketAsset(name); got != arch {
			t.Errorf("classifyMarketAsset(%q)=%q want %q", name, got, arch)
		}
	}
}

func TestCheckReleaseFindsKpkgAsset(t *testing.T) {
	disableMarketAPIMirror(t)
	b := new(updateStub)
	for _, name := range []string{"demo-arm64.kpkg", "DEMO-ARM64.KPKG", "demo-arm64.rpkg"} {
		release := `{"tag_name":"v3.0.0","assets":[{"state":"uploaded","name":"` + name + `","id":15,"size":4096},{"state":"uploaded","name":"demo.zip","id":16,"size":4096}]}`
		b.client = &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
			if req.URL.String() != "https://api.github.com/repos/example/sample/releases/latest" {
				t.Fatal("unexpected target", req.URL)
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(release))}, nil
		})}
		target := rpkghost.UpdateTarget{Version: "1.0.0", ID: "demo", Repo: "example/sample", AssetID: 12}
		if got := checkRelease(t.Context(), b.client, b, target); got != "available" {
			t.Fatalf("%s: got %s", name, got)
		}
	}
	release := `{"tag_name":"v3.0.0","assets":[{"state":"uploaded","name":"demo-arm64.zip","id":15,"size":4096}]}`
	b.client = &http.Client{Transport: marketTransport(func(req *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(release))}, nil
	})}
	if got := checkRelease(t.Context(), b.client, b, rpkghost.UpdateTarget{Version: "1.0.0", ID: "demo", Repo: "example/sample", AssetID: 12}); got == "available" || got == "updated" {
		t.Fatalf("non-package asset reported as update: %s", got)
	}
}
