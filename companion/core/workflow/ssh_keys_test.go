package workflow

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"zteplus-companion/core/sshclient"
)

func TestSSH32FastPathRequiresDeferredLANStart(t *testing.T) {
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("requires a POSIX shell")
	}
	dir := t.TempDir()
	for _, name := range []string{"dropbear", "wrapper.sh"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("fixture"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	probe := strings.NewReplacer(SSH32Dir, ".", SSH32AppDir+"/start.sh", "./wrapper.sh").Replace(fastPathProbeCmd)
	for _, tc := range []struct{ script, want string }{
		{"sync_dev_nodes() ( true )\nLANIP=192.168.5.1\n", "missing"},
		{"sync_dev_nodes() ( true )\nWAITFILE=/var/run/ssh32-wait\n", "missing"},
		{ssh32StartScript, "ready"},
	} {
		if err := os.WriteFile(filepath.Join(dir, "start.sh"), []byte(tc.script), 0o755); err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command(sh, "-c", probe)
		cmd.Dir = dir
		if got, err := cmd.CombinedOutput(); err != nil || strings.TrimSpace(string(got)) != tc.want {
			t.Errorf("probe = %q, %v, want %s", got, err, tc.want)
		}
	}
}

func TestSSH32RebindScriptPortable(t *testing.T) {
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("requires a POSIX shell")
	}
	dir := t.TempDir()
	for _, sub := range []string{"dbd", "dev/pts", "bin"} {
		if err := os.MkdirAll(filepath.Join(dir, sub), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"awk", "cat", "chmod", "cp", "date", "grep", "mkdir", "rm", "rmdir", "sed"} {
		p, err := exec.LookPath(name)
		if err != nil {
			t.Skipf("missing %s", name)
		}
		if err := os.Symlink(p, filepath.Join(dir, "bin", name)); err != nil {
			t.Fatal(err)
		}
	}
	rep := strings.NewReplacer(
		"/Plugin/ssh32", dir,
		"/var/log", dir,
		"/var/run", dir,
		"/lib/ld-linux.so.3", dir+"/loader",
		"/lxc/lxclower/bin/busybox", dir+"/bin/busybox",
		"/proc/mounts", dir+"/mounts",
		"/dev/null", "/dev/null",
		"/dev", dir+"/dev",
	)
	writeFile := func(rel, body string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, rel), []byte(body), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	writeFile("start.sh", rep.Replace(ssh32StartScript))
	writeFile("stop.sh", rep.Replace(ssh32StopScript))
	writeFile("mounts", "")
	writeFile("host_ed25519", "fixture")
	writeFile("dbd/authorized_keys", "fixture")
	writeFile("dropbear", "#!/bin/sh\nexit 0\n")
	writeFile("addresses", " inet addr:192.168.5.1\n")
	writeFile("bin/ifconfig", "#!/bin/sh\n[ \"$1\" = br0 ] && cat addresses\n")
	writeFile("bin/busybox", "#!/bin/sh\ncase \"$1\" in\n    setsid)\n        shift\n        case \"$*\" in\n            *--watch-lan*|*--wait-lan*)\n                _m=\"watcher.$$.alive\"\n                : > \"$_m\"\n                \"$@\"\n                _rc=$?\n                rm -f \"$_m\"\n                exit $_rc\n                ;;\n        esac\n        exec \"$@\"\n        ;;\n    pgrep) exit 1 ;;\n    *) exit 2 ;;\nesac\n")
	writeFile("bin/sleep", "#!/bin/sh\nif [ \"$1\" = 5 ] && [ ! -e switched ]; then echo yes > switched; printf ' inet addr:192.0.2.33\\n' > addresses; fi\nexit 0\n")
	writeFile("loader", "#!/bin/sh\necho \"launch $*\" >> launches\n")
	t.Cleanup(func() {
		_ = os.Remove(filepath.Join(dir, "ssh32-wait"))
		_ = os.Remove(filepath.Join(dir, "ssh32-watch"))
		_ = os.RemoveAll(filepath.Join(dir, "ssh32.lock"))
		quiet := 0
		for deadline := time.Now().Add(2 * time.Second); time.Now().Before(deadline); {
			matches, _ := filepath.Glob(filepath.Join(dir, "watcher.*.alive"))
			if len(matches) == 0 {
				quiet++
				if quiet >= 2 {
					break
				}
			} else {
				quiet = 0
			}
			time.Sleep(25 * time.Millisecond)
		}
	})

	cmd := exec.Command(sh, "start.sh")
	cmd.Dir = dir
	cmd.Env = []string{"PATH=" + filepath.Join(dir, "bin")}
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("start.sh failed: %v %s", err, out)
	}
	var launches string
	for deadline := time.Now().Add(4 * time.Second); time.Now().Before(deadline); {
		if b, err := os.ReadFile(filepath.Join(dir, "launches")); err == nil && strings.Contains(string(b), "192.0.2.33:22") {
			launches = string(b)
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if !strings.Contains(launches, "-p 192.168.5.1:22 -p 127.0.0.1:22") || !strings.Contains(launches, "-p 192.0.2.33:22 -p 127.0.0.1:22") {
		logOut, _ := os.ReadFile(filepath.Join(dir, "ssh-boot.log"))
		t.Fatalf("expected initial 192.168.5.1 bind + 192.0.2.33 rebind, launches=%q log=%s", launches, logOut)
	}
	// Verify all three SSH start scripts pass sh -n syntax check.
	for name, src := range map[string]string{
		"ssh32StartScript":      ssh32StartScript,
		"ssh32StopScript":       ssh32StopScript,
		"ssh32StartScriptARM64": ssh32StartScriptARM64,
		"ssh32StopScriptARM64":  ssh32StopScriptARM64,
		"liteSSHStartScript":    liteSSHStartScript,
		"liteSSHStopScript":     liteSSHStopScript,
	} {
		chk := exec.Command(sh, "-n")
		chk.Stdin = strings.NewReader(src)
		if out, err := chk.CombinedOutput(); err != nil {
			t.Fatalf("%s sh -n failed: %v %s", name, err, out)
		}
	}

	// Verify QDUU/ARM64 fast-path probe rejects legacy start.sh lacking ssh32-watch.
	qduuProbe := fmt.Sprintf("test -x ./dropbear && test -x ./start.sh && grep 'sync_dev_nodes' ./start.sh >/dev/null 2>&1 && grep 'ssh32-watch' ./start.sh >/dev/null 2>&1 && echo ready || echo missing")
	for _, tc := range []struct{ script, want string }{
		{"sync_dev_nodes() ( true )\nLANIP=192.168.5.1\n", "missing"},
		{ssh32StartScriptARM64, "ready"},
	} {
		writeFile("start.sh", tc.script)
		pCmd := exec.Command(sh, "-c", qduuProbe)
		pCmd.Dir = dir
		got, err := pCmd.CombinedOutput()
		if err != nil || strings.TrimSpace(string(got)) != tc.want {
			t.Fatalf("qduu probe = %q (%v), want %s", got, err, tc.want)
		}
	}
}

func seedPreExistingHealthySSH32(t *testing.T, sh *fakeShell, existingKeyLine string) {
	t.Helper()
	sh.files[SSH32Dir+"/dropbear"] = []byte("\x7fELF existing-router-dropbear")
	sh.files[SSH32Dir+"/start.sh"] = []byte(ssh32StartScript)
	sh.files[SSH32AppDir+"/start.sh"] = startWrapper("ssh32")
	if existingKeyLine != "" {
		sh.files[SSH32Dir+"/dbd/authorized_keys"] = []byte(strings.TrimSpace(existingKeyLine) + "\n")
	}
	sh.pluginRows = []PluginInfoRow{
		{Row: 0, ID: "uu", StartCMD: "/bin/sh /apps/apps/uu/start.sh", Fields: map[string]string{"ID": "uu", "StartCMD": "/bin/sh /apps/apps/uu/start.sh"}},
		{Row: 1, ID: "ssh32", StartCMD: ExpectedStartCMD("ssh32"), Fields: map[string]string{"ID": "ssh32", "StartCMD": ExpectedStartCMD("ssh32")}},
	}
	sh.commands[fastPathProbeCmd] = fakeResult{stdout: "ready\n", code: 0}
}

func TestSetupSSHFastPathMultiDeviceHappyPath(t *testing.T) {
	env := newTestEnv(t)
	firstDeviceKP, err := sshclient.GenerateEd25519Keypair("device-1")
	if err != nil {
		t.Fatal(err)
	}
	firstLine, err := sshclient.AuthorizedKeysLine(firstDeviceKP.PublicKeyLine)
	if err != nil {
		t.Fatal(err)
	}
	seedPreExistingHealthySSH32(t, env.shell, firstLine)

	// Simulate second device: SSH fails before its key is appended, so it
	// bootstraps over Telnet, appends its key via fast-path, and then SSH
	// immediately succeeds without restarting or re-uploading dropbear.
	env.telnetOK = true
	env.shell.telnetCfg["TS_Enable"] = "1"
	env.shell.telnetCfg["Lan_Enable"] = "1"
	authPath := SSH32Dir + "/dbd/authorized_keys"
	env.deps.OpenSSH = func(_ context.Context, req Request) (Transport, error) {
		if req.SSHKeyPath == "" {
			return nil, errors.New("no key yet")
		}
		// Succeed once authorized_keys has >= 2 keys.
		if len(nonEmptyLines(string(env.shell.files[authPath]))) >= 2 {
			return env.shell, nil
		}
		return nil, errors.New("key not authorized yet")
	}

	req := env.req()
	req.TelnetPassword = "telpw"
	res, err := SetupSSH(context.Background(), req, env.deps, SetupSSHOptions{
		LockUpgrade: true,
	}, env.emit())
	if err != nil {
		t.Fatalf("SetupSSH fast-path: %v", err)
	}
	if !res.Verified || !res.FastPathUsed {
		t.Fatalf("expected Verified=true FastPathUsed=true, got %+v", res)
	}
	if res.DropbearSource != "existing:router" {
		t.Fatalf("DropbearSource = %q, want existing:router", res.DropbearSource)
	}
	if !res.TelnetClosed {
		t.Fatal("Telnet was not closed after fast-path SSH verification")
	}
	if len(res.UpgradeSwitches) != 4 {
		t.Fatalf("UpgradeSwitches = %v, want 4", res.UpgradeSwitches)
	}
	if !env.hasEvent("已快速追加本机 SSH 公钥（跳过重复上传 Dropbear）") {
		t.Fatalf("missing fast-path progress event: %v", env.eventTitles())
	}
	// Must NOT have uploaded dropbear binary or start.sh/stop.sh wrappers.
	for _, up := range env.shell.uploads {
		if up == SSH32Dir+"/dropbear" || up == SSH32Dir+"/start.sh" || up == SSH32AppDir+"/start.sh" {
			t.Fatalf("fast-path unexpectedly uploaded %s (uploads=%v)", up, env.shell.uploads)
		}
	}
	// Dropbear was already running, so start.sh should not have been executed.
	if env.shell.wroteCommand("/bin/sh " + SSH32Dir + "/start.sh") {
		t.Fatalf("fast-path executed start.sh unnecessarily when SSH probe already succeeded")
	}
	// Both device-1 and device-2 keys must be present.
	lines := nonEmptyLines(string(env.shell.files[authPath]))
	newLine, _ := sshclient.AuthorizedKeysLine(res.PublicKey)
	if len(lines) != 2 || lines[0] != firstLine || lines[1] != newLine {
		t.Fatalf("authorized_keys = %q, want [%q, %q]", lines, firstLine, newLine)
	}
	if !env.shell.wroteCommand("chmod 0700 " + SSH32Dir + " " + SSH32Dir + "/dbd && chmod 0600 " + SSH32Dir + "/dbd/authorized_keys") {
		t.Fatalf("fast-path did not fix permissions: %v", env.shell.seen)
	}
}

func TestSetupSSHFastPathStartsStoppedDropbear(t *testing.T) {
	env := newTestEnv(t)
	firstDeviceKP, err := sshclient.GenerateEd25519Keypair("device-1")
	if err != nil {
		t.Fatal(err)
	}
	firstLine, _ := sshclient.AuthorizedKeysLine(firstDeviceKP.PublicKeyLine)
	seedPreExistingHealthySSH32(t, env.shell, firstLine)

	env.telnetOK = true
	dropbearStarted := false
	env.deps.OpenTelnet = func(context.Context, Request) (Transport, error) {
		return &hookShell{
			fakeShell: env.shell,
			onRun: func(cmd string) {
				if strings.Contains(cmd, "/bin/sh "+SSH32Dir+"/start.sh") {
					dropbearStarted = true
				}
			},
		}, nil
	}
	env.deps.OpenSSH = func(_ context.Context, req Request) (Transport, error) {
		if !dropbearStarted {
			return nil, errors.New("connection refused")
		}
		return env.shell, nil
	}

	req := env.req()
	req.TelnetPassword = "telpw"
	res, err := SetupSSH(context.Background(), req, env.deps, SetupSSHOptions{LockUpgrade: true}, env.emit())
	if err != nil {
		t.Fatalf("SetupSSH fast-path start stopped dropbear: %v", err)
	}
	if !res.FastPathUsed || res.DropbearSource != "existing:router" {
		t.Fatalf("expected fast-path after starting stopped dropbear: %+v", res)
	}
	if !dropbearStarted {
		t.Fatal("start.sh was never called")
	}
	if env.shell.uploadedIndex(SSH32Dir+"/dropbear") >= 0 {
		t.Fatal("fast-path re-uploaded dropbear unnecessarily")
	}
}

func TestSetupSSHFastPathFallsBackToFullDeployWhenBroken(t *testing.T) {
	origWD, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWD) })

	env := newTestEnv(t)
	firstDeviceKP, err := sshclient.GenerateEd25519Keypair("device-1")
	if err != nil {
		t.Fatal(err)
	}
	firstLine, _ := sshclient.AuthorizedKeysLine(firstDeviceKP.PublicKeyLine)
	seedPreExistingHealthySSH32(t, env.shell, firstLine)
	// Existing router dropbear is corrupted; only works AFTER full deploy uploads fresh ELF.
	env.shell.files[SSH32Dir+"/dropbear"] = []byte("corrupted-binary")

	env.telnetOK = true
	env.deps.OpenSSH = func(_ context.Context, req Request) (Transport, error) {
		if isELF(env.shell.files[SSH32Dir+"/dropbear"]) && req.SSHKeyPath != "" {
			return env.shell, nil
		}
		return nil, errors.New("corrupted dropbear cannot accept connections")
	}

	req := env.req()
	req.TelnetPassword = "telpw"
	res, err := SetupSSH(context.Background(), req, env.deps, SetupSSHOptions{LockUpgrade: true}, env.emit())
	if err != nil {
		t.Fatalf("SetupSSH fallback from broken fast-path: %v", err)
	}
	if !res.Verified {
		t.Fatal("expected Verified=true after full fallback")
	}
	if res.FastPathUsed {
		t.Fatal("FastPathUsed must be false when full fallback ran")
	}
	if res.DropbearSource != "embedded:dropbear-2026.94" {
		t.Fatalf("DropbearSource = %q, want embedded:dropbear-2026.94", res.DropbearSource)
	}
	if !env.hasEvent("回退到完整重新部署") {
		t.Fatalf("missing fast-path fallback warning event: %v", env.eventTitles())
	}
	if env.shell.uploadedIndex(SSH32Dir+"/dropbear") < 0 {
		t.Fatal("full fallback did not upload dropbear")
	}
	// Existing key must still be preserved after fallback merge.
	authLines := nonEmptyLines(string(env.shell.files[SSH32Dir+"/dbd/authorized_keys"]))
	if len(authLines) != 2 || authLines[0] != firstLine {
		t.Fatalf("authorized_keys after fallback = %q, want device-1 preserved", authLines)
	}
}

