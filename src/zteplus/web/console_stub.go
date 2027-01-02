//go:build !embed_console

package web

import "io/fs"

func builtinConsoleDist() fs.FS {
	return nil
}
