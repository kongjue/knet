package model

import "strings"

const homelabSuffix = "-homelab"

// IsHomelabBuild reports whether version is one of our builds from before
// ProductVersion existed, such as "2.3.7-homelab". Later builds carry no suffix
// and are recognised by their ProductStamp.
func IsHomelabBuild(version string) bool {
	_, rest, ok := strings.Cut(strings.TrimSpace(version), homelabSuffix)
	return ok && (rest == "" || strings.ContainsRune(".+-", rune(rest[0])))
}

// UpstreamVersion returns the official release a version is based on.
func UpstreamVersion(version string) string {
	version = strings.TrimPrefix(strings.TrimSpace(version), "v")
	if IsHomelabBuild(version) {
		version, _, _ = strings.Cut(version, homelabSuffix)
	}
	version, _, _ = strings.Cut(version, "+")
	return version
}
