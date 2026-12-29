package model

import (
	"bytes"
	"strings"
	"testing"
)

func TestReadPackageInfo(t *testing.T) {
	const chunk = 128 << 10
	for _, pad := range []int{0, 100, chunk - 1100, chunk - 1024, chunk - 40, chunk, 3*chunk - 7} {
		raw := append(bytes.Repeat([]byte{0xff}, pad), PackageMarker+"HOMELAB-PACKAGE:garbage"...)
		raw = append(raw, bytes.Repeat([]byte("x"), 5000)...)
		info, err := ReadPackageInfo(bytes.NewReader(raw))
		if err != nil || info == nil {
			t.Fatalf("pad %d: %v %v", pad, info, err)
		}
		if info.ContractMajor != ContractMajor || info.ContractMinor != ContractMinor || len(info.Boards) != 2 {
			t.Fatalf("marker is out of step with the contract version: %+v", info)
		}
	}
	for _, raw := range []string{"", "nothing here", "HOMELAB-PACKAGE:", "HOMELAB-PACKAGE:{", strings.Repeat("HOMELAB-PACKAGE:{}", 20000)} {
		if info, err := ReadPackageInfo(strings.NewReader(raw)); info != nil || err != nil {
			t.Fatalf("unmarked package: %+v %v", info, err)
		}
	}
}
