// Package web embeds the standalone recovery page.
package web

import (
	"embed"
	"io/fs"
)

//go:embed all:rescue
var embedded embed.FS

// Dist returns the recovery page filesystem rooted at rescue/.
func Dist() fs.FS {
	sub, err := fs.Sub(embedded, "rescue")
	if err != nil {
		panic("web: embedded rescue is missing: " + err.Error())
	}
	return sub
}
