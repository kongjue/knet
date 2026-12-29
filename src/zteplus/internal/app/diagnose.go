package app

import "context"

// DiagnoseLocalDNS uses the same real-IP resolver as the router self-check.
// A plugin's synthetic addresses must never be used as TCP destinations.
func (a *App) DiagnoseLocalDNS(ctx context.Context, domain string) ([]string, error) {
	return a.liveDNSProbe(ctx, domain)
}
