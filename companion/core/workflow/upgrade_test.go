package workflow

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"zteplus-companion/core/telnet"
)

func TestLockUpgradeSwitchesStandalone(t *testing.T) {
	env := newTestEnv(t)
	res, err := LockUpgradeSwitches(context.Background(), env.req(), env.deps, env.emit())
	if err != nil {
		t.Fatalf("LockUpgradeSwitches: %v", err)
	}
	if res.Total != 4 || res.Changed != 4 || res.AlreadyClosed != 0 {
		t.Fatalf("unexpected first result: %+v", res)
	}
	for _, sw := range UpgradeSwitches {
		key := sw[0] + "." + sw[2]
		if got := env.shell.switches[key]; got != "0" {
			t.Fatalf("%s = %q, want 0", key, got)
		}
	}

	// Second call is idempotent and reports all 4 already closed.
	res2, err := LockUpgradeSwitches(context.Background(), env.req(), env.deps, nil)
	if err != nil {
		t.Fatalf("second LockUpgradeSwitches: %v", err)
	}
	if res2.Total != 4 || res2.Changed != 0 || res2.AlreadyClosed != 4 {
		t.Fatalf("unexpected second result: %+v", res2)
	}
}

func TestZlinkAppearsAfterFirstLock(t *testing.T) {
	ctx := context.Background()
	env := newTestEnv(t)
	env.shell.hostKeyFP = "SHA256:fixture-router"
	env.shell.files[SSH32Dir+"/dropbear"] = []byte("existing")
	env.shell.switches["CloudServer.RandomUpgrade"] = "1"
	first, err := LockUpgradeSwitches(ctx, env.req(), env.deps, nil)
	if err != nil || first.Total != 5 {
		t.Fatalf("lock before upgrade: %+v, %v", first, err)
	}
	old := &installRecord{OriginalSwitches: first.OriginalSwitches}
	const key = "ZlinkUpgradeCfg.AutoUpgrade"
	env.shell.switches[key] = "1"
	for _, changed := range []int{1, 0} {
		got, err := LockUpgradeSwitches(ctx, env.req(), env.deps, nil)
		if err != nil || got.Total != 6 || got.Changed != changed || env.shell.switches[key] != "0" ||
			got.OriginalSwitches[key] != "1" || got.OriginalSwitches["CloudServer.AutoUpgrade"] != "1" {
			t.Fatalf("lock after upgrade: %+v, %v", got, err)
		}
	}
	meta, err := readSSHCompanionMeta(ctx, env.shell)
	if err != nil || meta == nil || meta.OriginalSwitches[key] != "1" {
		t.Fatalf("missing new switch in SSH metadata: %+v, %v", meta, err)
	}
	_, _, originals := resolveRestoreRecords(ctx, env.shell, env.req(), "be5100", false, old, meta)
	restored, err := restoreUpgradeSwitches(ctx, env.shell, originals)
	if err != nil || len(restored) != 6 || env.shell.switches[key] != "1" || env.shell.switches["CloudServer.AutoUpgrade"] != "1" {
		t.Fatalf("restore after upgrade: %v, %v", restored, err)
	}
	if _, ok := old.OriginalSwitches[key]; ok {
		t.Fatal("first snapshot mutated")
	}
}

func TestZlinkReadFailureIsNotAbsence(t *testing.T) {
	const read = "sendcmd 1 DB p ZlinkUpgradeCfg 2>/dev/null"
	for _, fail := range []fakeResult{
		{}, {code: 1}, {code: 124},
		{stdout: `<Tbl name="ZlinkUpgradeCfg"><Row No="0"><DM name="AutoUpgrade" val="bad"/></Row></Tbl>`},
		{stdout: `<Tbl name="ZlinkUpgradeCfg"><Row No="1"><DM name="AutoUpgrade" val="1"/></Row></Tbl>`},
	} {
		env := newTestEnv(t)
		env.shell.switches["ZlinkUpgradeCfg.AutoUpgrade"] = "1"
		env.shell.commands[read] = fail
		report, err := Inspect(context.Background(), env.req(), env.deps, nil)
		if err != nil || !report.SSH.Authenticated || len(report.Switches) != 0 || !strings.Contains(strings.Join(report.Warnings, " "), "静默升级开关读取不完整") {
			t.Fatalf("failed inspection must not report a complete set of switches: %v", err)
		}
		if _, err := LockUpgradeSwitches(context.Background(), env.req(), env.deps, nil); err == nil || env.shell.wroteCommand("sendcmd 1 DB set") {
			t.Fatalf("incomplete read must not lock, got %v", err)
		}
		original := map[string]string{"ZlinkUpgradeCfg.AutoUpgrade": "1"}
		if _, err := restoreUpgradeSwitches(context.Background(), env.shell, original); err == nil || env.shell.wroteCommand("sendcmd 1 DB set") {
			t.Fatalf("incomplete read must not restore, got %v", err)
		}
	}
}

