package nethistory

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

var t0 = time.Now()

func at(sec int) time.Time { return t0.Add(time.Duration(sec) * time.Second) }

const (
	phone = "02:00:00:00:00:01"
	apA   = "02:00:00:00:0a:00"
	apB   = "02:00:00:00:0b:00"
)

func wifi(ap, name string) Device {
	return Device{MAC: phone, Name: "Phone", IP: "192.0.2.10", AP: ap, APName: name, SSID: "Home", Band: "5G", Signal: -50, Online: true}
}

func devices(d ...Device) Sample {
	return Sample{Devices: d, Reporting: map[string]bool{apA: true, apB: true}}
}

func kinds(ev []Event) (out []string) {
	for _, e := range ev {
		out = append(out, e.Kind)
	}
	return out
}

func expect(t *testing.T, tr *Tracker, sec int, want ...string) []Event {
	t.Helper()
	got := tr.Take(at(sec), true)
	if fmt.Sprint(kinds(got)) != fmt.Sprint(want) {
		t.Fatalf("at %d s: got %v, want %v", sec, kinds(got), want)
	}
	return got
}

func TestFirstSampleIsBaseline(t *testing.T) {
	var tr Tracker
	for s := 0; s < 100; s += 10 {
		tr.Observe(devices(wifi(apA, "A")), at(s))
	}
	expect(t, &tr, 100)
}

func TestOnlineOfflineWithSession(t *testing.T) {
	var tr Tracker
	tr.Observe(devices(), at(0))
	tr.Observe(devices(wifi(apA, "A")), at(10))
	expect(t, &tr, 10)
	tr.Observe(devices(wifi(apA, "A")), at(20))
	on := expect(t, &tr, 20, "online")[0]
	if on.TS != at(10).UnixMilli() || on.APName != "A" || on.Signal != -50 || on.SSID != "Home" {
		t.Fatalf("online event: %+v", on)
	}
	for s := 30; s < 300; s += 10 {
		tr.Observe(devices(wifi(apA, "A")), at(s))
	}
	for s := 300; s <= 370; s += 10 {
		tr.Observe(devices(), at(s))
	}
	off := expect(t, &tr, 370, "offline")[0]
	if off.TS != at(300).UnixMilli() || off.Dur != 290 || off.IP != "192.0.2.10" {
		t.Fatalf("offline event: %+v", off)
	}
}

func TestShortGapIsNoEvent(t *testing.T) {
	var tr Tracker
	tr.Observe(devices(wifi(apA, "A")), at(0))
	for s := 10; s <= 40; s += 10 {
		tr.Observe(devices(), at(s))
	}
	for s := 50; s <= 200; s += 10 {
		tr.Observe(devices(wifi(apA, "A")), at(s))
	}
	expect(t, &tr, 200)
}

func TestSessionLengthFromRouter(t *testing.T) {
	var tr Tracker
	d := wifi(apA, "A")
	d.Uptime = 3600
	tr.Observe(devices(d), at(0))
	for s := 10; s <= 80; s += 10 {
		tr.Observe(devices(), at(s))
	}
	if off := expect(t, &tr, 80, "offline")[0]; off.Dur != 3610 {
		t.Fatalf("session %d", off.Dur)
	}
}

func TestRoamAndAddress(t *testing.T) {
	var tr Tracker
	tr.Observe(devices(wifi(apA, "A")), at(0))
	for s := 10; s <= 40; s += 10 {
		d := wifi(apB, "B")
		if s >= 20 {
			d.IP = "192.0.2.77"
		}
		tr.Observe(devices(d), at(s))
	}
	got := expect(t, &tr, 40, "roam", "ip_change")
	if got[0].From != "A" || got[0].To != "B" || got[0].TS != at(10).UnixMilli() {
		t.Fatalf("roam: %+v", got[0])
	}
	if got[1].From != "192.0.2.10" || got[1].To != "192.0.2.77" {
		t.Fatalf("address: %+v", got[1])
	}
}