func TestSetupSSHFastPathSkippedOnForceReinstallOrReplaceAllKeys(t *testing.T) {
	origWD, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWD) })

	for _, tc := range []struct {
		name string
		opts SetupSSHOptions
	}{
		{"force_reinstall", SetupSSHOptions{ForceReinstall: true}},
		{"replace_all_keys", SetupSSHOptions{ReplaceAllKeys: true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			env := newTestEnv(t)
			firstKP, _ := sshclient.GenerateEd25519Keypair("device-1")
			firstLine, _ := sshclient.AuthorizedKeysLine(firstKP.PublicKeyLine)
			seedPreExistingHealthySSH32(t, env.shell, firstLine)

			res, err := SetupSSH(context.Background(), env.req(), env.deps, tc.opts, env.emit())
			if err != nil {
				t.Fatalf("SetupSSH(%s): %v", tc.name, err)
			}
			if res.FastPathUsed {
				t.Fatalf("%s unexpectedly used fast-path", tc.name)
			}
			if env.shell.uploadedIndex(SSH32Dir+"/dropbear") < 0 {
				t.Fatalf("%s did not re-upload dropbear", tc.name)
			}
		})
	}
}

func TestSetupSSHFastPathSkippedOnLegacyDevtmpfsScript(t *testing.T) {
	origWD, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWD) })

	env := newTestEnv(t)
	firstKP, err := sshclient.GenerateEd25519Keypair("device-1")
	if err != nil {
		t.Fatal(err)
	}
	firstLine, err := sshclient.AuthorizedKeysLine(firstKP.PublicKeyLine)
	if err != nil {
		t.Fatal(err)
	}
	seedPreExistingHealthySSH32(t, env.shell, firstLine)
	// Simulate pre-v2.2.0 SSH-only install whose start.sh mounts devtmpfs
	// without sync_dev_nodes (causing red LED / missing /dev/boardcfg).
	env.shell.files[SSH32Dir+"/start.sh"] = []byte("#!/bin/sh\nmount -t devtmpfs devtmpfs /dev\n")
	env.shell.commands[fastPathProbeCmd] = fakeResult{stdout: "missing\n", code: 0}

	res, err := SetupSSH(context.Background(), env.req(), env.deps, SetupSSHOptions{LockUpgrade: true}, env.emit())
	if err != nil {
		t.Fatalf("SetupSSH legacy script upgrade: %v", err)
	}
	if res.FastPathUsed {
		t.Fatal("legacy start.sh without sync_dev_nodes must bypass fast-path and redeploy")
	}
	if !strings.Contains(string(env.shell.files[SSH32Dir+"/start.sh"]), "sync_dev_nodes") {
		t.Fatalf("upgraded start.sh missing sync_dev_nodes: %q", string(env.shell.files[SSH32Dir+"/start.sh"]))
	}
	if !env.shell.wroteCommand("/bin/sh " + SSH32Dir + "/start.sh") {
		t.Fatalf("expected upgraded start.sh to be executed to heal shadowed /dev: %v", env.shell.seen)
	}
	// Existing key must still be preserved.
	authLines := nonEmptyLines(string(env.shell.files[SSH32Dir+"/dbd/authorized_keys"]))
	if len(authLines) < 1 || authLines[0] != firstLine {
		t.Fatalf("authorized_keys lost existing key: %q", authLines)
	}
	if !env.shell.wroteCommand("rm -rf /tmp/zteplus-ssh32.prev") {
		t.Fatalf("expected backup tree cleanup after verified upgrade: %v", env.shell.seen)
	}
}

