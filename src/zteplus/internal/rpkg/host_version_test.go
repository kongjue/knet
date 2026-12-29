package rpkg

import "testing"

func TestOwnBuildSatisfiesUpstreamVersion(t *testing.T) {
	for _, tc := range []struct {
		host, min string
		want      bool
	}{
		{"2.3.7-homelab", "2.3.7", true}, {"2.3.7-homelab+abc", "2.3.7", true}, {"2.3.7-homelab", "2.3.8", false},
		{"2.3.7", "2.3.7", true}, {"2.3.7-rc1", "2.3.7", false}, {"2.3.7-rc1-homelab", "2.3.7", false},
	} {
		if got := HostVersionSatisfies(tc.host, tc.min); got != tc.want {
			t.Errorf("%s >= %s: %v", tc.host, tc.min, got)
		}
	}
}
