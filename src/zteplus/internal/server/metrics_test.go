package server

import (
	"net/netip"
	"testing"
	"time"
)

func TestMetricsPorts(t *testing.T) {
	var m metrics
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	dev := "Inter-|\n face |\n  eth1: 1000 1 2 0 0 0 0 0 5000 1 3 0 0 0 0 0\n  ppp0: 1 1 0 0 0 0 0 0 1 1 0 0 0 0 0 0\n"
	c := parseSockets([]byte(dev))
	if len(c) != 1 || c["eth1"] != (socketCount{1000, 5000, 5}) {
		t.Fatalf("sockets %+v", c)
	}
	m.sample(c, parseCores([]byte("cpu 9 9 9 9 9 9\ncpu0 10 0 10 80 0 0 0 0\n")), t0)
	m.sample(map[string]socketCount{"eth1": {2000, 11000, 5}}, [][2]uint64{{45, 200}}, t0.Add(5*time.Second))
	if r := m.rates["eth1"]; r.RxBps != 1600 || r.TxBps != 9600 {
		t.Fatalf("rates %+v", r)
	}
	if m.cores[0] != 25 {
		t.Fatalf("cores %v", m.cores)
	}
	m.sample(map[string]socketCount{"eth1": {2000, 11000, 5}}, nil, t0.Add(5*time.Minute))
	if h := m.past["eth1"]; len(h) != 1 || h[0].RxBps != 1000*8/300 {
		t.Fatalf("history %+v", h)
	}
}

func TestMetricsLines(t *testing.T) {
	var m metrics
	t0 := time.Date(2026, 1, 1, 0, 30, 0, 0, time.UTC)
	line := func(ip string) lineMetric {
		return lineMetric{ID: "wan1", Up: true, IPv4: ip}
	}
	m.addLine(line("10.0.0.1"), 10, t0)
	m.addLine(line("10.0.0.1"), 0, t0.Add(time.Minute))
	m.addLine(line("10.0.0.2"), 10, t0.Add(time.Hour))
	l := m.lines["wan1"]
	if l.Reconnects != 1 || len(l.Slots) != 2 || l.Slots[0].Samples != 2 || l.Slots[0].Offline != 1 || l.Slots[0].PeakMs != 10 {
		t.Fatalf("%+v", l)
	}
	m.addLine(line("10.0.0.2"), 10, t0.Add(24*time.Hour))
	if n := len(m.lines["wan1"].Slots); n != 2 {
		t.Fatalf("slots kept: %d", n)
	}
	if carrierOf(netip.MustParseAddr("2409:8000::1")) != "mobile" || carrierOf(netip.MustParseAddr("fde2::1")) != "" {
		t.Fatal("carrier")
	}
	if parseTemp([]byte("x\ntemper value: 70\n")) != 70 || parsePortLink([]byte("port = 0\nspeed = 4\n")) != 2500 {
		t.Fatal("parse")
	}
}

func TestMetricsEcho(t *testing.T) {
	b := echoRequest(0xfff9, 1)
	sum := uint32(0)
	for i := 0; i < len(b); i += 2 {
		sum += uint32(b[i])<<8 | uint32(b[i+1])
	}
	for sum > 0xffff {
		sum = sum>>16 + sum&0xffff
	}
	if sum != 0xffff || b[0] != 8 {
		t.Fatalf("checksum %x", sum)
	}
}

func TestProxyProbesReplaceDirectPings(t *testing.T) {
	direct := []lineProbe{{ID: "apple", LatencyMs: 9}, {ID: "google", LatencyMs: 40}, {ID: "github", Lost: true}}
	prox := proxyProbes(200, []byte(`{"sites":[{"id":"google","via":"A","ok":true,"ms":380},{"id":"github","via":"A","ok":false,"ms":0}]}`))
	got := withProxy(direct, prox)
	if got[0] != direct[0] || got[1].LatencyMs != 380 || got[1].Via != "A" || !got[2].Lost || got[2].Via != "A" {
		t.Fatalf("got %+v", got)
	}
	if direct[1].Via != "" {
		t.Fatal("the stored pings changed")
	}
	// Paused, stopped or an older plugin: the direct pings stay.
	for _, p := range []map[string]lineProbe{proxyProbes(200, []byte(`{"sites":[]}`)), proxyProbes(503, []byte("x")), proxyProbes(404, []byte(`{}`))} {
		if v := withProxy(direct, p); v[1] != direct[1] {
			t.Fatalf("got %+v", v)
		}
	}
}

// An unreadable line state must not paint the health bar red.
func TestMetricsUnknownLineAddsNoOfflineSample(t *testing.T) {
	var m metrics
	t0 := time.Date(2026, 12, 29, 18, 15, 0, 0, time.UTC)
	m.addLine(lineMetric{ID: "wan2", State: lineUnknown}, 0, t0)
	if l := m.lines["wan2"]; l == nil || len(l.Slots) != 0 {
		t.Fatalf("unknown round recorded a sample: %+v", l)
	}
	m.addLine(lineMetric{ID: "wan2", Up: true, State: "up", IPv4: "10.0.0.2"}, 12, t0.Add(time.Minute))
	l := m.lines["wan2"]
	if l.Reconnects != 0 || len(l.Slots) != 1 || l.Slots[0].Samples != 1 || l.Slots[0].Offline != 0 {
		t.Fatalf("leaving unknown counted as reconnect or offline: %+v", l)
	}
	// A confirmed disconnect still counts as offline, and coming back is a reconnect.
	m.addLine(lineMetric{ID: "wan2", State: "down"}, 0, t0.Add(2*time.Minute))
	m.addLine(lineMetric{ID: "wan2", Up: true, State: "up", IPv4: "10.0.0.2"}, 12, t0.Add(3*time.Minute))
	l = m.lines["wan2"]
	if l.Reconnects != 1 || l.Slots[0].Samples != 3 || l.Slots[0].Offline != 1 {
		t.Fatalf("confirmed down not counted: %+v", l)
	}
}

func TestPortHistoryOpenBucket(t *testing.T) {
	var m metrics
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	sample := func(seconds int, rx uint64) {
		m.sample(map[string]socketCount{"eth1": {rx, rx * 2, 0}}, nil, start.Add(time.Duration(seconds)*time.Second))
	}
	sample(0, 0)
	if len(m.portHistory("eth1", true)) != 0 {
		t.Fatal("invented first sample")
	}
	sample(5, 1000)
	for range 2 {
		h := m.portHistory("eth1", true)
		if len(h) != 1 || h[0].RxBps != 1600 || h[0].TxBps != 3200 || len(m.portHistory("eth1", false)) != 0 {
			t.Fatalf("open: %+v", h)
		}
	}
	sample(300, 1000)
	if len(m.portHistory("eth1", true)) != 1 {
		t.Fatal("duplicated closed bucket")
	}
	sample(305, 2000)
	h := m.portHistory("eth1", true)
	if len(h) != 2 || h[1].RxBps != 1600 || len(m.past["eth1"]) != 1 {
		t.Fatalf("rollover: %+v", h)
	}
}
