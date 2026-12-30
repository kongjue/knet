package nethistory

import (
	"strings"
	"time"
)

const (
	onlineAfter  = 8 * time.Second
	offlineAfter = time.Minute
	moveAfter    = 20 * time.Second
	lineAfter    = 8 * time.Second
	reachAfter   = 90 * time.Second
	// A silent sub-router tells nothing about its clients. After this long the
	// main router's own view counts again.
	silentAfter = 10 * time.Minute
	maxDevices  = 256
)

// Device is what one sample says about a device.
type Device struct {
	MAC, Name, IP, AP, APName, SSID, Band string
	Signal                                int
	Uptime                                int64 // seconds of the running session, when known
	Online                                bool
}

type Node struct {
	MAC, Name, IP string
	Online        bool
}

// Line is one broadband line. Reach is nil until somebody tested it.
type Line struct {
	ID, Label, IP string
	Up            bool
	Unknown       bool // state could not be read; neither up nor down
	Reach         *bool
}

type Sample struct {
	Devices []Device
	Nodes   []Node
	Lines   []Line
	// Reporting names the sub-routers (lower case MAC) whose client lists are current.
	Reporting map[string]bool
}

// waiting is a change that has not lasted long enough yet.
type waiting struct {
	to string
	at time.Time
}

// settle reports a change of have to now once it has lasted for need, with its start.
func (w *waiting) settle(have, now string, t time.Time, need time.Duration) (time.Time, bool) {
	if have == now {
		*w = waiting{}
		return t, false
	}
	if w.at.IsZero() || w.to != now {
		*w = waiting{now, t}
	}
	if t.Sub(w.at) < need {
		return t, false
	}
	at := w.at
	*w = waiting{}
	return at, true
}

type deviceState struct {
	seen             Device // as last seen online
	seenAt           time.Time
	online           bool
	since            time.Time // start of the session, zero when unknown
	silent           time.Time
	life, place, adr waiting
}

type nodeState struct {
	Node
	downAt time.Time
	life   waiting
}

type lineState struct {
	Line
	downAt, cutAt    time.Time
	reach            bool
	life, addr, cuts waiting
}

type timed struct {
	at time.Time
	Event
}

// Tracker turns samples into events. It is not safe for concurrent use.
type Tracker struct {
	devices map[string]*deviceState
	nodes   map[string]*nodeState
	lines   map[string]*lineState
	out     []timed
}

func (t *Tracker) emit(at time.Time, e Event) { t.out = append(t.out, timed{at, e}) }

func yes(b bool) string {
	if b {
		return "1"
	}
	return "0"
}

// Observe takes one sample. Everything in the first one is taken as given.
func (t *Tracker) Observe(s Sample, now time.Time) {
	if t.devices == nil {
		t.devices, t.nodes, t.lines = map[string]*deviceState{}, map[string]*nodeState{}, map[string]*lineState{}
		for _, d := range s.Devices {
			if len(t.devices) < maxDevices {
				t.devices[d.MAC] = &deviceState{seen: d, seenAt: now, online: d.Online}
			}
		}
	}
	t.observeNodes(s.Nodes, now)
	t.observeLines(s.Lines, now)
	seen := make(map[string]bool, len(s.Devices))
	for _, d := range s.Devices {
		seen[d.MAC] = true
		t.observeDevice(d, s.Reporting, now)
	}
	for mac, st := range t.devices {
		if seen[mac] {
			continue
		}
		t.observeDevice(Device{MAC: mac}, s.Reporting, now)
		if !st.online && st.life.at.IsZero() {
			delete(t.devices, mac)
		}
	}
}

func deviceEvent(kind string, d Device) Event {
	return Event{Kind: kind, MAC: d.MAC, Name: d.Name, IP: d.IP, AP: d.AP, APName: d.APName, SSID: d.SSID, Band: d.Band, Signal: d.Signal}
}

