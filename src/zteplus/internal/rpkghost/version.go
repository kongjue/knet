package rpkghost

import (
	"cmp"
	"regexp"
	"strings"
)

var pluginSemver = regexp.MustCompile(`^[vV]?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$`)

func numericIdentifier(s string) bool {
	return strings.Trim(s, "0123456789") == ""
}

func pluginVersionParts(s string) []string {
	m := pluginSemver.FindStringSubmatch(s)
	if m == nil {
		return nil
	}
	parts := m[1:4:4]
	if m[4] != "" {
		for id := range strings.SplitSeq(m[4], ".") {
			if len(id) > 1 && id[0] == '0' && numericIdentifier(id) {
				return nil
			}
			parts = append(parts, id)
		}
	}
	return parts
}

// ComparePluginVersions compares SemVer precedence, ignoring build metadata.
// Numeric identifiers are compared as decimal strings to avoid overflow.
func ComparePluginVersions(a, b string) (int, bool) {
	x, y := pluginVersionParts(a), pluginVersionParts(b)
	if x == nil || y == nil {
		return 0, false
	}
	for i := 0; i < min(len(x), len(y)); i++ {
		l, r := x[i], y[i]
		if l == r {
			continue
		}
		ln, rn := numericIdentifier(l), numericIdentifier(r)
		if ln != rn {
			if ln {
				return -1, true
			}
			return 1, true
		}
		if ln && len(l) != len(r) {
			return cmp.Compare(len(l), len(r)), true
		}
		return strings.Compare(l, r), true
	}
	if len(x) == 3 || len(y) == 3 {
		return cmp.Compare(len(y), len(x)), true
	}
	return cmp.Compare(len(x), len(y)), true
}

// IsPrereleaseVersion reports whether s is a valid SemVer with a prerelease suffix.
func IsPrereleaseVersion(s string) bool {
	parts := pluginVersionParts(strings.TrimSpace(s))
	return len(parts) > 3
}
