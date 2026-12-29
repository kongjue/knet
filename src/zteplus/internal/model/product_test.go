package model

import (
	"bytes"
	"strings"
	"testing"
)

func TestOwnProduct(t *testing.T) {
	for stamp, want := range map[string][2]string{
		"KNET-BUILD:0.8.0;":                       {"0.8.0", ""},
		"KNET-BUILD:0.8.0+202612291530@2.3.7;":    {"0.8.0", "202612291530"},
		"KNET-BUILD:1.2.3-rc.1+7@2.4.0-rc1;":      {"1.2.3-rc.1", "7"},
		"KNET-BUILD:0.8.0":                        {"0.0.0", ""},
		"KNET-BUILD:0.8;":                         {"0.0.0", ""},
		"":                                        {"0.8.0", ""},
		"KNET-BUILD:0.8.0+202612291530x@2.3.7;":   {"0.0.0", ""},
		"x KNET-BUILD:0.8.0+202612291530@2.3.7;x": {"0.0.0", ""},
	} {
		if v, b := ownProduct(stamp); v != want[0] || b != want[1] {
			t.Errorf("%q: %q %q", stamp, v, b)
		}
	}
	if v, _ := ownProduct(ProductStamp); v == "0.0.0" || !OwnBuild() {
		t.Errorf("this build has a broken stamp %q", ProductStamp)
	}
	for v, want := range map[string]bool{"0.8.0": true, "0.8.0-rc1": true, "": false, "0.8": false, "0.8.0+1": false, "0.8.0;": false, "v0.8.0": false} {
		if ValidProductVersion(v) != want {
			t.Errorf("ValidProductVersion(%q)=%v", v, !want)
		}
	}
	if ProductLabel("0.8.0", "") != "0.8.0" || ProductLabel("0.8.0", "0") != "0.8.0" || ProductLabel("0.8.0", "12") != "0.8.0（构建 12）" {
		t.Error("label")
	}
}

func TestReadPackageProduct(t *testing.T) {
	const chunk, stamp = 128 << 10, "KNET-BUILD:0.9.1+202701020304@2.3.8;"
	pad := func(n int) string { return strings.Repeat("\xff", n) }
	for _, gap := range []int{0, 5000, chunk - 200, chunk - 20, chunk, 2*chunk - 7} {
		for name, raw := range map[string]string{
			"stamp last":  PackageMarker + productPrefix + pad(gap) + stamp + "KNET-BUILD:junk" + pad(3000),
			"stamp first": stamp + pad(gap) + PackageMarker,
		} {
			info, err := ReadPackageInfo(strings.NewReader(raw))
			if err != nil || info == nil || info.ProductVersion != "0.9.1" || info.ProductBuild != "202701020304" || info.BaseVersion != "2.3.8" || info.ContractMajor != ContractMajor {
				t.Fatalf("%s, gap %d: %+v %v", name, gap, info, err)
			}
		}
	}
	if info, _ := ReadPackageInfo(strings.NewReader(PackageMarker + pad(chunk))); info == nil || info.ProductVersion != "" {
		t.Fatalf("build without a stamp: %+v", info)
	}
	if info, _ := ReadPackageInfo(bytes.NewReader([]byte(stamp))); info != nil {
		t.Fatalf("a stamp alone is no package: %+v", info)
	}
}
