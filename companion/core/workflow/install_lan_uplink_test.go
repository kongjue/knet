package workflow

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestInstallLANUplinkDNSDefaults(t *testing.T) {
	const (
		header = "Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT\n"
		viaLAN = "br0 00000000 010200C0 0003 0 0 0 00000000 0 0 0\n"
		viaWAN = "ppp0 00000000 00000000 0001 0 0 0 00000000 0 0 0\n"
		saved  = `{"adblock":{"enabled":true},"dns":{"strategy":"fastest"}}`
	)
	for _, tc := range []struct {
		name, routes, mode       string
		wantWarning, wantAdblock bool
	}{
		{"new AP", viaLAN, "", true, false},
		{"reset AP", viaLAN, "reset", true, false},
		{"repair AP", viaLAN, "auto", true, true},
		{"router", viaWAN, "", false, true},
		{"mixed", viaLAN + viaWAN, "", false, true},
		{"truncated WAN", viaLAN + "ppp0 00000000 00000000 0001\n", "", false, true},
		{"bad WAN mask", viaLAN + strings.Replace(viaWAN, "00000000 0 0 0", "invalid 0 0 0", 1), "", false, true},
		{"no default", "", "", false, true},
		{"no gateway", strings.Replace(viaLAN, "010200C0", "00000000", 1), "", false, true},
		{"down", strings.Replace(viaLAN, "0003", "0002", 1), "", false, true},
		{"no gateway flag", strings.Replace(viaLAN, "0003", "0001", 1), "", false, true},
		{"reject", strings.Replace(viaLAN, "0003", "0203", 1), "", false, true},
		{"non-default mask", strings.Replace(viaLAN, "00000000 0 0 0", "00000080 0 0 0", 1), "", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			env := newTestEnv(t)
			daemon, _ := installFixtures(t)
			env.web.configBlob = syntheticBE7200Backup(t, "SR7420")
			env.web.deviceInfo = WebDeviceInfo{Model: "ZXSLC SR7420", Firmware: "V1.0.0.2B4.8000"}
			env.shell.commands["cat /proc/zte/verinfo/softVersion 2>/dev/null"] = fakeResult{stdout: env.web.deviceInfo.Firmware}
			env.shell.commands["cat /proc/capability/boardtype 2>/dev/null"] = fakeResult{stdout: "type : SR7420"}
			env.shell.commands["cat /proc/net/route 2>/dev/null"] = fakeResult{stdout: header + tc.routes}
			if tc.mode != "" {
				env.shell.files[ConfigPath] = []byte(saved)
			}
			env.shell.onRun = func(cmd string) {
				if strings.Contains(cmd, AppDir+"/start.sh") {
					env.setOpenPorts(map[int]bool{ConsolePort: true})
				}
			}
			res, err := InstallZTEPlus(context.Background(), env.req(), env.deps,
				InstallOptions{ZteplusXZPath: daemon, ConfigMode: tc.mode}, env.emit())
			if err != nil {
				t.Fatal(err)
			}
			if env.hasEvent("AP/桥接") != tc.wantWarning || strings.Contains(strings.Join(res.Warnings, " "), "AP/桥接") != tc.wantWarning {
				t.Errorf("unexpected AP warning, events=%v warnings=%v", env.eventTitles(), res.Warnings)
			}
			raw := env.shell.files[ConfigPath]
			if tc.mode == "auto" && (string(raw) != saved || !res.ConfigPreserved) {
				t.Error("repair overwrote existing configuration")
			}
			var cfg struct {
				Adblock struct{ Enabled *bool }
			}
			if err := json.Unmarshal(raw, &cfg); err != nil || cfg.Adblock.Enabled == nil || *cfg.Adblock.Enabled != tc.wantAdblock {
				t.Errorf("want adblock.enabled=%t, parse error=%v", tc.wantAdblock, err)
			}
		})
	}
}