func (t *Tracker) observeDevice(d Device, reporting map[string]bool, now time.Time) {
	st := t.devices[d.MAC]
	if st == nil {
		if !d.Online || len(t.devices) >= maxDevices {
			return
		}
		st = &deviceState{seen: d}
		t.devices[d.MAC] = st
	}
	// The sub-router it was on is silent, and nobody else reports it.
	was := strings.ToLower(st.seen.AP)
	wifi := st.seen.Band != "" && st.seen.Band != "wired"
	if st.online && wifi && !reporting[was] && !reporting[strings.ToLower(d.AP)] {
		if st.silent.IsZero() {
			st.silent = now
		}
		if now.Sub(st.silent) < silentAfter {
			st.life, st.place, st.adr = waiting{}, waiting{}, waiting{}
			return
		}
	} else {
		st.silent = time.Time{}
	}

	need := onlineAfter
	if st.online {
		need = offlineAfter
	}
	if at, ok := st.life.settle(yes(st.online), yes(d.Online), now, need); ok {
		st.online = d.Online
		st.place, st.adr = waiting{}, waiting{}
		if d.Online {
			st.seen, st.seenAt, st.since = d, now, at
			t.emit(at, deviceEvent("online", d))
			return
		}
		e := deviceEvent("offline", st.seen)
		if !st.since.IsZero() {
			e.Dur = int64(at.Sub(st.since) / time.Second)
		} else if st.seen.Uptime > 0 {
			e.Dur = st.seen.Uptime + int64(max(0, at.Sub(st.seenAt))/time.Second)
		}
		st.since = time.Time{}
		t.emit(at, e)
		return
	}
	if !st.online || !d.Online {
		// A missing observation breaks continuity even before offline settles.
		st.place, st.adr = waiting{}, waiting{}
		return
	}
	// A device whose place is not known at the moment has not moved.
	if d.AP == "" || d.Band == "" && st.seen.Band != "" {
		d.AP, d.APName, d.SSID, d.Band = st.seen.AP, st.seen.APName, st.seen.SSID, st.seen.Band
	}
	if d.IP == "" {
		d.IP = st.seen.IP
	}
	place := func(x Device) string { return strings.ToLower(x.AP) + "|" + x.SSID + "|" + x.Band }
	at, moved := st.place.settle(place(st.seen), place(d), now, moveAfter)
	if st.seen.AP == "" || st.seen.Band == "" {
		moved = false // only learned now where it is
		st.seen.AP, st.seen.APName, st.seen.SSID, st.seen.Band = d.AP, d.APName, d.SSID, d.Band
	}
	if moved {
		e := deviceEvent("roam", d)
		if e.From, e.To = st.seen.APName, d.APName; strings.EqualFold(st.seen.AP, d.AP) {
			e.From, e.To = radioName(st.seen), radioName(d)
		}
		t.emit(at, e)
	} else if place(st.seen) != place(d) {
		d.AP, d.APName, d.SSID, d.Band = st.seen.AP, st.seen.APName, st.seen.SSID, st.seen.Band
	}
	if at, ok := st.adr.settle(st.seen.IP, d.IP, now, moveAfter); ok && st.seen.IP != "" {
		e := deviceEvent("ip_change", d)
		e.From, e.To = st.seen.IP, d.IP
		t.emit(at, e)
	} else if !ok && st.seen.IP != "" {
		d.IP = st.seen.IP
	}
	if d.Signal == 0 {
		d.Signal = st.seen.Signal
	}
	st.seen, st.seenAt = d, now
}

func radioName(d Device) string { return strings.TrimSpace(d.SSID + " " + d.Band) }

func (t *Tracker) observeNodes(nodes []Node, now time.Time) {
	seen := map[string]bool{}
	for _, n := range nodes {
		seen[n.MAC] = true
		st := t.nodes[n.MAC]
		if st == nil {
			t.nodes[n.MAC] = &nodeState{Node: n}
			continue
		}
		t.node(st, n, now)
	}
	for mac, st := range t.nodes {
		if !seen[mac] {
			gone := st.Node
			gone.Online = false
			t.node(st, gone, now)
		}
	}
}