type failUploadTransport struct {
	*fakeShell
	failSuffix string
}

func (f *failUploadTransport) UploadBytes(ctx context.Context, remotePath string, data []byte, perm uint32) error {
	if strings.HasSuffix(remotePath, f.failSuffix) {
		return errors.New("simulated mid-deploy upload error")
	}
	return f.fakeShell.UploadBytes(ctx, remotePath, data, perm)
}

func TestSetupSSHLegacyRedeployRollsBackOnMidUploadFailure(t *testing.T) {
	origWD, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWD) })

	env := newTestEnv(t)
	firstKP, err := sshclient.GenerateEd25519Keypair("device-1")
	if err != nil {
		t.Fatal(err)
	}
	firstLine, err := sshclient.AuthorizedKeysLine(firstKP.PublicKeyLine)
	if err != nil {
		t.Fatal(err)
	}
	seedPreExistingHealthySSH32(t, env.shell, firstLine)
	env.shell.files[SSH32Dir+"/start.sh"] = []byte("#!/bin/sh\nmount -t devtmpfs devtmpfs /dev\n")
	env.shell.commands[fastPathProbeCmd] = fakeResult{stdout: "missing\n", code: 0}

	// Fail upload of /Plugin/apps/ssh32/start.sh after /Plugin/ssh32 files were already replaced.
	failing := &failUploadTransport{fakeShell: env.shell, failSuffix: "/apps/ssh32/start.sh"}
	env.deps.OpenSSH = func(context.Context, Request) (Transport, error) {
		return failing, nil
	}

	_, err = SetupSSH(context.Background(), env.req(), env.deps, SetupSSHOptions{LockUpgrade: true}, env.emit())
	if err == nil {
		t.Fatal("expected SetupSSH to fail on mid-deploy upload error")
	}
	if !env.shell.wroteCommand("rm -rf " + SSH32Dir + " && mv /tmp/zteplus-ssh32.prev " + SSH32Dir) {
		t.Fatalf("expected rollback of pre-existing ssh32 tree, seen=%v", env.shell.seen)
	}
	if !env.shell.wroteCommand("/bin/sh " + SSH32Dir + "/start.sh 2>/dev/null || true") {
		t.Fatalf("expected rollback to restart restored start.sh, seen=%v", env.shell.seen)
	}
}

