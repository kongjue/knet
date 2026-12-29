// Package nethistory remembers what happened in the home network: devices that
// came and went, lines that dropped, changes made in the console. Recent events
// wait in memory and are written to flash in compressed batches.
package nethistory

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	KeepDays  = 90
	PageLimit = 500

	maxBytes     = 2 << 20
	maxFile      = 256 << 10
	maxPending   = 1500
	batchEvents  = 100
	flushEvery   = 30 * time.Minute
	urgentEvery  = 5 * time.Minute
	maxBatchSize = 1 << 20 // uncompressed

	frameMagic = "NH1\n"
	frameHead  = 28 // magic, length, checksum, oldest, newest
	fileSuffix = ".nh"
)

// Event is one line of the history. Fields that were not known stay empty.
type Event struct {
	ID     string `json:"id"`
	TS     int64  `json:"ts"` // milliseconds
	Kind   string `json:"kind"`
	MAC    string `json:"mac,omitempty"`
	Name   string `json:"name,omitempty"`
	IP     string `json:"ip,omitempty"`
	AP     string `json:"ap,omitempty"`      // the sub-router's MAC, "router" for the main one
	APName string `json:"ap_name,omitempty"` // as it was called then
	SSID   string `json:"ssid,omitempty"`
	Band   string `json:"band,omitempty"` // 2.4G, 5G, wired
	Signal int    `json:"signal,omitempty"`
	Dur    int64  `json:"dur,omitempty"` // seconds online, or seconds a line was down
	From   string `json:"from,omitempty"`
	To     string `json:"to,omitempty"`
	Line   string `json:"line,omitempty"` // wan1, wan2
	Op     string `json:"op,omitempty"`
	Result string `json:"result,omitempty"`
	// Host alerts (kind alert, alert_clear): the stable code of the fault,
	// its family and object, and the host's own wording at the time.
	Code   string `json:"code,omitempty"`
	Family string `json:"family,omitempty"`
	Object string `json:"object,omitempty"`
	Level  string `json:"level,omitempty"`
	Text   string `json:"text,omitempty"`

	urgent bool
}

type frame struct {
	off      int64
	size     int64 // with the head
	min, max int64
}

type segment struct {
	name   string
	size   int64 // up to the last whole frame
	frames []frame
}

// Store is safe for concurrent use. No method that adds events touches flash.
type Store struct {
	dir string

	mu        sync.Mutex
	segs      []segment // oldest first
	pending   []Event
	writing   []Event
	seq       uint64
	lost      int
	dirty     time.Time // when the oldest pending event was added
	urgent    bool
	lastFlush time.Time

	ioMu sync.Mutex // held while files change
}

// Open reads the index of dir. Damaged files cost their damaged part, never the start.
func Open(dir string) *Store {
	s := &Store{dir: dir}
	names, _ := os.ReadDir(dir)
	for _, e := range names {
		if e.Type().IsRegular() && strings.HasSuffix(e.Name(), fileSuffix) {
			if seg, ok := readIndex(filepath.Join(dir, e.Name())); ok {
				seg.name = e.Name()
				s.segs = append(s.segs, seg)
			}
		}
	}
	slices.SortFunc(s.segs, func(a, b segment) int { return strings.Compare(a.name, b.name) })
	return s
}

// readIndex walks the frame heads. Only the last frame can be torn by a power
// cut, so only that one is read in full.
func readIndex(path string) (segment, bool) {
	f, err := os.Open(path)
	if err != nil {
		return segment{}, false
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return segment{}, false
	}
	var seg segment
	for {
		var h [frameHead]byte
		if _, err := f.ReadAt(h[:], seg.size); err != nil || string(h[:4]) != frameMagic {
			break
		}
		fr := frame{off: seg.size, size: frameHead + int64(binary.BigEndian.Uint32(h[4:])),
			min: int64(binary.BigEndian.Uint64(h[12:])), max: int64(binary.BigEndian.Uint64(h[20:]))}
		if fr.size > maxFile || fr.off+fr.size > info.Size() {
			break
		}
		seg.frames = append(seg.frames, fr)
		seg.size += fr.size
	}
	if n := len(seg.frames); n > 0 {
		if _, err := readFrame(f, seg.frames[n-1]); err != nil {
			seg.size = seg.frames[n-1].off
			seg.frames = seg.frames[:n-1]
		}
	}
	return seg, true
}

