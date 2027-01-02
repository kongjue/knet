//go:build embed_console

package web

import (
	"embed"
	"io/fs"
)

//go:embed all:console_dist
var embeddedConsoleFS embed.FS

func builtinConsoleDist() fs.FS {
	sub, err := fs.Sub(embeddedConsoleFS, "console_dist")
	if err != nil {
		panic("web: embedded console_dist is missing: " + err.Error())
	}
	return sub
}
