package app

import (
	"context"
	"crypto/ed25519"
	"io"

	"zteplus/internal/rpkg"
	"zteplus/internal/rpkghost"
)

// PackageKey picks the key to check an uploaded package with. A package that
// names us as its publisher is always checked with our release key: ours are
// trusted without asking for a key file, and an imitation is refused.
func PackageKey(ctx context.Context, r io.ReaderAt, size int64, key ed25519.PublicKey) ed25519.PublicKey {
	own := homelabKey()
	if len(key) != 0 || len(own) == 0 {
		return key
	}
	if rep, err := rpkg.InspectWithLimits(ctx, r, size, nil, rpkghost.USBMaxPackage, rpkghost.USBMaxExpanded); err != nil || rep.Publisher != rpkg.Digest(own) {
		return key
	}
	return own
}
