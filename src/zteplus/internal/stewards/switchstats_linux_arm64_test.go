package stewards

import "unsafe"

// The stock driver copies the full request. Check its layout even when the
// ARM64 tests are only cross-compiled on a development host.
var (
	_ [0x4a8]byte = [unsafe.Sizeof(switchPortStats{})]byte{}
	_ [8]byte     = [unsafe.Offsetof(switchPortStats{}.Port)]byte{}
	_ [16]byte    = [unsafe.Offsetof(switchPortStats{}.In)]byte{}
	_ [112]byte   = [unsafe.Offsetof(switchPortStats{}.Out)]byte{}
)
