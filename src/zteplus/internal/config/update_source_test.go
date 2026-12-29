package config

import "testing"

func TestIsOfficialUpdateURL(t *testing.T) {
	for raw, want := range map[string]bool{
		DefaultUpdateManifestURL:                      true,
		"https://dl.zteplus.org/latest/manifest.json": true,
		"https://gh-proxy.org/https://github.com/MiohalationM/zteplus/releases/latest/download/manifest.json": true,
		"https://api.github.com/repos/miohalationm%2Fzteplus/releases":                                        true,
		"https://github.com/example/zteplus-homelab/releases/latest/download/manifest.json":                   false,
		"https://updates.example.com/manifest.json":                                                           false,
		"": false,
	} {
		if got := IsOfficialUpdateURL(raw); got != want {
			t.Errorf("IsOfficialUpdateURL(%q) = %v", raw, got)
		}
	}
}