func (t *Tracker) node(st *nodeState, n Node, now time.Time) {
	at, ok := st.life.settle(yes(st.Online), yes(n.Online), now, moveAfter)
	n2 := st.Node
	if n.Name != "" {
		n2.Name = n.Name
	}
	if n.IP != "" {
		n2.IP = n.IP
	}
	if ok {
		n2.Online = n.Online
		e := Event{Kind: "ap_offline", AP: n.MAC, APName: n2.Name, IP: n2.IP, urgent: true}
		if n.Online {
			e.Kind = "ap_online"
			if !st.downAt.IsZero() {
				e.Dur = int64(at.Sub(st.downAt) / time.Second)
			}
		} else {
			st.downAt = at
		}
		t.emit(at, e)
	}
	st.Node = n2
}

func (t *Tracker) observeLines(lines []Line, now time.Time) {
	seen := map[string]bool{}
	for _, l := range lines {
		seen[l.ID] = true
		st := t.lines[l.ID]
		if l.Unknown {
			// No evidence either way: keep the last known state.
			if st != nil {
				st.life = waiting{}
			}
			continue
		}
		if st == nil {
			t.lines[l.ID] = &lineState{Line: l, reach: l.Reach == nil || *l.Reach}
			continue
		}
		t.line(st, l, now)
	}
	for id, st := range t.lines {
		if !seen[id] {
			t.line(st, Line{ID: id, Label: st.Label}, now)
		}
	}
}

func (t *Tracker) line(st *lineState, l Line, now time.Time) {
	st.Label = l.Label
	event := func(kind string, from time.Time, at time.Time) {
		e := Event{Kind: kind, Line: l.ID, Name: l.Label, IP: l.IP, urgent: true}
		if !from.IsZero() {
			e.Dur = int64(at.Sub(from) / time.Second)
		}
		t.emit(at, e)
	}
	if at, ok := st.life.settle(yes(st.Up), yes(l.Up), now, lineAfter); ok {
		st.Up = l.Up
		st.cuts, st.addr = waiting{}, waiting{}
		if l.Up {
			event("wan_up", st.downAt, at)
			st.downAt = time.Time{}
		} else {
			st.downAt = at
			event("wan_down", time.Time{}, at)
		}
		st.reach, st.cutAt = true, time.Time{}
	}
	if !st.Up || !l.Up {
		return
	}
	if l.IP != "" {
		if at, ok := st.addr.settle(st.IP, l.IP, now, lineAfter); ok {
			if st.IP != "" {
				t.emit(at, Event{Kind: "wan_ip", Line: l.ID, Name: l.Label, From: st.IP, To: l.IP})
			}
			st.IP = l.IP
		}
	}
	if l.Reach == nil {
		return
	}
	if at, ok := st.cuts.settle(yes(st.reach), yes(*l.Reach), now, reachAfter); ok {
		st.reach = *l.Reach
		if st.reach {
			event("wan_reach", st.cutAt, at)
			st.cutAt = time.Time{}
		} else {
			st.cutAt = at
			event("wan_cut", time.Time{}, at)
		}
	}
}

// Note adds something that was done rather than observed.
func (t *Tracker) Note(at time.Time, e Event) { t.emit(at, e) }

// Urgent marks an event that should not wait for the next batch.
func Urgent(e Event) Event { e.urgent = true; return e }

// Take returns the finished events once the clock can be trusted. Until then
// they wait, bounded, and get their time from how long ago they happened.
func (t *Tracker) Take(now time.Time, clockValid bool) []Event {
	if !clockValid {
		if over := len(t.out) - maxPending; over > 0 {
			t.out = append([]timed(nil), t.out[over:]...)
		}
		return nil
	}
	out := make([]Event, len(t.out))
	for i, e := range t.out {
		// Sub uses the monotonic clock, so a corrected wall clock does not matter.
		e.TS = now.Add(-now.Sub(e.at)).UnixMilli()
		out[i] = e.Event
	}
	t.out = nil
	return out
}
