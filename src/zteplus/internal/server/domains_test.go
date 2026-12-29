package server

import (
	"net/netip"
	"os"
	"path/filepath"
	"testing"
	"time"

	"zteplus/internal/dnsguard"
	"zteplus/internal/netcap"
)

func TestDomainsCountTidyView(t *testing.T) {
	d := &domains{}
	now := time.Unix(1_800_000_000, 0).Truncate(time.Hour).Add(5 * time.Minute)
	const mac = "02:00:00:00:00:01"
	at := func(ago time.Duration) int64 { return now.Add(-ago).Unix() }
	d.count(mac, "old.example", false, at(8*24*time.Hour))
	for i := range 6 {
		d.count(mac, "a.example", false, at(30*time.Hour)+int64(i)*600)
	}
	d.count(mac, "a.example", false, at(20*time.Minute))
	d.count(mac, "ads.example", true, at(2*time.Minute))
	d.count(mac, "ads.example", true, at(time.Minute))
	d.tidy(now)
	if n := len(d.devs[mac]); n < 3 || n > 4 { // one or two joined hours and two fine slices
		t.Fatalf("slots: %d %+v", n, d.devs[mac])
	}
	if len(d.names) != 2 {
		t.Fatalf("names: %v", d.names)
	}
	day := d.view(mac, 24*time.Hour, now)
	if day.Count != 2 || day.Queries != 3 || day.Blocked != 2 || day.Domains[0].Host != "ads.example" || day.Slots[0].At < day.Slots[1].At {
		t.Fatalf("day: %+v", day)
	}
	week := d.view(mac, domKeep, now)
	if week.Queries != 9 || week.Domains[0].Host != "a.example" || week.Domains[0].N != 7 {
		t.Fatalf("week: %+v", week)
	}
	if v := d.view("other", time.Hour, now); v.Slots == nil || v.Domains == nil || v.Count != 0 {
		t.Fatalf("empty: %+v", v)
	}
}

func TestDomainsFeed(t *testing.T) {
	d := &domains{}
	now := time.Unix(1_800_000_000, 0)
	e := []dnsguard.LogEntry{{Time: now.Add(-time.Second), Domain: "a.example", Answers: []string{"203.0.113.9"}}}
	d.feed(e, now)
	d.feed(e, now.Add(10*time.Second))
	if len(d.pending) != 1 || d.hosts[netip.MustParseAddr("203.0.113.9")] != "a.example" {
		t.Fatalf("%+v %v", d.pending, d.hosts)
	}
	d.feed(nil, now.Add(2*time.Minute))
	if len(d.pending) != 0 || len(d.devs) != 0 { // the device was never confirmed
		t.Fatalf("%+v %+v", d.pending, d.devs)
	}
	for i := range domAddresses + 10 {
		d.learn(netip.AddrFrom4([4]byte{198, 18, byte(i >> 8), byte(i)}), "x")
	}
	if len(d.hosts) != domAddresses || len(d.order) != domAddresses {
		t.Fatal(len(d.hosts), len(d.order))
	}
}

func TestLiveConnections(t *testing.T) {
	var entries []netcap.ConntrackEntry
	for _, l := range []string{
		"ipv4 2 tcp 6 7499 ESTABLISHED src=192.0.2.10 dst=203.0.113.9 sport=4000 dport=443 src=203.0.113.9 dst=198.51.100.7 sport=443 dport=4000 [ASSURED] mark=0 use=2",
		"ipv4 2 tcp 6 7499 ESTABLISHED src=192.0.2.10 dst=203.0.113.9 sport=4001 dport=443 src=203.0.113.9 dst=198.51.100.7 sport=443 dport=4001 [ASSURED] mark=0 use=2",
		"ipv4 2 tcp 6 10 TIME_WAIT src=192.0.2.10 dst=203.0.113.8 sport=4002 dport=443 src=203.0.113.8 dst=198.51.100.7 sport=443 dport=4002 mark=0 use=2",
		"ipv4 2 udp 17 10 src=192.0.2.10 dst=192.168.0.1 sport=4003 dport=53 src=192.168.0.1 dst=192.0.2.10 sport=53 dport=4003 mark=0 use=2",
	} {
		e, ok := netcap.ParseConntrackLine(l)
		if !ok {
			t.Fatal(l)
		}
		entries = append(entries, e)
	}
	out, total := liveConnections(entries, func(a netip.Addr) string {
		if a.String() == "198.51.100.7" {
			return "wan1"
		}
		return ""
	}, func(netip.Addr) string { return "www.example" })
	if total != 2 || len(out) != 1 || out[0].Count != 2 || out[0].Line != "wan1" || out[0].Host != "www.example" {
		t.Fatalf("%d %+v", total, out)
	}
}

