package rpkg

import "strings"

// packageExts lists the file names a package may have. Our own packages end in
// .kpkg; the format inside is the same as that of upstream .rpkg plugins.
var packageExts = []string{".kpkg", ".rpkg"}

// TrimPackageExt removes a package extension in any letter case.
func TrimPackageExt(name string) string {
	for _, ext := range packageExts {
		if len(name) >= len(ext) && strings.EqualFold(name[len(name)-len(ext):], ext) {
			return name[:len(name)-len(ext)]
		}
	}
	return name
}

// IsPackageName reports whether name ends in a package extension.
func IsPackageName(name string) bool { return TrimPackageExt(name) != name }
