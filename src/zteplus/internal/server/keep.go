package server

// Readings live in memory. A copy on the RAM disk lets them survive a restart
// of the panel (an update for example); a small copy of the line health and the
// temperature goes to flash once an hour and survives a reboot too.

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/gob"
	"net/netip"
	"os"
	"path/filepath"
	"time"

	"zteplus/internal/config"
	"zteplus/internal/stewards"
)

const (
	keepEvery = 5 * time.Minute
	keepFile  = "readings.gob.gz"
)

type keptRing struct {
	Step, Last int64
	Sum        [][2]int64
	N          []uint16
}

type keptState struct {
	Alerts     stewards.AlertState
	At         time.Time
	Slots      map[string][]lineSlot
	Reconnects map[string]int
	Addresses  map[string]string
	Temps      []tempPoint

	// Only in the RAM copy.
	Ports     map[string][]portPoint
	Fine, Day map[string]keptRing
	APs       []apMoment
	Since     time.Time
	Names     []string
	Domains   map[string][]domSlot
	Hosts     map[string]string
}

func (s *Server) runDir() string {
	if s.cfg.DevMock {
		return s.consoleDir()
	}
	return config.DefaultRuntimeDir()
}

func keepRings(in map[string]*devRing) map[string]keptRing {
	out := map[string]keptRing{}
	for mac, r := range in {
		out[mac] = keptRing{r.step, r.last, append([][2]int64(nil), r.sum...), append([]uint16(nil), r.n...)}
	}
	return out
}

func restoreRings(in map[string]keptRing, step time.Duration, keep int) map[string]*devRing {
	out := map[string]*devRing{}
	for mac, k := range in {
		r := newDevRing(step, keep)
		if k.Step == r.step && len(k.Sum) == keep && len(k.N) == keep {
			r.last, r.sum, r.n = k.Last, k.Sum, k.N
			out[mac] = r
		}
	}
	return out
}

func (s *Server) snapshotReadings(now time.Time, all bool) ([]byte, error) {
	k := keptState{At: now, Slots: map[string][]lineSlot{}, Reconnects: map[string]int{}, Addresses: map[string]string{}}
	m := &s.metrics
	m.mu.Lock()
	for id, l := range m.lines {
		k.Slots[id] = append([]lineSlot(nil), l.Slots...)
		k.Reconnects[id], k.Addresses[id] = l.Reconnects, l.IPv4
	}
	k.Temps = append(k.Temps, m.temps...)
	if all {
		k.Ports = map[string][]portPoint{}
		for name, p := range m.past {
			k.Ports[name] = append([]portPoint(nil), p...)
		}
	}
	m.mu.Unlock()
	if a := s.history.alerts; a != nil {
		s.history.mu.Lock()
		k.Alerts = a.Snapshot()
		s.history.mu.Unlock()
	}
	if !all {
		return pack(k)
	}
	s.devs.mu.Lock()
	k.Fine, k.Day = keepRings(s.devs.fine), keepRings(s.devs.day)
	s.devs.mu.Unlock()
	s.ap.mu.Lock()
	k.APs = append(k.APs, s.ap.past...)
	s.ap.mu.Unlock()
	d := &s.domains
	d.mu.Lock()
	defer d.mu.Unlock() // the slices below are packed without a copy
	k.Since, k.Names, k.Domains, k.Hosts = d.since, d.names, d.devs, map[string]string{}
	for ip, host := range d.hosts {
		k.Hosts[ip.String()] = host
	}
	return pack(k)
}

func pack(k keptState) ([]byte, error) {
	var b bytes.Buffer
	z, _ := gzip.NewWriterLevel(&b, gzip.BestSpeed)
	if err := gob.NewEncoder(z).Encode(k); err != nil {
		return nil, err
	}
	err := z.Close()
	return b.Bytes(), err
}

func unpack(raw []byte) (k keptState, err error) {
	z, err := gzip.NewReader(bytes.NewReader(raw))
	if err == nil {
		err = gob.NewDecoder(z).Decode(&k)
	}
	return k, err
}

func (s *Server) saveReadings(now time.Time, all bool) error {
	raw, err := s.snapshotReadings(now, all)
	if err != nil {
		return err
	}
	if !all {
		return s.writeConsoleFile(keepFile, raw)
	}
	path := filepath.Join(s.runDir(), keepFile)
	if err := os.WriteFile(path+".tmp", raw, 0o600); err != nil {
		os.Remove(path + ".tmp")
		return err
	}
	return os.Rename(path+".tmp", path)
}

// loadReadings runs before the samplers start.
func (s *Server) loadReadings() {
	// Only use old device addresses for the baseline, never replay events.
	var since int64
	if a := s.history.alerts; a != nil {
		defer func() { s.history.store.VisitDevices(since, func(mac string) { a.Remember(mac) }) }()
	}
	raw, err := os.ReadFile(filepath.Join(s.runDir(), keepFile))
	var k keptState
	if err == nil {
		k, err = unpack(raw)
	}
	if err != nil {
		if raw, _ = s.readConsoleFile(keepFile); len(raw) == 0 {
			return
		}
		if k, err = unpack(raw); err != nil {
			return
		}
	}
	m := &s.metrics
	m.lines = map[string]*lineMetric{}
	for id, slots := range k.Slots {
		m.lines[id] = &lineMetric{ID: id, Up: true, IPv4: k.Addresses[id], Reconnects: k.Reconnects[id], Slots: slots, Probes: []lineProbe{}}
	}
	m.temps = k.Temps
	if a := s.history.alerts; a != nil {
		a.Restore(k.Alerts)
		if len(k.Alerts.Known) > 0 {
			since = k.At.Add(-time.Minute).UnixMilli()
		}
		for mac := range k.Fine {
			a.Remember(mac)
		}
	}
	if len(k.Ports) > 0 {
		m.past, m.sums, m.open = k.Ports, map[string]portPoint{}, time.Now()
	}
	if len(k.Fine) > 0 {
		s.devs.fine = restoreRings(k.Fine, devFineStep, devFineKeep)
		s.devs.day = restoreRings(k.Day, devCoarseStep, devCoarseKeep)
		for mac := range s.devs.fine {
			if s.devs.day[mac] == nil {
				delete(s.devs.fine, mac)
			}
		}
	}
	s.ap.past = k.APs
	d := &s.domains
	for _, slots := range k.Domains {
		for _, slot := range slots {
			for _, r := range slot.Rows {
				if int(r.ID) >= len(k.Names) {
					return
				}
			}
		}
	}
	d.since, d.names, d.devs, d.ids = k.Since, k.Names, k.Domains, map[string]uint32{}
	for i, name := range k.Names {
		d.ids[name] = uint32(i)
	}
	for ip, host := range k.Hosts {
		if a, err := netip.ParseAddr(ip); err == nil {
			d.learn(a, host)
		}
	}
}

func (s *Server) runReadings(ctx context.Context) {
	t := time.NewTicker(keepEvery)
	defer t.Stop()
	hour := time.Now().Hour()
	note := func(err error) {
		if err != nil && s.log != nil {
			s.log.Printf("readings: %v", err)
		}
	}
	for {
		select {
		case <-ctx.Done():
			note(s.saveReadings(time.Now(), true))
			return
		case now := <-t.C:
			note(s.saveReadings(now, true))
			if now.Hour() != hour && now.After(clockFloor) {
				hour = now.Hour()
				note(s.saveReadings(now, false))
			}
		}
	}
}