func TestZlinkAbsentOnOlderFirmware(t *testing.T) {
	env := newTestEnv(t)
	env.shell.commands["sendcmd 1 DB p ZlinkUpgradeCfg 2>/dev/null"] = fakeResult{code: 1}
	got, err := LockUpgradeSwitches(context.Background(), env.req(), env.deps, nil)
	if err != nil || got.Total != 4 || env.shell.wroteCommand("DB set ZlinkUpgradeCfg") {
		t.Fatalf("legacy firmware: %+v, %v", got, err)
	}
}

func TestZlinkMissingInventory(t *testing.T) {
	for _, tc := range []struct {
		firmware string
		canLock  bool
	}{
		{"V1.0.0.4B8.8000", true}, {"V1.0.0.2B4.8000", true}, {"V1.0.0.3B6.8000", false}, {"", false},
	} {
		env := newTestEnv(t)
		env.shell.commands["sendcmd 1 DB all 2>/dev/null"] = fakeResult{}
		env.shell.commands["cat /proc/zte/verinfo/softVersion 2>/dev/null"] = fakeResult{stdout: tc.firmware}
		_, err := LockUpgradeSwitches(context.Background(), env.req(), env.deps, nil)
		if (err == nil) != tc.canLock || env.shell.wroteCommand("DB set") != tc.canLock {
			t.Errorf("empty inventory firmware %q: %v", tc.firmware, err)
		}
	}
}

func TestPartialInventoryDoesNotHideZlinkOn3B6(t *testing.T) {
	e := newTestEnv(t)
	e.shell.commands["cat /proc/zte/verinfo/softVersion 2>/dev/null"] = fakeResult{stdout: "V1.0.0.3B6.8000"}
	if _, err := LockUpgradeSwitches(context.Background(), e.req(), e.deps, nil); err == nil || e.shell.wroteCommand("DB set") {
		t.Fatal("3B6 cannot safely treat a missing table response as absence")
	}
}

func TestAbsentUpgradeTableInventoryEdgeCases(t *testing.T) {
	t.Run("failing_DB_all_is_not_absence", func(t *testing.T) {
		e := newTestEnv(t)
		e.shell.commands["sendcmd 1 DB all 2>/dev/null"] = fakeResult{code: 124}
		e.shell.commands["cat /proc/zte/verinfo/softVersion 2>/dev/null"] = fakeResult{stdout: "V1.0.0.4B8.8000"}
		if _, err := LockUpgradeSwitches(context.Background(), e.req(), e.deps, nil); err == nil || e.shell.wroteCommand("DB set") {
			t.Fatal("transient DB all failure must not infer optional table absence")
		}
	})
	t.Run("valid_catalog_confirms_absence_without_softVersion", func(t *testing.T) {
		e := newTestEnv(t)
		e.shell.commands["cat /proc/zte/verinfo/softVersion 2>/dev/null"] = fakeResult{code: 1}
		if !absentUpgradeTable(context.Background(), e.shell, zlinkUpgradeTable) {
			t.Fatal("valid DB all catalog containing CloudServer without ZlinkUpgradeCfg should confirm absence even without softVersion")
		}
	})
}

func TestUnknownFirmwareCannotReplaceSwitchSnapshot(t *testing.T) {
	env := newTestEnv(t)
	req := env.req()
	req.ProfileID = "sr7420"
	env.shell.hostKeyFP = "SHA256:test"
	original := map[string]string{"CloudServer.AutoUpgrade": "1"}
	if _, err := saveLocalUpgradeSwitchesOriginalForIdentity(env.workDir, req.Host, env.shell.hostKeyFP, req.ProfileID, "V1.0.0.2B4.8000", original); err != nil {
		t.Fatal(err)
	}
	env.shell.commands["cat /proc/zte/verinfo/softVersion 2>/dev/null"] = fakeResult{code: 1}
	env.shell.switches["ZlinkUpgradeCfg.AutoUpgrade"] = "1"
	_, err := LockUpgradeSwitches(context.Background(), req, env.deps, nil)
	saved := loadUpgradeSwitches(env.workDir, req.Host)
	if err == nil || env.shell.wroteCommand("DB set") || saved == nil || saved.Firmware != "V1.0.0.2B4.8000" || len(saved.OriginalSwitches) != 1 {
		t.Fatal("missing firmware must preserve prior identity and original values")
	}
	if got := readLocalUpgradeSwitchesFallbackForIdentity(env.workDir, req.Host, env.shell.hostKeyFP, req.ProfileID, ""); len(got) != 0 {
		t.Fatal("unknown firmware matched a bound snapshot")
	}
}

