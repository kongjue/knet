package config

import (
	"net/url"
	"strings"
)

// IsOfficialUpdateURL reports whether an address leads to upstream's own
// releases, also when it is wrapped by a download mirror.
func IsOfficialUpdateURL(raw string) bool {
	s := strings.ToLower(strings.TrimSpace(raw))
	if plain, err := url.PathUnescape(s); err == nil {
		s = plain
	}
	return strings.Contains(s, "zteplus.org") || strings.Contains(s, "/miohalationm/")
}
