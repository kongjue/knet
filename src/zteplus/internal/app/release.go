package app

import (
	"cmp"
	"strconv"
	"strings"

	"zteplus/internal/model"
	"zteplus/internal/server"
)

// relVer identifies a build when deciding which of two is newer.
type relVer struct {
	version        string // compatibility version, may be empty
	product, build string // empty in official builds and our earliest ones
	own            bool
}

func currentRelease() relVer {
	return relVer{currentReleaseVersion(), model.ProductVersion, model.ProductBuild, model.OwnBuild()}
}

// packageRelease identifies a package by its markers; version is only what the
// upload or manifest claimed when the package does not say.
func packageRelease(version string, info *model.PackageInfo) relVer {
	r := relVer{version: version, own: info != nil || model.IsHomelabBuild(version)}
	if info != nil {
		r.product, r.build = info.ProductVersion, info.ProductBuild
	}
	return r
}

func manifestRelease(man server.UpdateManifest) relVer {
	r := relVer{version: man.Version, own: model.IsHomelabBuild(man.Version)}
	if model.ValidProductVersion(man.ProductVersion) {
		r.product, r.build, r.own = man.ProductVersion, strings.TrimSpace(man.ProductBuild), true
	}
	return r
}

// compare returns >0 when r is newer than old. Our builds go by product version
// and then build number; those from before product versions are older than all
// others. Anything else goes by the compatibility version.
func (r relVer) compare(old relVer) int {
	switch {
	case !r.own || !old.own:
		if r.own != old.own {
			return compareReleaseVersions(model.UpstreamVersion(r.version), model.UpstreamVersion(old.version))
		}
	case r.product != "" && old.product != "":
		if n := compareReleaseVersions(r.product, old.product); n != 0 {
			return n
		}
		a, errA := strconv.ParseUint(r.build, 10, 64)
		b, errB := strconv.ParseUint(old.build, 10, 64)
		if errA != nil || errB != nil {
			return 0
		}
		return cmp.Compare(a, b)
	case r.product != old.product:
		return cmp.Compare(len(r.product), len(old.product))
	}
	return compareReleaseVersions(r.version, old.version)
}

func (r relVer) String() string {
	switch {
	case r.product != "":
		return model.ProductLabel(r.product, r.build)
	case r.own:
		return strings.TrimSpace("旧构建 " + r.version)
	}
	return r.version
}

// checkFetchedPackage makes sure an update source delivered what its signed
// manifest announced.
func checkFetchedPackage(info *model.PackageInfo, man relVer) error {
	switch {
	case !homelabBuild():
		return nil
	case info == nil:
		return errOfficialPackage
	case info.ProductVersion != man.product || man.build != "" && info.ProductBuild != man.build:
		return errOtherPackage
	}
	return nil
}

// recordRunningProduct completes a record written by a build that did not know
// about product versions. The running program was just checked to be the target.
func recordRunningProduct(state *server.UpdateState) {
	if state.TargetProductVersion == "" {
		state.TargetProductVersion, state.TargetProductBuild = model.ProductVersion, model.ProductBuild
	}
}