func readFrame(f io.ReaderAt, fr frame) ([]Event, error) {
	b := make([]byte, fr.size)
	if _, err := f.ReadAt(b, fr.off); err != nil {
		return nil, err
	}
	if string(b[:4]) != frameMagic || crc32.ChecksumIEEE(b[12:]) != binary.BigEndian.Uint32(b[8:]) {
		return nil, errors.New("damaged history frame")
	}
	zr, err := gzip.NewReader(bytes.NewReader(b[frameHead:]))
	if err != nil {
		return nil, err
	}
	var out []Event
	err = json.NewDecoder(io.LimitReader(zr, maxBatchSize)).Decode(&out)
	return out, err
}

func encodeFrame(events []Event) ([]byte, frame, error) {
	var buf bytes.Buffer
	buf.Write(make([]byte, frameHead))
	zw, _ := gzip.NewWriterLevel(&buf, gzip.BestCompression)
	if err := json.NewEncoder(zw).Encode(events); err != nil {
		return nil, frame{}, err
	}
	if err := zw.Close(); err != nil {
		return nil, frame{}, err
	}
	b := buf.Bytes()
	fr := frame{size: int64(len(b)), min: events[0].TS, max: events[0].TS}
	for _, e := range events {
		fr.min, fr.max = min(fr.min, e.TS), max(fr.max, e.TS)
	}
	copy(b, frameMagic)
	binary.BigEndian.PutUint32(b[4:], uint32(len(b)-frameHead))
	binary.BigEndian.PutUint64(b[12:], uint64(fr.min))
	binary.BigEndian.PutUint64(b[20:], uint64(fr.max))
	binary.BigEndian.PutUint32(b[8:], crc32.ChecksumIEEE(b[12:]))
	return b, fr, nil
}

// Add takes events with a valid time. now is when they were noticed.
func (s *Store) Add(now time.Time, events ...Event) {
	if len(events) == 0 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range events {
		s.seq++
		e.ID = fmt.Sprintf("%x-%x", now.UnixMilli(), s.seq)
		s.urgent = s.urgent || e.urgent
		if len(s.pending) == 0 {
			s.dirty = now
		}
		s.pending = append(s.pending, e)
	}
	if over := len(s.pending) - maxPending; over > 0 { // flash has been failing for long
		s.pending = slices.Clone(s.pending[over:])
		s.lost += over
	}
}

// Newest is the time of the latest stored event, 0 when there is none.
func (s *Store) Newest() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out int64
	for _, seg := range s.segs {
		for _, f := range seg.frames {
			out = max(out, f.max)
		}
	}
	for _, e := range s.pending {
		out = max(out, e.TS)
	}
	return out
}

// Due tells whether the waiting events should be written now.
func (s *Store) Due(now time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.pending) == 0 {
		return false
	}
	since := now.Sub(s.lastFlush)
	if s.lastFlush.IsZero() {
		since = flushEvery
	}
	return s.urgent && since >= urgentEvery ||
		len(s.pending) >= batchEvents && since >= urgentEvery ||
		now.Sub(s.dirty) >= flushEvery
}

// Flush writes the waiting events as one frame and drops what is too old or too much.
func (s *Store) Flush(now time.Time) error {
	s.ioMu.Lock()
	defer s.ioMu.Unlock()
	s.mu.Lock()
	if len(s.pending) == 0 {
		s.mu.Unlock()
		return nil
	}
	s.writing, s.pending = s.pending, nil
	s.urgent, s.lastFlush = false, now
	batch := s.writing
	name, at := "", int64(0)
	day := now.UTC().Format("20060102")
	if n := len(s.segs); n > 0 && strings.HasPrefix(s.segs[n-1].name, day) && s.segs[n-1].size < maxFile {
		name, at = s.segs[n-1].name, s.segs[n-1].size
	}
	s.mu.Unlock()

	data, fr, err := encodeFrame(batch)
	if err == nil {
		if name == "" {
			name = fmt.Sprintf("%s-%013x%s", day, now.UnixMilli(), fileSuffix)
		}
		err = s.write(name, at, data)
	}

	s.mu.Lock()
	s.writing = nil
	if err != nil { // keep them for the next try
		s.pending = append(batch, s.pending...)
		s.dirty = now
		s.mu.Unlock()
		return err
	}
	fr.off = at
	if at == 0 {
		s.segs = append(s.segs, segment{name: name})
	}
	last := &s.segs[len(s.segs)-1]
	last.frames = append(slices.Clip(last.frames), fr)
	last.size = at + fr.size
	total := int64(0)
	for _, seg := range s.segs {
		total += seg.size
	}
	oldest := now.Add(-KeepDays * 24 * time.Hour).UnixMilli()
	var drop []string
	for len(s.segs) > 1 && (total > maxBytes || newest(s.segs[0]) < oldest) {
		drop = append(drop, s.segs[0].name)
		total -= s.segs[0].size
		s.segs = slices.Clone(s.segs[1:])
	}
	s.mu.Unlock()
	for _, n := range drop {
		err = errors.Join(err, os.Remove(filepath.Join(s.dir, n)))
	}
	return err
}

