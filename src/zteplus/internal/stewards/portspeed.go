package stewards

import (
	"bytes"
	"context"
	"io"
	"os"
	"strconv"
	"sync"
	"time"
)

const (
	portSpeedPath = "/proc/laninfo/portspeed"
	portPoll      = 500 * time.Millisecond
	switchCheck   = 30 * time.Second
)

// Stock firmware publishes bits transferred during its last refresh, even
// though the fields are named *_bps. Each port refreshes independently.
type portSample struct {
	sum, base netCounters
	epoch     uint64 // first poll of this uninterrupted series, zero when invalid
}

func (p portSample) estimate() netCounters {
	return netCounters{Rx: p.sum.Rx - p.base.Rx, Tx: p.sum.Tx - p.base.Tx}
}

type portWindow struct {
	portSample
	last               netCounters
	changed, skipUntil time.Duration
	stuckZero          bool
}

type portCache struct {
	mu      sync.Mutex
	origin  time.Time // one monotonic reference for all ports
	at      time.Duration
	seq     uint64
	ports   [9]portWindow
	retryAt [9]time.Time
}

// In between hardware reads, pending is an estimate for display only.
// The next pair of actual counters replaces it, never adding it twice.
type wanCache struct {
	live    portSample
	checked time.Time
	pending netCounters
}

func (w *wanCache) continuous(prev *wanCache) bool {
	return w.live.epoch != 0 && w.live.epoch == prev.live.epoch
}

func (m *Monitor) sampleSwitchLocked(iface string, now time.Time) (netCounters, wanCache, time.Time, bool) {
	s := m.Switch
	p, _ := s.cached(s.wan, now)
	w := wanCache{live: p}
	prev := &m.cache
	continuous := m.lastHardware && m.wanIface == iface && w.continuous(prev)
	if continuous && now.Truncate(switchCheck).Equal(prev.checked.Truncate(switchCheck)) {
		w.checked = prev.checked
		w.pending = p.estimate()
		return m.lastNet[iface], w, now, true
	}
	m.mu.Unlock()
	actual, ok := s.readSample(s.wan, now, p.epoch != 0)
	m.mu.Lock()
	if !ok {
		if !continuous {
			return netCounters{}, wanCache{}, now, false
		}
		// Close this interval with the observed bytes. Differencing the
		// next hardware read against this estimate reconciles the gap.
		actual = m.lastNet[iface]
		observed := p.estimate()
		actual.Rx += observed.Rx
		actual.Tx += observed.Tx
	}
	w.checked = m.now()
	if c := s.cache; c != nil {
		c.mu.Lock()
		wan := &c.ports[s.wanPort]
		if ok {
			// An idle port can legitimately repeat zero forever. Only
			// distrust it when a whole unchanged interval contradicts
			// actual traffic, and only until the next firmware update.
			if continuous && wan.epoch == p.epoch && wan.last == (netCounters{}) &&
				wan.changed <= prev.checked.Sub(c.origin) && actual != m.lastNet[iface] {
				wan.stuckZero = true
				w.live = portSample{}
			}
			wan.base, wan.skipUntil = wan.sum, w.checked.Sub(c.origin)+4*portPoll
		} else if wan.epoch == p.epoch {
			wan.base, wan.skipUntil = p.sum, 0
		}
		c.mu.Unlock()
	}
	return actual, w, w.checked, true
}

func parsePortSpeed(line []byte) (byte, netCounters, bool) {
	// The firmware can reorder the two counters and append max_* fields.
	line = bytes.TrimSpace(line)
	if len(line) < 5 || (line[4] != ' ' && line[4] != '\t') {
		return 0, netCounters{}, false
	}
	port, ok := ethIndex(string(line[:4]))
	if !ok {
		return 0, netCounters{}, false
	}
	var rx, tx []byte
	for field := range bytes.FieldsSeq(line[4:]) {
		const keyLen = len("rx_bps:")
		if len(field) < keyLen {
			continue
		}
		switch string(field[:keyLen]) {
		case "rx_bps:":
			if rx != nil {
				return 0, netCounters{}, false
			}
			rx = field[keyLen:]
		case "tx_bps:":
			if tx != nil {
				return 0, netCounters{}, false
			}
			tx = field[keyLen:]
		}
	}
	rxBits, errRx := strconv.ParseUint(string(rx), 10, 63)
	txBits, errTx := strconv.ParseUint(string(tx), 10, 63)
	return port, netCounters{Rx: rxBits / 8, Tx: txBits / 8}, errRx == nil && errTx == nil && rxBits%8 == 0 && txBits%8 == 0
}