func TestSetupSSHFastPathFailClosedAndHostKeyChanged(t *testing.T) {
	t.Run("unreadable_authorized_keys_fails_closed", func(t *testing.T) {
		env := newTestEnv(t)
		firstKP, _ := sshclient.GenerateEd25519Keypair("device-1")
		firstLine, _ := sshclient.AuthorizedKeysLine(firstKP.PublicKeyLine)
		seedPreExistingHealthySSH32(t, env.shell, firstLine)
		authPath := SSH32Dir + "/dbd/authorized_keys"
		orig := append([]byte(nil), env.shell.files[authPath]...)
		env.shell.failDownloads[authPath] = true

		_, err := SetupSSH(context.Background(), env.req(), env.deps, SetupSSHOptions{}, nil)
		if err == nil || !strings.Contains(err.Error(), "读取远端 authorized_keys 失败") {
			t.Fatalf("err = %v, want fail-closed authorized_keys read error", err)
		}
		if !bytes.Equal(env.shell.files[authPath], orig) {
			t.Fatal("authorized_keys was modified despite read error")
		}
		if env.shell.uploadedIndex(SSH32Dir+"/dropbear") >= 0 {
			t.Fatal("fast-path fell through to full deploy after fail-closed authorized_keys read error")
		}
	})

	t.Run("host_key_changed_aborts_without_fallback", func(t *testing.T) {
		env := newTestEnv(t)
		firstKP, _ := sshclient.GenerateEd25519Keypair("device-1")
		firstLine, _ := sshclient.AuthorizedKeysLine(firstKP.PublicKeyLine)
		seedPreExistingHealthySSH32(t, env.shell, firstLine)
		env.telnetOK = true

		env.deps.OpenSSH = func(_ context.Context, req Request) (Transport, error) {
			if req.SSHKeyPath == "" {
				return nil, errors.New("no initial key")
			}
			return nil, fmt.Errorf("%w: fingerprint mismatch", sshclient.ErrHostKeyChanged)
		}
		req := env.req()
		req.TelnetPassword = "telpw"
		_, err := SetupSSH(context.Background(), req, env.deps, SetupSSHOptions{}, nil)
		if !errors.Is(err, sshclient.ErrHostKeyChanged) {
			t.Fatalf("err = %v, want ErrHostKeyChanged", err)
		}
		if env.shell.uploadedIndex(SSH32Dir+"/dropbear") >= 0 {
			t.Fatal("fast-path fell through to overwrite dropbear despite ErrHostKeyChanged")
		}
	})
}