func TestSR7420LocalSwitchesAcrossOTA(t *testing.T) {
	const fwRead = "cat /proc/zte/verinfo/softVersion 2>/dev/null"
	const key = "ZlinkUpgradeCfg.AutoUpgrade"
	for _, tc := range []struct{ sameDevice, installRecordOnly bool }{
		{true, false}, {false, false}, {true, true}, {false, true},
	} {
		sameDevice := tc.sameDevice
		env := newTestEnv(t)
		ctx := context.Background()
		req := env.req()
		req.ProfileID = "sr7420"
		env.shell.hostKeyFP = "SHA256:fixture-a"
		env.shell.commands[fwRead] = fakeResult{stdout: "V1.0.0.2B4.8000"}
		first, err := LockUpgradeSwitches(ctx, req, env.deps, nil)
		if err != nil || first.OriginalSwitches["CloudServer.AutoUpgrade"] != "1" {
			t.Fatalf("initial lock: %+v %v", first, err)
		}
		if tc.installRecordOnly {
			dir := filepath.Join(env.workDir, "backups", "fixture")
			if err := os.MkdirAll(dir, 0o700); err != nil {
				t.Fatal(err)
			}
			record := installRecord{SchemaVersion: 1, Product: "zteplus", Host: req.Host, ProfileID: req.ProfileID, Firmware: "V1.0.0.2B4.8000", SSHHostKeyFingerprint: env.shell.hostKeyFP, OriginalSwitches: first.OriginalSwitches}
			if err := writeInstallRecordFile(dir, record); err != nil {
				t.Fatal(err)
			}
			if err := os.Remove(upgradeSwitchesOrigPath(env.workDir, req.Host)); err != nil {
				t.Fatal(err)
			}
		}
		if !sameDevice {
			env.shell.hostKeyFP = "SHA256:fixture-b"
		}
		env.shell.commands[fwRead] = fakeResult{stdout: "V1.0.0.3B6.8000"}
		env.shell.switches[key] = "1"
		if prior := readLocalUpgradeSwitchesFallbackForIdentity(env.workDir, req.Host, env.shell.hostKeyFP, "sr7420", "V1.0.0.3B6.8000"); len(prior) != 0 {
			t.Fatal("unrelated firmware must never be used for direct restore")
		}
		if _, err = LockUpgradeSwitches(ctx, req, env.deps, nil); err != nil {
			t.Fatal(err)
		}
		_, _, saved := resolveRestoreRecords(ctx, env.shell, req, "sr7420", false, nil, nil)
		if _, err = restoreUpgradeSwitches(ctx, env.shell, saved); err != nil {
			t.Fatal(err)
		}
		want := "0"
		if sameDevice {
			want = "1"
		}
		if env.shell.switches["CloudServer.AutoUpgrade"] != want || env.shell.switches[key] != "1" {
			t.Fatalf("same device = %v, restored %+v", sameDevice, env.shell.switches)
		}
	}
}

func TestCleanStockZlinkDisabled(t *testing.T) {
	xmlDoc := []byte(`<Tbl name="ZlinkUpgradeCfg"><Row No="0"><DM name="AutoUpgrade" val="0"/></Row></Tbl>`)
	if hasLockedUpgradeSwitchInXML(xmlDoc) {
		t.Fatal("factory Zlink setting alone must not trigger restore")
	}
}

func TestLockUpgradeSwitchesRequiresSSH(t *testing.T) {
	env := newTestEnv(t)
	env.sshOpen = false
	if _, err := LockUpgradeSwitches(context.Background(), env.req(), env.deps, nil); err == nil {
		t.Fatal("LockUpgradeSwitches succeeded without SSH")
	}
}