func TestUnknownPlaceIsNoRoam(t *testing.T) {
	var tr Tracker
	d := wifi("", "")
	d.Band, d.SSID = "", ""
	tr.Observe(devices(d), at(0))
	for s := 10; s <= 60; s += 10 {
		tr.Observe(devices(wifi(apA, "A")), at(s))
	}
	for s := 70; s <= 130; s += 10 {
		tr.Observe(devices(d), at(s))
	}
	expect(t, &tr, 130)
}

func TestSilentSubRouter(t *testing.T) {
	var tr Tracker
	tr.Observe(devices(wifi(apA, "A")), at(0))
	quiet := Sample{Reporting: map[string]bool{apB: true}}
	for s := 10; s <= 600; s += 10 {
		tr.Observe(quiet, at(s))
	}
	expect(t, &tr, 600)
	for s := 610; s <= 700; s += 10 {
		tr.Observe(quiet, at(s))
	}
	expect(t, &tr, 700, "offline")
	// While A is silent the phone shows up on B.
	tr = Tracker{}
	tr.Observe(devices(wifi(apA, "A")), at(0))
	for s := 10; s <= 40; s += 10 {
		tr.Observe(Sample{Devices: []Device{wifi(apB, "B")}, Reporting: map[string]bool{apB: true}}, at(s))
	}
	expect(t, &tr, 40, "roam")
}

func TestLines(t *testing.T) {
	yes, no := true, false
	line := func(up bool, ip string, reach *bool) Sample {
		return Sample{Lines: []Line{{ID: "wan1", Label: "WAN1", Up: up, IP: ip, Reach: reach}}}
	}
	var tr Tracker
	tr.Observe(line(true, "198.51.100.1", &yes), at(0))
	for s := 10; s <= 60; s += 10 {
		tr.Observe(Sample{}, at(s)) // a line that is gone from the list is down
	}
	for s := 70; s <= 100; s += 10 {
		tr.Observe(line(true, "198.51.100.2", &yes), at(s))
	}
	got := expect(t, &tr, 100, "wan_down", "wan_up", "wan_ip")
	if got[1].Dur != 60 || !got[0].urgent {
		t.Fatalf("line events: %+v", got)
	}
	for s := 110; s <= 220; s += 10 {
		tr.Observe(line(true, "198.51.100.2", &no), at(s))
	}
	expect(t, &tr, 220, "wan_cut")
	for s := 230; s <= 330; s += 10 {
		tr.Observe(line(true, "198.51.100.2", &yes), at(s))
	}
	if got := expect(t, &tr, 330, "wan_reach"); got[0].Dur != 120 {
		t.Fatalf("cut: %+v", got[0])
	}
}

// A line whose state could not be read is not a disconnect.
func TestUnknownLineIsNotDown(t *testing.T) {
	line := func(up, unknown bool) Sample {
		return Sample{Lines: []Line{{ID: "wan2", Label: "WAN2", Up: up, Unknown: unknown}}}
	}
	var tr Tracker
	tr.Observe(line(false, true), at(0))
	tr.Observe(line(true, false), at(10))
	for s := 20; s <= 200; s += 10 {
		tr.Observe(line(false, true), at(s))
	}
	for s := 210; s <= 250; s += 10 {
		tr.Observe(line(true, false), at(s))
	}
	expect(t, &tr, 250)
	for s := 260; s <= 320; s += 10 {
		tr.Observe(line(false, false), at(s))
	}
	expect(t, &tr, 320, "wan_down")
}

func TestNodes(t *testing.T) {
	node := func(on bool) Sample { return Sample{Nodes: []Node{{MAC: apA, Name: "A", Online: on}}} }
	var tr Tracker
	tr.Observe(node(true), at(0))
	for s := 10; s <= 40; s += 10 {
		tr.Observe(node(false), at(s))
	}
	expect(t, &tr, 40, "ap_offline")
	for s := 50; s <= 80; s += 10 {
		tr.Observe(node(true), at(s))
	}
	if e := expect(t, &tr, 80, "ap_online")[0]; e.Dur != 40 {
		t.Fatalf("down for %d", e.Dur)
	}
}

