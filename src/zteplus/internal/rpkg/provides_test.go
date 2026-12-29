package rpkg

import "testing"

func TestNormalizeProvides(t *testing.T) {
	ok := []ProvidedSpec{{" Proxy ", "ZTEClash/1"}, {"future_thing", ""}}
	if err := normalizeProvides(ok); err != nil || ok[0] != (ProvidedSpec{"proxy", "zteclash/1"}) {
		t.Fatalf("%+v err=%v", ok, err)
	}
	for _, bad := range [][]ProvidedSpec{
		{{"", ""}}, {{"proxy", "zteclash"}}, {{"proxy", "../x/1"}}, {{"proxy", ""}, {"proxy", "a/1"}}, make([]ProvidedSpec, 9),
	} {
		if normalizeProvides(bad) == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
}