func TestSetupSSHReusesKeyAndForceKeyBacksUpOld(t *testing.T) {
	env := newTestEnv(t)
	tree := writeSSH32Fixture(t, t.TempDir())

	// First run creates a new key.
	res1, err := SetupSSH(context.Background(), env.req(), env.deps, SetupSSHOptions{
		DropbearPath: tree,
		LockUpgrade:  true,
	}, env.emit())
	if err != nil {
		t.Fatalf("first SetupSSH: %v", err)
	}
	if res1.KeyReused {
		t.Fatal("first run reported KeyReused=true")
	}

	// Second run reuses the exact same key (same fingerprint).
	res2, err := SetupSSH(context.Background(), env.req(), env.deps, SetupSSHOptions{
		DropbearPath: tree,
		LockUpgrade:  true,
	}, env.emit())
	if err != nil {
		t.Fatalf("second SetupSSH: %v", err)
	}
	if !res2.KeyReused {
		t.Fatal("second run did not reuse existing key")
	}
	if res2.Fingerprint != res1.Fingerprint {
		t.Fatalf("fingerprint changed without ForceKey: %s vs %s", res2.Fingerprint, res1.Fingerprint)
	}

	// Third run with ForceKey=true archives the previous key and generates a new one.
	res3, err := SetupSSH(context.Background(), env.req(), env.deps, SetupSSHOptions{
		DropbearPath: tree,
		LockUpgrade:  true,
		ForceKey:     true,
	}, env.emit())
	if err != nil {
		t.Fatalf("third SetupSSH (ForceKey): %v", err)
	}
	if res3.KeyReused {
		t.Fatal("ForceKey=true reported KeyReused=true")
	}
	if res3.Fingerprint == res1.Fingerprint {
		t.Fatal("ForceKey=true did not generate a new fingerprint")
	}
	entries, err := os.ReadDir(filepath.Dir(res3.KeyPath))
	if err != nil {
		t.Fatal(err)
	}
	foundBak := false
	for _, e := range entries {
		if strings.Contains(e.Name(), ".bak-") {
			foundBak = true
			break
		}
	}
	if !foundBak {
		t.Fatalf("ForceKey=true did not archive previous key in %s", filepath.Dir(res3.KeyPath))
	}
}

