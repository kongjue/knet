package stocktune

import "testing"

func TestMissingFeatureTables(t *testing.T) {
	full := "DevInfo 1\nWANC 2\nDHCP4sPool 1\nUPnPCfg 1\n"
	if got := missingFeatureTables(full + `<Tbl name="dualWan" RowCount="1">`); got["dualWan"] || !got["MultiAPCfg"] {
		t.Fatalf("missing = %v", got)
	}
	for _, partial := range []string{"", "error: busy", "DevInfo\nWANC\n"} {
		if got := missingFeatureTables(partial); len(got) != 0 {
			t.Fatalf("an incomplete listing proved %v missing", got)
		}
	}
}
