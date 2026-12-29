package rpkghost

import (
	"cmp"
	"testing"
)

func TestPluginVersionPrecedence(t *testing.T) {
	versions := []string{"v1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.2", "1.0.0-alpha.10", "1.0.0-alpha.beta", "1.0.0-rc.1", "V1.0.0", "1.0.10", "1.10.0", "100000000000000000000000.0.0"}
	for i, a := range versions {
		for j, b := range versions {
			if order, ok := ComparePluginVersions(a, b); !ok || order != cmp.Compare(i, j) {
				t.Fatalf("%s vs %s: %d %v", a, b, order, ok)
			}
		}
	}
	for _, v := range []string{"", "v1", "1.2", "vv1.0.0", "01.0.0", "1.0.0-01", "1.0.0-", "1.0.0-a..b", "1.0.0 ", "release"} {
		if _, ok := ComparePluginVersions(v, "1.0.0"); ok {
			t.Fatalf("accepted %q", v)
		}
	}
	if n, ok := ComparePluginVersions("v1.0.0+build", "V1.0.0"); !ok || n != 0 {
		t.Fatal("build metadata changed precedence")
	}
}
