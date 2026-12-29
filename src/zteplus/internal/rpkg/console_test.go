package rpkg

import "testing"

func TestConsoleUIManifest(t *testing.T) {
	for _, tc := range []struct {
		kind         string
		major, minor int
		valid        bool
	}{
		{KindPage, 1, 0, true}, {KindPage, 2, 1, true}, {KindPage, 0, 0, false}, {KindPage, 1, -1, false}, {KindService, 1, 0, false},
	} {
		m := Manifest{Format: 1, ID: "tiny-ui", Name: "Tiny", Version: "1.0.0", Arch: "any", Kind: tc.kind, WebUI: &WebUISpec{StaticDir: "site"}, Console: &ConsoleSpec{tc.major, tc.minor}}
		if tc.kind == KindService {
			m.Entry = "run"
		}
		if err := m.NormalizeAndValidate(); (err == nil) != tc.valid {
			t.Fatalf("%+v: %v", tc, err)
		}
	}
}
