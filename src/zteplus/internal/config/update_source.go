package config

import (
	"net/url"
	"strings"
)

const (
	// UpdateChannelStable checks only official stable releases (default).
	UpdateChannelStable = "stable"
	// UpdateChannelBeta checks both official stable and prerelease/beta releases.
	UpdateChannelBeta = "beta"
)

// NormalizeUpdateChannel validates and normalizes a release channel name.
// Empty input normalizes to stable for backward compatibility with older configs.
func NormalizeUpdateChannel(raw string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", UpdateChannelStable:
		return UpdateChannelStable, true
	case UpdateChannelBeta:
		return UpdateChannelBeta, true
	default:
		return "", false
	}
}

// IsOfficialUpdateURL reports whether an address leads to upstream's own
// releases, also when it is wrapped by a download mirror.
func IsOfficialUpdateURL(raw string) bool {
	s := strings.ToLower(strings.TrimSpace(raw))
	if plain, err := url.PathUnescape(s); err == nil {
		s = plain
	}
	return strings.Contains(s, "zteplus.org") || strings.Contains(s, "/miohalationm/")
}