func TestListAndRemoveAuthorizedKeys(t *testing.T) {
	kp1, err := sshclient.GenerateEd25519Keypair("laptop-a")
	if err != nil {
		t.Fatal(err)
	}
	kp2, err := sshclient.GenerateEd25519Keypair("desktop-b")
	if err != nil {
		t.Fatal(err)
	}
	kp3, err := sshclient.GenerateEd25519Keypair("phone-c")
	if err != nil {
		t.Fatal(err)
	}

	authPath := SSH32Dir + "/dbd/authorized_keys"

	t.Run("list_marks_current_device_and_ignores_invalid_lines", func(t *testing.T) {
		env := newTestEnv(t)
		keyPath := filepath.Join(env.workDir, "keys", "active_ed25519")
		if err := sshclient.WriteKeyFile(keyPath, kp2.PrivateKeyPEM); err != nil {
			t.Fatal(err)
		}
		env.shell.files[authPath] = []byte(strings.Join([]string{
			"# router authorized keys",
			"",
			kp1.PublicKeyLine,
			"corrupt-line-ignored",
			kp2.PublicKeyLine,
			kp2.PublicKeyLine, // duplicate should be deduplicated
			kp3.PublicKeyLine,
			"",
		}, "\n"))

		req := env.req()
		req.SSHKeyPath = keyPath
		list, err := ListAuthorizedKeys(context.Background(), req, env.deps)
		if err != nil {
			t.Fatalf("ListAuthorizedKeys: %v", err)
		}
		if len(list) != 3 {
			t.Fatalf("len(list) = %d, want 3: %+v", len(list), list)
		}
		if list[0].Index != 0 || list[0].KeyType != "ssh-ed25519" || list[0].Fingerprint != kp1.Fingerprint || list[0].Comment != "laptop-a" || list[0].IsCurrentDevice {
			t.Fatalf("unexpected entry 0: %+v", list[0])
		}
		if list[1].Index != 1 || list[1].Fingerprint != kp2.Fingerprint || list[1].Comment != "desktop-b" || !list[1].IsCurrentDevice {
			t.Fatalf("unexpected entry 1 (expected IsCurrentDevice=true): %+v", list[1])
		}
		if list[2].Index != 2 || list[2].Fingerprint != kp3.Fingerprint || list[2].Comment != "phone-c" || list[2].IsCurrentDevice {
			t.Fatalf("unexpected entry 2: %+v", list[2])
		}
	})

	t.Run("list_supports_pub_fallback_and_missing_local_key", func(t *testing.T) {
		env := newTestEnv(t)
		env.shell.files[authPath] = []byte(kp1.PublicKeyLine + "\n" + kp2.PublicKeyLine + "\n")

		// .pub file present without private key file.
		basePath := filepath.Join(env.workDir, "only_pub_key")
		if err := os.WriteFile(basePath+".pub", []byte(kp1.PublicKeyLine+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		req := env.req()
		req.SSHKeyPath = basePath
		list, err := ListAuthorizedKeys(context.Background(), req, env.deps)
		if err != nil {
			t.Fatalf("ListAuthorizedKeys(.pub fallback): %v", err)
		}
		if len(list) != 2 || !list[0].IsCurrentDevice || list[1].IsCurrentDevice {
			t.Fatalf("expected entry 0 matched via .pub, got %+v", list)
		}

		// Missing local key path does not error; simply marks none as current.
		req.SSHKeyPath = filepath.Join(env.workDir, "does-not-exist")
		list2, err := ListAuthorizedKeys(context.Background(), req, env.deps)
		if err != nil {
			t.Fatalf("ListAuthorizedKeys(missing local key): %v", err)
		}
		if len(list2) != 2 || list2[0].IsCurrentDevice || list2[1].IsCurrentDevice {
			t.Fatalf("expected no current device match for missing key, got %+v", list2)
		}
	})

	t.Run("remove_non_active_key_atomically_and_returns_updated_list", func(t *testing.T) {
		env := newTestEnv(t)
		keyPath := filepath.Join(env.workDir, "keys", "zteplus_ed25519")
		if err := sshclient.WriteKeyFile(keyPath, kp1.PrivateKeyPEM); err != nil {
			t.Fatal(err)
		}
		env.shell.files[authPath] = []byte(kp1.PublicKeyLine + "\n" + kp2.PublicKeyLine + "\n" + kp3.PublicKeyLine + "\n")

		req := env.req()
		req.SSHKeyPath = keyPath
		updated, err := RemoveAuthorizedKey(context.Background(), req, env.deps, kp2.Fingerprint)
		if err != nil {
			t.Fatalf("RemoveAuthorizedKey: %v", err)
		}
		if len(updated) != 2 {
			t.Fatalf("len(updated) = %d, want 2: %+v", len(updated), updated)
		}
		if updated[0].Index != 0 || updated[0].Fingerprint != kp1.Fingerprint || !updated[0].IsCurrentDevice {
			t.Fatalf("unexpected updated[0]: %+v", updated[0])
		}
		if updated[1].Index != 1 || updated[1].Fingerprint != kp3.Fingerprint || updated[1].IsCurrentDevice {
			t.Fatalf("unexpected updated[1]: %+v", updated[1])
		}
		// Must have uploaded to .tmp and atomically chmod 0600 + mv -f.
		if env.shell.uploadedIndex(authPath+".tmp") < 0 {
			t.Fatalf("expected atomic upload to %s.tmp, uploads=%v", authPath, env.shell.uploads)
		}
		if env.shell.has(authPath + ".tmp") {
			t.Fatal("leftover authorized_keys.tmp after atomic mv -f")
		}
		if !env.shell.wroteCommand("chmod 0600") || !env.shell.wroteCommand("mv -f") {
			t.Fatalf("expected chmod 0600 && mv -f command, seen=%v", env.shell.seen)
		}
		remaining := nonEmptyLines(string(env.shell.files[authPath]))
		if len(remaining) != 2 || remaining[0] != kp1.PublicKeyLine || remaining[1] != kp3.PublicKeyLine {
			t.Fatalf("router authorized_keys = %q, want kp1 + kp3", remaining)
		}
	})

	t.Run("refuses_removing_last_key", func(t *testing.T) {
		env := newTestEnv(t)
		orig := []byte(kp1.PublicKeyLine + "\n")
		env.shell.files[authPath] = append([]byte(nil), orig...)

		_, err := RemoveAuthorizedKey(context.Background(), env.req(), env.deps, kp1.Fingerprint)
		if !errors.Is(err, ErrCannotRemoveLastKey) {
			t.Fatalf("err = %v, want ErrCannotRemoveLastKey", err)
		}
		if !bytes.Equal(env.shell.files[authPath], orig) || len(env.shell.uploads) != 0 {
			t.Fatal("router authorized_keys was mutated despite ErrCannotRemoveLastKey")
		}
	})

	t.Run("refuses_removing_active_key_even_when_multiple_exist", func(t *testing.T) {
		env := newTestEnv(t)
		keyPath := filepath.Join(env.workDir, "keys", "zteplus_ed25519")
		if err := sshclient.WriteKeyFile(keyPath, kp1.PrivateKeyPEM); err != nil {
			t.Fatal(err)
		}
		orig := []byte(kp1.PublicKeyLine + "\n" + kp2.PublicKeyLine + "\n")
		env.shell.files[authPath] = append([]byte(nil), orig...)

		req := env.req()
		req.SSHKeyPath = keyPath
		_, err := RemoveAuthorizedKey(context.Background(), req, env.deps, kp1.Fingerprint)
		if !errors.Is(err, ErrCannotRemoveActiveKey) {
			t.Fatalf("err = %v, want ErrCannotRemoveActiveKey", err)
		}
		if !bytes.Equal(env.shell.files[authPath], orig) || len(env.shell.uploads) != 0 {
			t.Fatal("router authorized_keys was mutated despite ErrCannotRemoveActiveKey")
		}
	})

	t.Run("rejects_unknown_or_empty_fingerprint", func(t *testing.T) {
		env := newTestEnv(t)
		env.shell.files[authPath] = []byte(kp1.PublicKeyLine + "\n" + kp2.PublicKeyLine + "\n")

		if _, err := RemoveAuthorizedKey(context.Background(), env.req(), env.deps, ""); err == nil {
			t.Fatal("expected error for empty fingerprint")
		}
		if _, err := RemoveAuthorizedKey(context.Background(), env.req(), env.deps, kp3.Fingerprint); err == nil || !strings.Contains(err.Error(), "未在路由器中找到") {
			t.Fatalf("err = %v, want not-found error", err)
		}
	})
}
