package server

import (
	"strings"
	"testing"
	"time"

	"zteplus/internal/model"
)

const apSample = `@iw
phy#1
	Interface wlan4
		ssid x
		type AP
		channel 44 (5220 MHz), width: 160 MHz, center1: 5250 MHz
@wlan4
Station aa:bb:cc:00:11:22 (on wlan4)
	rx bytes:	1000
	tx bytes:	%TX%
	signal:  	-51 dBm
	tx bitrate:	1200.9 MBit/s 80MHz HE-MCS 11 HE-NSS 2
@wlan0
`

func TestAPReport(t *testing.T) {
	var a apReports
	t0 := time.Now()
	body := func(tx string) string { return strings.Replace(apSample, "%TX%", tx, 1) }
	a.add("14:20:04:00:00:01", "192.168.5.3", body("5000"), t0)
	if r := a.byNode["14:20:04:00:00:01"].radios; len(r) != 1 || r[0].ClientCount != 1 {
		t.Fatalf("radios: %+v", r)
	}
	devs := func() []model.Device {
		return []model.Device{{MAC: "aa:bb:cc:00:11:22", ConnectionType: "wired"}, {MAC: "aa:bb:cc:00:11:33", ConnectionType: "wired"}}
	}
	d := devs()
	a.apply(d, t0)
	if g := d[0]; g.Signal != -51 || g.WiFiBand != "5G" || g.ConnectionType != "wifi" || g.MeshParentMAC != "14:20:04:00:00:01" || g.RateSource != "" || !g.Online {
		t.Fatalf("first report: %+v", g)
	}
	if d[1].ConnectionType != "wired" {
		t.Fatal("unrelated device changed")
	}
	a.add("14:20:04:00:00:01", "192.168.5.3", body("6250"), t0.Add(5*time.Second))
	d = devs()
	a.apply(d, t0.Add(6*time.Second))
	if d[0].RxBps != 2000 || d[0].TxBps != 0 || d[0].RateSource != "wifi" {
		t.Fatalf("rates: %+v", d[0])
	}
	d = devs()
	a.apply(d, t0.Add(time.Minute))
	if d[0].Signal != 0 || d[0].ConnectionType != "wired" {
		t.Fatal("stale report used")
	}
}
