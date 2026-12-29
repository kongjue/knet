package rpkg

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
)

// ProvidedSpec declares a capability a plugin offers to the console, for
// example {"capability":"proxy","adapter":"zteclash/1"}. Adapter names the
// data format of the plugin's own interface.
type ProvidedSpec struct {
	Capability string `json:"capability"`
	Adapter    string `json:"adapter,omitempty"`
}

var adapterRE = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,31}/[1-9][0-9]{0,3}$`)

// normalizeProvides accepts capabilities and adapters this host does not know:
// a newer plugin stays installable and is merely shown without extras.
func normalizeProvides(list []ProvidedSpec) error {
	if len(list) > 8 {
		return errors.New("rpkg: provides exceeds 8 entries")
	}
	seen := make(map[string]bool, len(list))
	for i := range list {
		p := &list[i]
		p.Capability = strings.ToLower(strings.TrimSpace(p.Capability))
		p.Adapter = strings.ToLower(strings.TrimSpace(p.Adapter))
		if !capRE.MatchString(p.Capability) {
			return fmt.Errorf("rpkg: invalid provides.capability %q", p.Capability)
		}
		if p.Adapter != "" && !adapterRE.MatchString(p.Adapter) {
			return fmt.Errorf("rpkg: invalid provides.adapter %q", p.Adapter)
		}
		if seen[p.Capability] {
			return fmt.Errorf("rpkg: duplicate provides.capability %q", p.Capability)
		}
		seen[p.Capability] = true
	}
	return nil
}
