package devpolicy

import (
	"encoding/json"
	"os"
	"sync"
	"time"

	"zteplus/internal/util"
)

// Sample is one device rate reading in bits per second, as the device sees
// it (down = what it receives).
type Sample struct {
	MAC  string
	Down int64
	Up   int64
}

// Gaps longer than this mean readings were missed, so today's total is no
// longer complete.
const maxSampleGap = 5 * time.Minute

// Meter integrates device rates into per-day byte totals.  It is fed by the
// existing 10-second device history sampler and keeps one small map in RAM.
type Meter struct {
	mu        sync.Mutex
	day       string    // local date being counted
	dayStart  time.Time // local midnight of day
	coverFrom time.Time // totals are complete from this instant
	lossy     bool      // restored after a restart; the last minutes may be missing
	last      time.Time
	bytes     map[string]int64
	dirty     bool
}

// Usage is today's estimate for one device.
type Usage struct {
	Bytes int64
	// Known is false when readings for part of today are missing (the panel
	// started late, or the sampler stalled); quota is then not enforced.
	Known bool
	// Lossy means totals were restored after a restart and may miss a little.
	Lossy bool
	Since time.Time
}

func dayKey(t time.Time, loc *time.Location) (string, time.Time) {
	l := t.In(loc)
	y, m, d := l.Date()
	return l.Format("2006-01-02"), time.Date(y, m, d, 0, 0, 0, 0, loc)
}

// Add integrates one round of samples taken at now.
func (m *Meter) Add(now time.Time, loc *time.Location, samples []Sample) {
	m.mu.Lock()
	defer m.mu.Unlock()
	key, start := dayKey(now, loc)
	gap := m.last.IsZero() || now.Sub(m.last) > maxSampleGap || !now.After(m.last)
	from := m.last
	if key != m.day {
		continuous := !gap && m.day != ""
		m.day, m.dayStart = key, start
		m.bytes = map[string]int64{}
		m.lossy = false
		if continuous {
			m.coverFrom = start
			// Only the part after midnight belongs to the new day.
			if from.Before(start) {
				from = start
			}
		} else {
			m.coverFrom = now
		}
		m.dirty = true
	} else if gap && !m.last.IsZero() {
		// Readings were missed while counting today.
		m.coverFrom = now
	} else if m.last.IsZero() && m.coverFrom.IsZero() {
		m.coverFrom = now
	}
	if m.bytes == nil {
		m.bytes = map[string]int64{}
	}
	if !gap {
		dt := now.Sub(from).Seconds()
		for _, s := range samples {
			if s.Down <= 0 && s.Up <= 0 {
				continue
			}
			mac, err := util.NormalizeMAC(s.MAC)
			if err != nil {
				continue
			}
			if _, ok := m.bytes[mac]; !ok && len(m.bytes) >= MaxDevices*2 {
				continue
			}
			add := int64(float64(max(s.Down, 0)+max(s.Up, 0)) / 8 * dt)
			if add > 0 {
				m.bytes[mac] += add
				m.dirty = true
			}
		}
	}
	m.last = now
}

// Usage returns today's total for mac.
func (m *Meter) Usage(mac string, now time.Time, loc *time.Location) Usage {
	m.mu.Lock()
	defer m.mu.Unlock()
	key, start := dayKey(now, loc)
	if key != m.day || m.last.IsZero() || now.Sub(m.last) > maxSampleGap {
		return Usage{}
	}
	return Usage{
		Bytes: m.bytes[mac],
		Known: !m.coverFrom.After(start.Add(maxSampleGap)),
		Lossy: m.lossy,
		Since: m.coverFrom,
	}
}

// Persisted is the small JSON written to tmpfs and, rarely, to flash.
type Persisted struct {
	Day       string           `json:"day"`
	CoverFrom int64            `json:"cover_from"`
	SavedAt   int64            `json:"saved_at"`
	Bytes     map[string]int64 `json:"bytes"`
}

// Snapshot returns the current totals restricted to keep (nil = all) and
// clears the dirty flag.
func (m *Meter) Snapshot(now time.Time, keep func(mac string) bool) (Persisted, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	p := Persisted{Day: m.day, CoverFrom: m.coverFrom.Unix(), SavedAt: now.Unix(), Bytes: map[string]int64{}}
	for mac, b := range m.bytes {
		if keep == nil || keep(mac) {
			p.Bytes[mac] = b
		}
	}
	dirty := m.dirty
	m.dirty = false
	return p, dirty
}

// Dirty reports unsaved changes without clearing them.
func (m *Meter) Dirty() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.dirty
}

// Restore loads saved totals of the same local day.  Totals saved more than
// a few minutes ago are kept but marked lossy: what was used between the save
// and the restart is missing.
func (m *Meter) Restore(p Persisted, now time.Time, loc *time.Location) bool {
	key, start := dayKey(now, loc)
	if p.Day != key || p.SavedAt <= 0 || p.SavedAt > now.Unix()+60 {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.day, m.dayStart = key, start
	m.bytes = map[string]int64{}
	for raw, b := range p.Bytes {
		if mac, err := util.NormalizeMAC(raw); err == nil && b > 0 {
			m.bytes[mac] = b
		}
	}
	m.coverFrom = time.Unix(p.CoverFrom, 0)
	saved := time.Unix(p.SavedAt, 0)
	m.lossy = now.Sub(saved) > maxSampleGap
	// The first Add after a restore integrates from now, not from the save.
	m.last = time.Time{}
	if !m.lossy {
		m.last = saved
	}
	return true
}

// LoadPersisted reads a saved meter file.
func LoadPersisted(path string) (Persisted, bool) {
	b, err := os.ReadFile(path)
	if err != nil {
		return Persisted{}, false
	}
	var p Persisted
	if json.Unmarshal(b, &p) != nil {
		return Persisted{}, false
	}
	return p, true
}

// SavePersisted writes a meter file atomically.
func SavePersisted(path string, p Persisted) error {
	b, err := json.Marshal(p)
	if err != nil {
		return err
	}
	return util.AtomicWriteFile(path, b, 0o600)
}