func newest(seg segment) int64 {
	out := int64(0)
	for _, f := range seg.frames {
		out = max(out, f.max)
	}
	return out
}

func (s *Store) write(name string, at int64, data []byte) error {
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(filepath.Join(s.dir, name), os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	// A torn frame of an earlier write may stand behind the last whole one.
	err = f.Truncate(at)
	if err == nil {
		_, err = f.WriteAt(data, at)
	}
	if err == nil {
		err = f.Sync()
	}
	return errors.Join(err, f.Close())
}

type Page struct {
	Events []Event `json:"events"` // newest first
	// Next is the until of the following page, 0 when this one reaches since.
	Next int64 `json:"next"`
	// Since is the oldest event there is, 0 when there is none.
	Since int64 `json:"since"`
}

// VisitDevices streams the persisted device baseline at startup, before
// sampling begins. Walk each frame only once, even on a full history.
func (s *Store) VisitDevices(since int64, visit func(string)) {
	for _, seg := range s.segs {
		if newest(seg) < since {
			continue
		}
		f, err := os.Open(filepath.Join(s.dir, seg.name))
		if err != nil {
			continue
		}
		for _, fr := range seg.frames {
			if fr.max < since {
				continue
			}
			events, _ := readFrame(f, fr)
			for _, e := range events {
				if e.MAC != "" {
					visit(e.MAC)
				}
			}
		}
		f.Close()
	}
}

// Query lists events from since to until, both included, of one device when mac is set.
func (s *Store) Query(since, until int64, mac string, limit int) Page {
	if limit < 1 || limit > PageLimit {
		limit = PageLimit
	}
	want := func(e *Event) bool {
		return e.TS >= since && e.TS <= until && (mac == "" || strings.EqualFold(e.MAC, mac))
	}
	s.mu.Lock()
	segs := slices.Clone(s.segs)
	var out []Event
	var page Page
	for _, list := range [][]Event{s.writing, s.pending} {
		for i := range list {
			if page.Since == 0 || list[i].TS < page.Since {
				page.Since = list[i].TS
			}
			if want(&list[i]) {
				out = append(out, list[i])
			}
		}
	}
	s.mu.Unlock()

	type place struct {
		name string
		frame
	}
	var todo []place
	for _, seg := range segs {
		for _, f := range seg.frames {
			if page.Since == 0 || f.min < page.Since {
				page.Since = f.min
			}
			if f.max >= since && f.min <= until {
				todo = append(todo, place{seg.name, f})
			}
		}
	}
	slices.SortFunc(todo, func(a, b place) int { return int(min(max(b.max-a.max, -1), 1)) })

	byTime := func(a, b Event) int {
		if a.TS != b.TS {
			return int(min(max(b.TS-a.TS, -1), 1))
		}
		return strings.Compare(b.ID, a.ID)
	}
	var f *os.File
	open := ""
	defer func() {
		if f != nil {
			f.Close()
		}
	}()
	for _, p := range todo {
		if len(out) > limit {
			slices.SortFunc(out, byTime)
			if out = out[:limit+1]; p.max < out[limit].TS {
				break // every frame left is older than the page
			}
		}
		if open != p.name {
			if f != nil {
				f.Close()
			}
			f, _ = os.Open(filepath.Join(s.dir, p.name))
			open = p.name
		}
		if f == nil {
			continue
		}
		events, _ := readFrame(f, p.frame)
		for i := range events {
			if want(&events[i]) {
				out = append(out, events[i])
			}
		}
	}
	slices.SortFunc(out, byTime)
	page.Events = out
	if len(out) <= limit {
		return page
	}
	// Cut between two different times, so that no event is skipped or repeated.
	edge := out[limit].TS
	n := slices.IndexFunc(out, func(e Event) bool { return e.TS <= edge })
	if n > 0 {
		page.Events, page.Next = out[:n], edge
		return page
	}
	// One instant fills the page. Take what fits and step past it.
	page.Events, page.Next = out[:limit], edge-1
	return page
}
