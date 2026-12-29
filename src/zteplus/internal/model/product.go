package model

import (
	"regexp"
	"strings"
)

// Our product version is separate from Version, the compatibility version that
// follows upstream: plugins' min_host_version refers to the latter.

// ProductStamp travels inside the executable, so the versions of an update can
// be read without running it. build-sr1010.ps1 sets it with -ldflags -X:
//
//	KNET-BUILD:<product version>[+<build number>][@<compatibility version>];
//
// Build numbers are UTC times such as 202612291530 and only ever grow. There is
// no default here on purpose: the linker leaves one in the executable next to
// the value it sets, and ReadPackageInfo would find the wrong one.
var ProductStamp string

// defaultProduct is for go run, go test and other builds without a stamp.
const defaultProduct = "0.8.0"

const productPrefix = "KNET-BUILD:"

var productStampRE = regexp.MustCompile(`^KNET-BUILD:(\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,32})?)(?:\+(\d{1,18}))?(?:@(\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,32})?))?;`)

// ProductVersion and ProductBuild come from ProductStamp. Tests of the
// upstream behaviour clear ProductVersion, see OwnBuild.
var ProductVersion, ProductBuild = ownProduct(ProductStamp)

// ownProduct never returns an empty version: a mistake in the build must not
// turn on the official update source.
func ownProduct(stamp string) (version, build string) {
	if stamp == "" {
		return defaultProduct, ""
	}
	if m := productStampRE.FindStringSubmatch(stamp); m != nil {
		return m[1], m[2]
	}
	return "0.0.0", ""
}

// OwnBuild reports whether the running program is ours.
func OwnBuild() bool { return ProductVersion != "" }

// ValidProductVersion reports whether v can stand in a ProductStamp.
func ValidProductVersion(v string) bool {
	m := productStampRE.FindStringSubmatch(productPrefix + v + ";")
	return m != nil && m[1] == v
}

// ProductLabel names a product version for people.
func ProductLabel(version, build string) string {
	if strings.Trim(build, "0") == "" {
		return version
	}
	return version + "（构建 " + build + "）"
}
