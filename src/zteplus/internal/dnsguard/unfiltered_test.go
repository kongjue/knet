package dnsguard

import (
	"testing"
	"time"

	"zteplus/internal/model"
)

// A device that skips ad filtering must still reach its proxy plugin.
func TestUnfilteredDeviceKeepsPluginDNS(t *testing.T) {
	now := time.Now()
	s := New(Config{Now: func() time.Time { return now }})
	s.SetManualRules(nil, []string{"ads.example.com"})
	s.ObserveDevices([]model.Device{
		{IP: "192.168.5.11", MAC: "AA:BB:CC:DD:EE:01", Role: model.RoleAdblockOnly, AdblockBypass: true, Online: true},
		{IP: "192.168.5.12", MAC: "AA:BB:CC:DD:EE:02", Role: model.RoleAdblockOnly, Online: true},
	}, now)
	mac := s.owners["192.168.5.11"]
	addr, stop := startFakePluginDNS(t, [4]byte{198, 18, 0, 42})
	defer stop()
	if err := s.AttachPluginDNS("proxy", addr, PluginDNSScope{Mode: "devices", Devices: []string{mac}}); err != nil {
		t.Fatal(err)
	}
	msg := buildTestDNSQuery(0x1234, "ads.example.com")
	ask := func(client string) int { return ResponseRCode(s.Process(msg, client, "udp")) }

	if ask("192.168.5.11") != rcodeNXDomain {
		t.Fatal("a listed domain must be blocked by default")
	}
	s.SetUnfiltered(map[string]time.Time{mac: now.Add(time.Hour)})
	resp := s.Process(msg, "192.168.5.11", "udp")
	if ips := AnswerIPs(resp); len(ips) != 1 || ips[0] != "198.18.0.42" {
		t.Fatalf("want the plugin answer, got %v", ips)
	}
	if e := s.Entries(1)[0]; e.Policy().Filtering {
		t.Fatal("the log must show the query as unfiltered")
	}
	if ask("192.168.5.12") != rcodeNXDomain {
		t.Fatal("other devices stay filtered")
	}
	// Old scans still identify the device, and the end time needs no caller.
	now = now.Add(59 * time.Minute)
	if ask("192.168.5.11") != rcodeNoError {
		t.Fatal("bypass ended early")
	}
	now = now.Add(time.Minute)
	if ask("192.168.5.11") != rcodeNXDomain {
		t.Fatal("bypass must end on time")
	}
	s.SetUnfiltered(map[string]time.Time{mac: {}})
	if ask("192.168.5.11") != rcodeNoError {
		t.Fatal("a zero time has no end")
	}
}
