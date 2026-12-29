package server

import (
	"errors"
	"testing"
	"time"

	"zteplus/internal/model"
	"zteplus/internal/stocktune"
)

func TestDHCPView(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	v := buildDHCP(func(table string) ([]stocktune.CSPRow, error) {
		switch table {
		case "DHCP4sPool":
			return []stocktune.CSPRow{{Fields: map[string]string{"Enable": "1", "MinAddress": "192.0.2.2", "MaxAddress": "192.0.2.254", "LeaseTime": "86400"}}}, nil
		case "DHCPSHostInfo":
			return []stocktune.CSPRow{
				{Fields: map[string]string{"MacAddr": "02:AA:00:00:00:01", "IpAddr": "192.0.2.3", "HostName": "a", "ExpiredTime": "4600"}},
				{Fields: map[string]string{"MacAddr": "02:00:00:00:00:02", "IpAddr": "192.0.2.4", "ExpiredTime": "4294967295"}},
			}, nil
		}
		return nil, errors.New("no")
	}, 1000, now)
	if len(v.Pools) != 1 || v.Pools[0].LeaseSec != 86400 || len(v.Leases) != 2 || v.Leases[0].MAC != "02:aa:00:00:00:01" ||
		v.Leases[0].Expires != now.Add(time.Hour).UnixMilli() || v.Leases[1].Expires != 0 || v.Errors["DHCP4sStaticAddr"] == "" {
		t.Fatalf("%+v", v)
	}
}

func TestReservedNames(t *testing.T) {
	n := reservedNames{byMAC: map[string]string{"02:aa:00:00:00:01": "NAS"}}
	devs := []model.Device{{MAC: "02:AA:00:00:00:01", IP: "192.0.2.3"}, {MAC: "02:AA:00:00:00:01", Hostname: "own"}, {MAC: "02:AA:00:00:00:02"}}
	n.apply(devs)
	if devs[0].Hostname != "NAS" || devs[1].Hostname != "own" || devs[2].Hostname != "" {
		t.Fatalf("%+v", devs)
	}
}