func TestReadingsSurviveRestart(t *testing.T) {
	t.Setenv("TMPDIR", t.TempDir())
	now := time.Now()
	a := New(nil, Config{DevMock: true})
	if err := os.MkdirAll(a.consoleDir(), 0o700); err != nil {
		t.Fatal(err)
	}
	a.metrics.addLine(lineMetric{ID: "wan1", Up: true, IPv4: "198.51.100.7"}, 10, now)
	a.metrics.addTemp(func() float64 { return 70 }, now)
	a.metrics.addTemp(func() float64 { t.Error("read twice"); return 70 }, now)
	a.devs.fine = map[string]*devRing{"m": newDevRing(devFineStep, devFineKeep)}
	a.devs.day = map[string]*devRing{"m": newDevRing(devCoarseStep, devCoarseKeep)}
	a.devs.fine["m"].add(now, 5, 6)
	a.domains.since = now
	a.domains.count("m", "a.example", false, now.Unix())
	a.domains.learn(netip.MustParseAddr("203.0.113.9"), "a.example")
	a.ap.past = []apMoment{{At: 1, Radios: []apRadioMoment{{MAC: "x", Band: "5G", Clients: 2, Signal: -50}}}}
	for _, all := range []bool{true, false} {
		if err := a.saveReadings(now, all); err != nil {
			t.Fatal(err)
		}
		if all { // in this test both copies share a folder
			b := New(nil, Config{DevMock: true})
			b.loadReadings()
			down, _ := b.devs.fine["m"].view(now, 1)
			if down[0] != 5 || b.domains.view("m", time.Hour, now).Queries != 1 || len(b.ap.past) != 1 || len(b.domains.hosts) != 1 {
				t.Fatalf("full copy: %v %v", down, b.domains.names)
			}
			b.domains.count("m", "a.example", false, now.Unix())
			if len(b.domains.names) != 1 {
				t.Fatal("name stored twice")
			}
		}
		b := New(nil, Config{DevMock: true})
		b.loadReadings()
		if l := b.metrics.lines["wan1"]; l == nil || l.Slots[0].Samples != 1 || l.Probes == nil || len(b.metrics.temps) != 1 {
			t.Fatalf("all=%v %+v", all, l)
		}
		b.metrics.addLine(lineMetric{ID: "wan1", Up: true, IPv4: "198.51.100.7"}, 10, now)
		if l := b.metrics.lines["wan1"]; l.Reconnects != 0 || l.Slots[0].Samples != 2 {
			t.Fatalf("%+v", l)
		}
	}
	if err := os.WriteFile(filepath.Join(a.consoleDir(), keepFile), []byte("broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	New(nil, Config{DevMock: true}).loadReadings()
}

func TestAPMoments(t *testing.T) {
	var a apReports
	now := time.Unix(1_800_000_000, 0)
	a.add("02:00:00:00:0a:00", "192.0.2.3", "@iw\nphy#0\n\tInterface wlan4\n\t\tssid Home\n\t\tchannel 44 (5220 MHz), width: 160 MHz\n@wlan4\nStation 02:00:00:00:00:01 (on wlan4)\n\tsignal:  \t-51 dBm\nStation 02:00:00:00:00:02 (on wlan4)\n\tsignal:  \t-61 dBm\n", now)
	a.remember(now)
	a.remember(now.Add(time.Second))
	if len(a.past) != 1 || len(a.past[0].Radios) != 1 || a.past[0].Radios[0].Clients != 2 || a.past[0].Radios[0].Signal != -56 {
		t.Fatalf("%+v", a.past)
	}
}