func TestClockIsHeldUntilValid(t *testing.T) {
	var tr Tracker
	tr.Note(at(5), Event{Kind: "boot"})
	if got := tr.Take(at(20), false); got != nil {
		t.Fatalf("stored under a bad date: %v", got)
	}
	if e := expect(t, &tr, 65, "boot")[0]; e.TS != at(5).UnixMilli() {
		t.Fatalf("time %d", e.TS)
	}
}

func fill(s *Store, from, n int) {
	for i := from; i < from+n; i++ {
		s.Add(at(i), Event{TS: at(i).UnixMilli(), Kind: "online", MAC: fmt.Sprintf("02:00:00:00:00:%02x", i%7), Name: "Example device", IP: "192.0.2.10", AP: apA, APName: "A", SSID: "Home", Band: "5G", Signal: -40 - i%30})
	}
}

func readAll(t *testing.T, s *Store, mac string, limit int) []Event {
	t.Helper()
	var out []Event
	until := at(1 << 20).UnixMilli()
	seen := map[string]bool{}
	for range 1000 {
		p := s.Query(0, until, mac, limit)
		for _, e := range p.Events {
			if seen[e.ID] {
				t.Fatalf("%s twice", e.ID)
			}
			seen[e.ID] = true
			if len(out) > 0 && e.TS > out[len(out)-1].TS {
				t.Fatal("not newest first")
			}
			out = append(out, e)
		}
		if p.Next == 0 {
			return out
		}
		until = p.Next
	}
	t.Fatal("paging does not end")
	return nil
}

func TestPagingAcrossFlashAndMemory(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "h")
	s := Open(dir)
	for i := range 6 {
		fill(s, i*50, 50)
		if i < 5 {
			if err := s.Flush(at(i * 50)); err != nil {
				t.Fatal(err)
			}
		}
	}
	// Events that were noticed late overlap the frames, and some share a time.
	for range 5 {
		s.Add(at(300), Event{TS: at(120).UnixMilli(), Kind: "offline", MAC: phone})
	}
	for _, limit := range []int{7, 50, 500} {
		if got := readAll(t, s, "", limit); len(got) != 305 {
			t.Fatalf("limit %d: %d events", limit, len(got))
		}
	}
	want := 5
	for i := range 300 {
		if i%7 == 1 {
			want++
		}
	}
	if got := readAll(t, s, phone, 10); len(got) != want {
		t.Fatalf("one device: %d, want %d", len(got), want)
	}
	if err := s.Flush(at(301)); err != nil {
		t.Fatal(err)
	}
	if got := readAll(t, Open(dir), "", 100); len(got) != 305 {
		t.Fatalf("after restart: %d", len(got))
	}
}