func TestInstallZTEPlusDeduplicatesBackupsAcrossFullFlow(t *testing.T) {
	env := newTestEnv(t)
	tree := writeSSH32Fixture(t, t.TempDir())
	daemon, _ := installFixtures(t)

	// Start with SSH down and Telnet down, simulating a brand-new stock router.
	sshReady := false
	telnetReady := false
	downloads := 0
	origNewWeb := env.deps.NewWeb
	env.deps.NewWeb = func(req Request) WebAPI {
		return &countingWebAPI{
			inner: origNewWeb(req),
			onDownload: func() {
				downloads++
			},
			onUpload: func() {
				telnetReady = true
			},
		}
	}
	env.deps.OpenTelnet = func(ctx context.Context, req Request) (Transport, error) {
		if !telnetReady {
			return nil, errors.New("telnet closed")
		}
		// Once dropbear start.sh runs via Telnet, SSH becomes ready.
		return &hookShell{
			fakeShell: env.shell,
			onRun: func(cmd string) {
				if strings.Contains(cmd, "ssh32/start.sh") {
					sshReady = true
				}
			},
		}, nil
	}
	consoleUp := false
	env.deps.OpenSSH = func(ctx context.Context, req Request) (Transport, error) {
		if !sshReady {
			return nil, errors.New("ssh closed")
		}
		return &hookShell{
			fakeShell: env.shell,
			onRun: func(cmd string) {
				if strings.Contains(cmd, AppDir+"/start.sh") {
					consoleUp = true
				}
			},
		}, nil
	}
	env.deps.Probe = func(_ context.Context, _ string, port int, _ time.Duration) bool {
		return port == ConsolePort && consoleUp
	}

	res, err := InstallZTEPlus(context.Background(), env.req(), env.deps, InstallOptions{
		ZteplusXZPath:    daemon,
		SetupSSHIfNeeded: true,
		SSHOptions: SetupSSHOptions{
			DropbearPath: tree,
			LockUpgrade:  true,
		},
	}, env.emit())
	if err != nil {
		t.Fatalf("InstallZTEPlus full 1-click flow: %v", err)
	}
	if !res.Installed {
		t.Fatal("expected Installed=true")
	}
	if res.KeyPath == "" {
		t.Fatal("expected InstallResult.KeyPath to be populated")
	}
	if downloads != 1 {
		t.Fatalf("stock config.bin downloaded %d times, want 1 (deduplicated)", downloads)
	}
	entries, err := os.ReadDir(filepath.Join(env.workDir, "backups"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatalf("backup dirs created = %d, want 1", len(entries))
	}
}

type countingWebAPI struct {
	inner      WebAPI
	onDownload func()
	onUpload   func()
}

func (c *countingWebAPI) Login(ctx context.Context, pw string) error { return c.inner.Login(ctx, pw) }
func (c *countingWebAPI) DeviceInfo(ctx context.Context) (WebDeviceInfo, error) {
	return c.inner.DeviceInfo(ctx)
}
func (c *countingWebAPI) DownloadConfig(ctx context.Context) ([]byte, error) {
	if c.onDownload != nil {
		c.onDownload()
	}
	return c.inner.DownloadConfig(ctx)
}
func (c *countingWebAPI) UploadConfig(ctx context.Context, blob []byte) error {
	if err := c.inner.UploadConfig(ctx, blob); err != nil {
		return err
	}
	if c.onUpload != nil {
		c.onUpload()
	}
	return nil
}
func (c *countingWebAPI) WaitForReboot(ctx context.Context, port int, p func(string)) error {
	return c.inner.WaitForReboot(ctx, port, p)
}
func (c *countingWebAPI) CloseIdleConnections() { c.inner.CloseIdleConnections() }

type hookShell struct {
	*fakeShell
	onRun func(string)
}

func (h *hookShell) Run(ctx context.Context, cmd string) (string, string, int, error) {
	if h.onRun != nil {
		h.onRun(cmd)
	}
	return h.fakeShell.Run(ctx, cmd)
}

func TestSetupSSHRetriesPostRebootTelnetEOFUntilReady(t *testing.T) {
	env := newTestEnv(t)
	tree := writeSSH32Fixture(t, t.TempDir())
	sshReady := false
	telnetAttempts := 0

	env.deps.OpenSSH = func(ctx context.Context, req Request) (Transport, error) {
		if !sshReady {
			return nil, errors.New("ssh closed")
		}
		return env.shell, nil
	}
	env.deps.OpenTelnet = func(ctx context.Context, req Request) (Transport, error) {
		telnetAttempts++
		if telnetAttempts < 14 {
			return nil, errors.New("telnet: 等待登录提示失败: EOF")
		}
		return &hookShell{
			fakeShell: env.shell,
			onRun: func(cmd string) {
				if strings.Contains(cmd, "ssh32/start.sh") {
					sshReady = true
				}
			},
		}, nil
	}

	res, err := SetupSSH(context.Background(), env.req(), env.deps, SetupSSHOptions{
		DropbearPath: tree,
		LockUpgrade:  true,
	}, env.emit())
	if err != nil {
		t.Fatalf("SetupSSH failed despite telnet becoming ready on attempt 14: %v", err)
	}
	if !res.Verified || telnetAttempts != 14 {
		t.Fatalf("verified=%v attempts=%d, want true / 14", res.Verified, telnetAttempts)
	}
}

func TestSetupSSHStopsImmediatelyOnTelnetAuthFailed(t *testing.T) {
	env := newTestEnv(t)
	tree := writeSSH32Fixture(t, t.TempDir())
	telnetAttempts := 0
	env.deps.OpenSSH = func(ctx context.Context, req Request) (Transport, error) {
		return nil, errors.New("ssh closed")
	}
	env.deps.OpenTelnet = func(ctx context.Context, req Request) (Transport, error) {
		telnetAttempts++
		return nil, telnet.ErrAuthFailed
	}
	_, err := SetupSSH(context.Background(), env.req(), env.deps, SetupSSHOptions{DropbearPath: tree}, nil)
	if err == nil {
		t.Fatal("expected auth failure")
	}
	if telnetAttempts != 1 {
		t.Fatalf("expected immediate stop on ErrAuthFailed, got %d attempts", telnetAttempts)
	}
}

func TestPatchDropbearAuthKeysDir(t *testing.T) {
	in := []byte("hdr\x00/opt/etc/dropbear/dropbear_ed25519_host_key\x00pad\x00/opt/etc/dropbear\x00%s must be owned")
	out := patchDropbearAuthKeysDir(in)
	if len(out) != len(in) {
		t.Fatalf("length changed: %d vs %d", len(out), len(in))
	}
	if !bytes.Contains(out, []byte("/opt/etc/dropbear/dropbear_ed25519_host_key\x00")) {
		t.Fatal("host key path was unexpectedly altered")
	}
	if !bytes.Contains(out, []byte("\x00/Plugin/ssh32/dbd\x00")) {
		t.Fatalf("authorized_keys dir was not patched: %q", out)
	}
	if bytes.Contains(out, []byte("\x00/opt/etc/dropbear\x00")) {
		t.Fatal("old NUL-terminated /opt/etc/dropbear remained")
	}
	// Idempotent on second call.
	if !bytes.Equal(patchDropbearAuthKeysDir(out), out) {
		t.Fatal("patchDropbearAuthKeysDir is not idempotent")
	}
}
