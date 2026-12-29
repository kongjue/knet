package app

import (
	"context"
	"os"
	"path/filepath"

	"zteplus/internal/config"
	"zteplus/internal/rpkghost"
)

func (a *App) ConsoleHost() (*rpkghost.Manager, bool) {
	if a.safeMode.Load() {
		return nil, true
	}
	if a.pluginHost.disabled.Load() || a.pluginHost.closing.Load() {
		return nil, false
	}
	return a.pluginHost.signed.Load(), false
}
func (a *App) ConsoleSelection() (string, string) { return a.store.ConsoleSelection() }
func (a *App) SetConsoleSelection(id, sha string) error {
	return a.store.Update(func(c *config.Config) error { c.ConsoleID, c.ConsoleSHA256 = id, sha; return nil })
}

func (a *App) WatchConsoleChanges(fn func(string, string)) { a.consoleChange.Store(&fn) }

func (a *App) consoleChanged(id, reason string) {
	if fn := a.consoleChange.Load(); fn != nil {
		(*fn)(id, reason)
	}
}

// ConsoleStartupRoot is available only while plugin activation is pending.
func (a *App) ConsoleStartupRoot() string {
	h := &a.pluginHost
	if a.safeMode.Load() || h.closing.Load() || h.bootFailed.Load() || h.signed.Load() != nil || h.disabled.Load() || a.directRecoveryPending() {
		return ""
	}
	if _, err := os.Lstat(a.pluginDisablePath()); !os.IsNotExist(err) {
		return ""
	}
	return filepath.Join(a.store.Plugins().Dir, "rpkg-v1")
}

func (a *App) DisableAllPlugins(ctx context.Context) error { return a.disablePlugins(ctx) }
func (a *App) RecoverPlugins(ctx context.Context) error    { return a.recoverPlugins(ctx) }