func TestTornAndDamagedFrames(t *testing.T) {
	dir := t.TempDir()
	s := Open(dir)
	for i := range 3 {
		fill(s, i*10, 10)
		if err := s.Flush(at(i)); err != nil {
			t.Fatal(err)
		}
	}
	files, _ := filepath.Glob(filepath.Join(dir, "*"+fileSuffix))
	if len(files) != 1 {
		t.Fatalf("files: %v", files)
	}
	b, _ := os.ReadFile(files[0])
	if err := os.WriteFile(files[0], b[:len(b)-9], 0o600); err != nil {
		t.Fatal(err)
	}
	s = Open(dir)
	if got := readAll(t, s, "", 100); len(got) != 20 {
		t.Fatalf("torn: %d", len(got))
	}
	fill(s, 30, 10) // writing goes on behind the last whole frame
	if err := s.Flush(at(40)); err != nil {
		t.Fatal(err)
	}
	b, _ = os.ReadFile(files[0])
	b[frameHead+12] ^= 0xff // rot in the first frame costs that frame only
	if err := os.WriteFile(files[0], b, 0o600); err != nil {
		t.Fatal(err)
	}
	if got := readAll(t, Open(dir), "", 100); len(got) != 20 {
		t.Fatalf("damaged: %d", len(got))
	}
	if err := os.WriteFile(filepath.Join(dir, "x"+fileSuffix), []byte("no history"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := readAll(t, Open(dir), "", 100); len(got) != 20 {
		t.Fatalf("foreign file: %d", len(got))
	}
}

func TestSizeAndAgeLimits(t *testing.T) {
	dir := t.TempDir()
	s := Open(dir)
	day := func(d int) time.Time { return t0.AddDate(0, 0, d) }
	for d := range 200 {
		s.Add(day(d), Event{TS: day(d).UnixMilli(), Kind: "online"})
		if err := s.Flush(day(d)); err != nil {
			t.Fatal(err)
		}
	}
	if p := s.Query(0, day(300).UnixMilli(), "", 500); len(p.Events) > KeepDays+1 || len(p.Events) < KeepDays-1 {
		t.Fatalf("kept %d days", len(p.Events))
	}
	n := 0
	for d := 200; d < 260; d++ {
		for b := range 48 {
			now := day(d).Add(time.Duration(b) * time.Minute)
			for i := range 100 {
				n++
				s.Add(now, Event{TS: now.UnixMilli() + int64(i), Kind: "online", Name: fmt.Sprintf("%x", n*7919*104729), MAC: fmt.Sprintf("%012x", n*15485863)})
			}
			if err := s.Flush(now); err != nil {
				t.Fatal(err)
			}
		}
	}
	size := int64(0)
	files, _ := os.ReadDir(dir)
	for _, f := range files {
		i, _ := f.Info()
		size += i.Size()
	}
	if size > maxBytes || size < maxBytes/2 {
		t.Fatalf("%d bytes on flash", size)
	}
}

func TestDue(t *testing.T) {
	s := Open(t.TempDir())
	if s.Due(at(0)) {
		t.Fatal("nothing to write")
	}
	fill(s, 0, 1)
	if s.Due(at(60)) || !s.Due(at(1801)) {
		t.Fatal("ordinary events wait half an hour")
	}
	s.Add(at(61), Urgent(Event{TS: 1}))
	if !s.Due(at(61)) {
		t.Fatal("urgent")
	}
	_ = s.Flush(at(61))
	s.Add(at(70), Urgent(Event{TS: 2}))
	if s.Due(at(120)) || !s.Due(at(61+301)) {
		t.Fatal("a flapping line must not write each time")
	}
}

func TestConcurrentUse(t *testing.T) {
	s := Open(t.TempDir())
	var wg sync.WaitGroup
	for g := range 4 {
		wg.Go(func() {
			for i := range 60 {
				fill(s, g*1000+i, 1)
				if i%10 == 0 {
					if err := s.Flush(at(i)); err != nil {
						t.Error(err)
					}
				}
				s.Query(0, at(1<<20).UnixMilli(), "", 20)
			}
		})
	}
	wg.Wait()
	if got := readAll(t, s, "", 33); len(got) != 240 {
		t.Fatalf("%d events", len(got))
	}
}

// Half a year of a busy home in batches of half an hour.
func TestSizePerEvent(t *testing.T) {
	s := Open(t.TempDir())
	fill(s, 0, 480)
	b, fr, err := encodeFrame(s.pending[:10])
	if err != nil {
		t.Fatal(err)
	}
	_, big, _ := encodeFrame(s.pending)
	t.Logf("10 events %d bytes, 480 events %d bytes", fr.size, big.size)
	if len(b) > 1500 {
		t.Fatalf("%d bytes for 10 events", len(b))
	}
}
