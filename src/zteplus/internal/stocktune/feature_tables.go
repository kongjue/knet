package stocktune

import "strings"

// featureTables tell whether the firmware has a feature at all. They are not
// part of AllowedCSPTables, so nothing can read their contents through it.
var featureTables = []string{"dualWan", "MultiAPCfg"}

// missingFeatureTables reads a `DB all` listing. A listing without the tables
// every firmware has is cut off or in an unknown format and proves nothing.
func missingFeatureTables(listing string) map[string]bool {
	names := map[string]bool{}
	for _, tok := range strings.FieldsFunc(listing, func(r rune) bool {
		return r != '_' && (r < '0' || r > '9') && (r < 'A' || r > 'Z') && (r < 'a' || r > 'z')
	}) {
		names[tok] = true
	}
	for _, core := range []string{"DevInfo", "WANC", "DHCP4sPool", "UPnPCfg"} {
		if !names[core] {
			return nil
		}
	}
	missing := map[string]bool{}
	for _, t := range featureTables {
		if !names[t] {
			missing[t] = true
		}
	}
	return missing
}
