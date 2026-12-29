package rpkg

import "testing"

func TestPackageNames(t *testing.T) {
	for name, want := range map[string]string{
		"knet-console-0.8.0.kpkg": "knet-console-0.8.0", "ddns.rpkg": "ddns", "A.KPKG": "A",
		"zteplus.xz": "zteplus.xz", "kpkg": "kpkg", "a.kpkg.txt": "a.kpkg.txt", "": "",
		"b.RPKG": "b", "c.Kpkg": "c", "d.pkg": "d.pkg", "e.xpkg": "e.xpkg", ".kpkg": "",
	} {
		if got := TrimPackageExt(name); got != want || IsPackageName(name) != (got != name) {
			t.Errorf("%q: %q", name, got)
		}
	}
}
