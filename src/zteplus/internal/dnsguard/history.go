package dnsguard

import (
	"crypto/rand"
	"net/netip"
	"sync/atomic"
	"time"

	"zteplus/internal/model"
	"zteplus/internal/util"
)

// ImportVersion describes one successful activation in this process. Logs
// retain only this small descriptor, never rule data, URLs or file names.
// Slot is the 1-based position when exactly one source was active.
type ImportVersion struct {
	Generation uint64 `json:"generation"`
	Sources    int    `json:"sources,omitempty"`
	Slot       int    `json:"slot,omitempty"`
	Updated    string `json:"updated,omitempty"`
}

// QueryPolicy records the decision before a later upstream error can replace
// LogEntry.Action and Reason. It is projected only by the console logs API.
type QueryPolicy struct {
	Filtering bool           `json:"filtering"`
	Action    string         `json:"action"`
	Reason    string         `json:"reason,omitempty"`
	List      *ImportVersion `json:"list,omitempty"`
}

// Policy returns the decision made for this query, independent of later edits.
func (e LogEntry) Policy() QueryPolicy {
	p := e.policy
	if p.List != nil {
		v := *p.List
		p.List = &v
	}
	return p
}

// One observation is shared by queries between two device scans. Confirmation
// is published once. Neither the live device registry nor later leases are
// consulted when reading history.
type clientObservation struct {
	exempt    bool
	lease     string
	mac       string
	confirmed atomic.Pointer[time.Time]
}

// DeviceMAC only joins queries bracketed by matching, unique observations.
// Entries completed during a scan or after a lease change remain IP-only.
func (e LogEntry) DeviceMAC() string {
	if e.client != nil {
		if until := e.client.confirmed.Load(); until != nil && e.Time.Before(*until) {
			return e.client.mac
		}
	}
	return ""
}

// SetUnfiltered replaces the devices, by normalized MAC, that skip ad filtering
// until the given time. A zero time has no end.
func (s *Server) SetUnfiltered(devices map[string]time.Time) {
	s.mu.Lock()
	s.unfiltered = devices
	s.mu.Unlock()
}

// Caller holds s.mu.
func (s *Server) skipsFilterLocked(client string) bool {
	if len(s.unfiltered) == 0 {
		return false
	}
	until, ok := s.unfiltered[s.owners[client]]
	return ok && (until.IsZero() || s.now().Before(until))
}

// ObserveDevices consumes a complete discovery, never a partial traffic poll.
// The usual cadence is 20 seconds. A missed scan breaks continuity.
func (s *Server) ObserveDevices(devices []model.Device, started time.Time) {
	next := make(map[string]*clientObservation)
	for _, d := range devices {
		if !d.Online {
			continue
		}
		ip, err := netip.ParseAddr(d.IP)
		if err != nil || !ip.IsGlobalUnicast() {
			continue
		}
		addr := ip.Unmap().String()
		if _, seen := next[addr]; seen || d.Internal {
			next[addr] = nil
			continue
		}
		mac, err := util.NormalizeMAC(d.MAC)
		if err != nil {
			next[addr] = nil
			continue
		}
		next[addr] = &clientObservation{mac: mac, lease: rand.Text(), exempt: d.Paused || d.Role == model.RoleDirectClean || d.UUCoexist}
	}
	// Unlike history, filtering uses the latest scan however old it is.
	owners := make(map[string]string, len(next))
	for addr, c := range next {
		if c != nil {
			owners[addr] = c.mac
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.owners = owners
	now := s.now()
	const maxGap = 30 * time.Second
	if started.After(s.clientsAt) && !now.Before(started) && now.Sub(s.clientsAt) <= maxGap {
		for addr, old := range s.clients {
			if cur := next[addr]; old != nil && cur != nil && old.mac == cur.mac {
				if old.exempt == cur.exempt {
					cur.lease = old.lease
				}
				old.confirmed.Store(&started)
			}
		}
	}
	if now.Before(started) || now.Sub(started) > maxGap {
		next = nil
	}
	s.clients, s.clientsAt = next, now
}