func (c *portCache) poll(r ProcReader, now time.Time) bool {
	raw, err := r.ReadFile(portSpeedPath)
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.seq == 0 {
		c.origin = now
	}
	stamp := now.Sub(c.origin)
	if err != nil || stamp < c.at || stamp-c.at > 3*portPoll {
		c.origin, stamp = now, 0
		c.ports = [9]portWindow{}
	}
	c.at = stamp
	c.seq++
	var seen uint16
	if err == nil {
		for line := range bytes.Lines(raw) {
			n, delta, ok := parsePortSpeed(line)
			if !ok {
				continue
			}
			if seen&(1<<n) != 0 {
				c.ports[n] = portWindow{}
				continue
			}
			seen |= 1 << n
			p := &c.ports[n]
			if p.epoch != 0 && p.last == delta {
				continue
			}
			if p.epoch == 0 || p.stalled(stamp) {
				// The first snapshot may predate the start of observation.
				*p = portWindow{}
				p.epoch = c.seq
			} else {
				p.sum.Rx += delta.Rx
				p.sum.Tx += delta.Tx
				// The first interval can overlap the hardware anchor. Use
				// it for live rates only. After a long idle the interval
				// starts entirely after the anchor.
				if stamp < p.skipUntil {
					p.base = p.sum
					p.skipUntil = 0
				}
			}
			p.last, p.changed = delta, stamp
		}
	}
	for i := range c.ports {
		if seen&(1<<i) == 0 {
			c.ports[i] = portWindow{}
		}
	}
	return seen != 0
}

func (p *portWindow) stalled(stamp time.Duration) bool {
	return p.stuckZero || p.last != (netCounters{}) && stamp-p.changed >= 4*portPoll
}

func (s *SwitchStats) cached(iface string, now time.Time) (portSample, bool) {
	if s == nil || s.cache == nil {
		return portSample{}, false
	}
	n, ok := ethIndex(iface)
	if !ok {
		return portSample{}, false
	}
	c := s.cache
	c.mu.Lock()
	defer c.mu.Unlock()
	p := &c.ports[n]
	stamp := now.Sub(c.origin)
	// Repeated zero is normal on an idle link. A frozen non-zero report
	// must not keep displaying traffic after the firmware stops updating.
	if p.epoch == 0 || stamp-c.at > 3*portPoll || p.stalled(stamp) {
		return portSample{}, false
	}
	return p.portSample, true
}

// The driver uses single_open. Rewinding the same descriptor refreshes all
// ports without allocating a new file and byte slice every half second.
// A full Linux seq_file page (4096 B) matches both startup probing and runtime polling.
type portFile struct {
	f   *os.File
	buf [4096]byte
}

func (r *portFile) close() {
	if r.f != nil {
		r.f.Close()
		r.f = nil
	}
}

func (r *portFile) ReadFile(path string) ([]byte, error) {
	if r.f == nil {
		f, err := os.Open(path)
		if err != nil {
			return nil, err
		}
		r.f = f
	} else if _, err := r.f.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	n, err := r.f.Read(r.buf[:])
	if n == len(r.buf) {
		return nil, io.ErrShortBuffer
	}
	return r.buf[:n], err
}

// WatchPortSpeeds is the sole reader for both monitoring loops. A blocked
// station query or a slow dual-WAN metadata refresh cannot stall it.
func (s *SwitchStats) WatchPortSpeeds(ctx context.Context) {
	if s == nil || s.cache == nil {
		return
	}
	t := time.NewTicker(portPoll)
	defer t.Stop()
	var r portFile
	defer r.close()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if !s.cache.poll(&r, time.Now()) {
				r.close()
			}
		}
	}
}
