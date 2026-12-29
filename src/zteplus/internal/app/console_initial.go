package app

import (
	"errors"
	"zteplus/internal/config"
)

// The root-only control socket authenticates the installer. Browser trials
// still require a session and password. Never replace a confirmed selection.
func (a *App) enableInitialConsole(id string) error {
	m, safe := a.ConsoleHost()
	if safe || m == nil || id == "" {
		return errors.New("console unavailable")
	}
	p, why := m.ConsolePage(id)
	if why != "" || !p.Compatible || p.ID != id || p.SHA256 == "" {
		return errors.New("invalid or incompatible console")
	}
	if _, why = p.Read("index.html"); why != "" {
		return errors.New("invalid console entry")
	}
	return a.store.Update(func(c *config.Config) error {
		if c.ConsoleID != "" || c.ConsoleSHA256 != "" {
			return errors.New("console already confirmed")
		}
		if current, safe := a.ConsoleHost(); safe || current != m {
			return errors.New("console unavailable")
		}
		c.ConsoleID, c.ConsoleSHA256 = p.ID, p.SHA256
		return nil
	})
}
