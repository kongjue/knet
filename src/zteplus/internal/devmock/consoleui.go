package devmock

import (
	"context"

	"zteplus/internal/rpkghost"
)

func (b *Backend) ConsoleHost() (*rpkghost.Manager, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return nil, b.safeMode
}
func (b *SignedRouter) ConsoleHost() (*rpkghost.Manager, bool) {
	_, safe := b.Backend.ConsoleHost()
	if b.pluginsOff.Load() {
		return nil, safe
	}
	return b.Host, safe
}
func (b *Backend) ConsoleSelection() (string, string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.cfg.ConsoleID, b.cfg.ConsoleSHA256
}
func (b *Backend) SetConsoleSelection(id, sha string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.cfg.ConsoleID, b.cfg.ConsoleSHA256 = id, sha
	return nil
}

func (b *SignedRouter) DisableAllPlugins(ctx context.Context) error {
	if err := b.Host.DisableAll(); err != nil {
		return err
	}
	if err := b.Host.StopAll(ctx); err != nil {
		return err
	}
	b.pluginsOff.Store(true)
	return nil
}

func (b *SignedRouter) RecoverPlugins(context.Context) error {
	b.pluginsOff.Store(false)
	return nil
}
