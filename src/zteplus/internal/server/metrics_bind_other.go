//go:build !linux

package server

import (
	"net"
	"time"
)

// boundDialer falls back to an unbound dialer on non-Linux hosts (e.g. macOS/Windows unit tests).
func boundDialer(_ string, timeout time.Duration) *net.Dialer {
	return &net.Dialer{Timeout: timeout}
}
