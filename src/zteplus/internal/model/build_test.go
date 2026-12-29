package model

import "testing"

func TestHomelabBuild(t *testing.T) {
	for v, want := range map[string]struct {
		homelab  bool
		upstream string
	}{
		"2.3.7-homelab":       {true, "2.3.7"},
		"v2.3.8-homelab.2+ab": {true, "2.3.8"},
		"2.4.0-homelab+1a2b":  {true, "2.4.0"},
		"2.4.0-rc1-homelab":   {true, "2.4.0-rc1"},
		"2.3.7":               {false, "2.3.7"},
		"2.3.7+abc":           {false, "2.3.7"},
		"2.3.7-homelabs":      {false, "2.3.7-homelabs"},
		"2.4.0-rc1":           {false, "2.4.0-rc1"},
		"dev":                 {false, "dev"},
	} {
		if got := IsHomelabBuild(v); got != want.homelab {
			t.Errorf("IsHomelabBuild(%q)=%v", v, got)
		}
		if got := UpstreamVersion(v); got != want.upstream {
			t.Errorf("UpstreamVersion(%q)=%q want %q", v, got, want.upstream)
		}
	}
}
