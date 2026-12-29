package workflow

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"zteplus-companion/core/telnet"
)

func TestStopDropbearBodyCompactAndValidPOSIXShell(t *testing.T) {
	body := stopDropbearBody()
	if len(body) >= 500 {
		t.Fatalf("stopDropbearBody too long (%d bytes >= 500); keep comfortably below embedded telnetd line limits", len(body))
	}
	if strings.Contains(body, "'") {
		t.Fatalf("stopDropbearBody must not contain single quotes so sh -c '...' stays safe: %s", body)
	}
	for _, want := range []string{"/var/run/dropbear.pid", "rm -f /var/run/ssh32-wait", `grep -Eq "(^|/)dropbear$"`, "killall dropbear", "killall -9 dropbear"} {
		if !strings.Contains(body, want) {
			t.Fatalf("stopDropbearBody missing %q: %s", want, body)
		}
	}
	if sh, err := exec.LookPath("sh"); err == nil {
		for _, script := range []string{body, stopDropbearCmd(true)} {
			if out, err := exec.Command(sh, "-n", "-c", script).CombinedOutput(); err != nil {
				t.Fatalf("sh -n failed for %q: %v\n%s", script, err, out)
			}
		}
	}
}

type dropOnStartTransport struct {
	*fakeShell
	failOnce atomic.Bool
	closed   atomic.Bool
}

func (d *dropOnStartTransport) Run(ctx context.Context, cmd string) (string, string, int, error) {
	if strings.Contains(cmd, SSH32Dir+"/start.sh") && d.failOnce.CompareAndSwap(true, false) {
		return "", "", 1, errors.New("telnet: write failed: write tcp 192.168.5.2:50308->192.168.5.1:23: write: software caused connection abort")
	}
	return d.fakeShell.Run(ctx, cmd)
}

func (d *dropOnStartTransport) Close() error {
	d.closed.Store(true)
	return nil
}

func TestSetupSSHReconnectsTelnetOnStartScriptAbort(t *testing.T) {
	env := newTestEnv(t)
	tree := writeSSH32Fixture(t, t.TempDir())
	env.sshOpen = false
	env.telnetOK = true
	env.shell.telnetCfg["TS_Enable"] = "1"
	env.shell.telnetCfg["Lan_Enable"] = "1"
	env.deps.Probe = func(_ context.Context, _ string, port int, _ time.Duration) bool {
		return port == TelnetPort
	}

	var telnetDials atomic.Int32
	firstTr := &dropOnStartTransport{fakeShell: env.shell}
	firstTr.failOnce.Store(true)

	env.deps.OpenTelnet = func(_ context.Context, req Request) (Transport, error) {
		if req.TelnetPassword == "" {
			return nil, errors.New("missing telnet password")
		}
		n := telnetDials.Add(1)
		if n == 1 {
			return firstTr, nil
		}
		return env.shell, nil
	}
	env.deps.OpenSSH = func(_ context.Context, req Request) (Transport, error) {
		if env.shell.wroteCommand(SSH32Dir + "/start.sh") {
			return env.shell, nil
		}
		return nil, errors.New("ssh not started yet")
	}

	req := env.req()
	req.TelnetPassword = "known-open-telnet-pw"
	res, err := SetupSSH(context.Background(), req, env.deps,
		SetupSSHOptions{DropbearPath: tree, LockUpgrade: true}, env.emit())
	if err != nil {
		t.Fatalf("SetupSSH should have recovered via Telnet reconnect, got: %v", err)
	}
	if !res.Verified {
		t.Fatal("expected SSH verified after Telnet reconnect")
	}
	if got := telnetDials.Load(); got != 2 {
		t.Fatalf("telnet dial count = %d, want 2 (initial + 1 reconnect)", got)
	}
	if !firstTr.closed.Load() {
		t.Fatal("aborted first Telnet transport was not closed before reconnect")
	}
	if env.web.rebootWaited != 0 {
		t.Fatalf("reconnect must not reboot router, WaitForReboot calls = %d", env.web.rebootWaited)
	}
}

func TestDiagnoseSSHVerifyFailure(t *testing.T) {
	// Include both 16-character token markers and the Telnet shell wrapper.
	for name, cmd := range map[string]string{
		"sshVerifyDiagCmd":        sshVerifyDiagCmd,
		"sshVerifyNetDiagCmd":     sshVerifyNetDiagCmd,
		"postRebootFlashReadyCmd": postRebootFlashReadyCmd,
	} {
		if n := len(cmd) + 97; n > 480 {
			t.Fatalf("framed %s too long (%d bytes > 480)", name, n)
		}
		if sh, err := exec.LookPath("sh"); err == nil {
			if out, err := exec.Command(sh, "-n", "-c", cmd).CombinedOutput(); err != nil {
				t.Fatalf("sh -n failed for %s: %v\n%s", name, err, out)
			}
		}
	}

	t.Run("listening_22_with_timeout_desktop_vs_mobile_and_iptables_bridge", func(t *testing.T) {
		sh := newFakeShell()
		sh.commands[sshVerifyDiagCmd] = fakeResult{
			stdout: "alive=yes pid=900 br0=192.168.5.1 listen=192.168.5.1:22,127.0.0.1:22, log=dropbear: start requested on 192.168.5.1:22;\n",
		}
		sh.commands[sshVerifyNetDiagCmd] = fakeResult{
			stdout: "ipt_drop=4/19 def_dev=br0\n",
		}
		sh.commands["sendcmd 1 DB p WANCIP 2>/dev/null"] = fakeResult{
			stdout: `<Row No="0"><DM name="WANCName" val="Bridge"/><DM name="ConnType" val="IP_Bridged"/></Row>`,
		}
		timeoutErr := errors.New("sshclient: cannot connect to 192.168.5.1:22: dial tcp 192.168.5.1:22: i/o timeout")

		// Desktop must NOT mention mobile dual-channel acceleration ("手机双网加速"),
		// and must include iptables drop counts and bridge mode.
		var deskEvents []Event
		desk := diagnoseSSHVerifyFailureForOS(context.Background(), sh, timeoutErr, "windows", func(ev Event) {
			deskEvents = append(deskEvents, ev)
		})
		if !strings.Contains(desk, "路由器端 :22 已监听") || !strings.Contains(desk, "ipt_drop=4/19") || !strings.Contains(desk, "mode=bridge(") || !strings.Contains(desk, "丢包 4") {
			t.Fatalf("unexpected desktop diag suffix: %q", desk)
		}
		if strings.Contains(desk, "手机双网加速") || strings.Contains(desk, "改用电脑端") {
			t.Fatalf("desktop diag must not claim mobile dual-channel: %q", desk)
		}
		if len(deskEvents) != 1 || deskEvents[0].Title != "路由器端 :22 已监听，但本机连接超时" || strings.Contains(deskEvents[0].Detail, "手机双网加速") {
			t.Fatalf("unexpected desktop emitted events: %+v", deskEvents)
		}

		// Android keeps mobile dual-channel hint alongside iptables & bridge diagnostics.
		android := diagnoseSSHVerifyFailureForOS(context.Background(), sh, timeoutErr, "android", nil)
		if !strings.Contains(android, "手机双网加速") || !strings.Contains(android, "ipt_drop=4/19") {
			t.Fatalf("unexpected android diag suffix: %q", android)
		}

		// iOS uses iOS-specific Local Network hint without Android dual-channel wording.
		ios := diagnoseSSHVerifyFailureForOS(context.Background(), sh, timeoutErr, "ios", nil)
		if !strings.Contains(ios, "本地网络权限") || strings.Contains(ios, "手机双网加速") {
			t.Fatalf("unexpected ios diag suffix: %q", ios)
		}
	})

	for _, listen := range []string{"127.0.0.1:22,", "[::1]:22,::1:22,", "192.168.5.1:2222,"} {
		sh := newFakeShell()
		sh.commands[sshVerifyDiagCmd] = fakeResult{stdout: "alive=yes listen=" + listen + " log=bind 0.0.0.0:22 failed"}
		got := diagnoseSSHVerifyFailure(context.Background(), sh, errors.New("i/o timeout"), nil)
		if !strings.Contains(got, "Dropbear 未监听 :22") {
			t.Fatalf("misclassified %q: %s", listen, got)
		}
	}
	for _, listen := range []string{"0.0.0.0:22", ":::22", "*:22", "127.0.0.1:22,192.168.5.1:22"} {
		if !sshListeningOnLAN("alive=yes listen=" + listen + " log=none") {
			t.Errorf("missed listener %q", listen)
		}
	}

	t.Run("not_listening_reports_dropbear_down", func(t *testing.T) {
		sh := newFakeShell()
		sh.commands[sshVerifyDiagCmd] = fakeResult{
			stdout: "alive=no pid=none br0=192.168.5.1 listen=none log=dropbear: failed to bind;\n",
		}
		got := diagnoseSSHVerifyFailure(context.Background(), sh, errors.New("connection refused"), nil)
		if !strings.Contains(got, "Dropbear 未监听 :22") || !strings.Contains(got, "failed to bind") {
			t.Fatalf("unexpected diag suffix: %q", got)
		}
	})

	t.Run("unrecognized_empty_output_returns_empty", func(t *testing.T) {
		sh := newFakeShell()
		if got := diagnoseSSHVerifyFailure(context.Background(), sh, errors.New("i/o timeout"), nil); got != "" {
			t.Fatalf("expected empty suffix on unrecognized output, got %q", got)
		}
	})
}

type closeSpyTransport struct {
	*pwFakeTransport
	closed bool
}

func (c *closeSpyTransport) Close() error {
	c.closed = true
	return nil
}

func TestWaitForPostRebootFlashReady(t *testing.T) {
	t.Run("retries_ro_until_rw_and_fails_if_permanently_ro", func(t *testing.T) {
		tr := newPWFakeTransport()
		calls := 0
		tr.onRun = func(cmd string) (string, string, int, error) {
			if cmd == postRebootFlashReadyCmd {
				calls++
				if calls < 3 {
					return "/status ro,relatime\nREADY\n", "", 0, nil
				}
				return "/status rw,relatime\nREADY\n", "", 0, nil
			}
			return "", "", 0, nil
		}
		deps := Deps{Sleep: func(context.Context, time.Duration) error { return nil }}
		got, err := waitForPostRebootFlashReady(context.Background(), tr, Request{}, deps, nil)
		if err != nil || got != tr || calls != 3 {
			t.Fatalf("got tr=%v calls=%d err=%v, want same transport after 3 attempts", got, calls, err)
		}

		permRO := newPWFakeTransport()
		permRO.onRun = func(cmd string) (string, string, int, error) {
			return "/Plugin ro,sync\nREADY\n", "", 0, nil
		}
		if _, err := waitForPostRebootFlashReady(context.Background(), permRO, Request{}, deps, nil); err == nil || !strings.Contains(err.Error(), "只读挂载") {
			t.Fatalf("expected read-only mount rejection, got %v", err)
		}
	})

	t.Run("reconnects_telnet_after_sync_timeout", func(t *testing.T) {
		first := &closeSpyTransport{pwFakeTransport: newPWFakeTransport()}
		first.onRun = func(cmd string) (string, string, int, error) {
			return "", "", 1, fmt.Errorf("%w after 20s", telnet.ErrTimeout)
		}
		second := newPWFakeTransport()
		second.onRun = func(cmd string) (string, string, int, error) {
			return "/Plugin rw,relatime\nREADY\n", "", 0, nil
		}
		dials := 0
		deps := Deps{
			OpenTelnet: func(context.Context, Request) (Transport, error) {
				dials++
				return second, nil
			},
			Sleep: func(context.Context, time.Duration) error { return nil },
		}
		got, err := waitForPostRebootFlashReady(context.Background(), first, Request{}, deps, nil)
		if err != nil || got != second || dials != 1 || !first.closed {
			t.Fatalf("expected closed first + reconnect to second: got=%v dials=%d firstClosed=%v err=%v", got, dials, first.closed, err)
		}
	})
}

type sshPullTestTransport struct {
	*fakeShell
	wantPull    bool
	onRun       func(cmd string, minTimeout time.Duration) (string, string, int, error)
	uploadCalls []string
	curlCalls   int
	maxCurlTO   time.Duration
}

func (s *sshPullTestTransport) WantsHTTPPull() bool { return s.wantPull }

func (s *sshPullTestTransport) Run(ctx context.Context, cmd string) (string, string, int, error) {
	return s.RunWithTimeout(ctx, cmd, 0)
}

func (s *sshPullTestTransport) RunWithTimeout(ctx context.Context, cmd string, minTimeout time.Duration) (string, string, int, error) {
	if strings.HasPrefix(cmd, "curl ") {
		s.curlCalls++
		if minTimeout > s.maxCurlTO {
			s.maxCurlTO = minTimeout
		}
	}
	if s.onRun != nil {
		if out, errOut, code, err := s.onRun(cmd, minTimeout); out != "" || errOut != "" || code != 0 || err != nil {
			return out, errOut, code, err
		}
	}
	return s.fakeShell.Run(ctx, cmd)
}

func (s *sshPullTestTransport) UploadBytes(ctx context.Context, remote string, data []byte, perm uint32) error {
	s.uploadCalls = append(s.uploadCalls, remote)
	return s.fakeShell.UploadBytes(ctx, remote, data, perm)
}

func TestUploadSSH32TreeHTTPPullFastPathAndFallback(t *testing.T) {
	largeDropbear := bytes.Repeat([]byte("ELF-DROPBEAR-BIN"), 512) // 8192 B >= 4096 B
	largeLib := bytes.Repeat([]byte("ELF-LIBC-SHARED!"), 512)      // 8192 B >= 4096 B
	smallStart := []byte("#!/bin/sh\nexit 0\n")
	wantDropbearSHA := func(b []byte) string {
		h := sha256.Sum256(b)
		return hex.EncodeToString(h[:])
	}(largeDropbear)
	authLine := "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey test@local"

	t.Run("fast_path_pulls_dropbear_and_verifies_sha256", func(t *testing.T) {
		origHook := liteEphemeralServerHook
		liteEphemeralServerHook = makeLoopbackHTTPPullHook(t)
		defer func() { liteEphemeralServerHook = origHook }()

		tr := &sshPullTestTransport{fakeShell: newFakeShell(), wantPull: true}
		var pulledBody []byte
		var committed bool
		tr.onRun = func(cmd string, _ time.Duration) (string, string, int, error) {
			switch {
			case strings.HasPrefix(cmd, "curl "):
				idx := strings.LastIndex(cmd, "'http://")
				if idx < 0 {
					return "", "bad url", 2, nil
				}
				rawURL := strings.TrimSuffix(cmd[idx+1:], "'")
				resp, err := http.Get(rawURL)
				if err != nil {
					return "", err.Error(), 7, nil
				}
				defer resp.Body.Close()
				pulledBody, err = io.ReadAll(resp.Body)
				if err != nil {
					return "", err.Error(), 18, nil
				}
				return "", "", 0, nil
			case strings.Contains(cmd, "sha256sum"):
				sum := sha256.Sum256(pulledBody)
				return hex.EncodeToString(sum[:]) + "  /Plugin/ssh32/dropbear.tmp\n", "", 0, nil
			case strings.Contains(cmd, "chmod 0755") && strings.Contains(cmd, "mv -f"):
				committed = true
				return "", "", 0, nil
			}
			return "", "", 0, nil
		}

		ctx := withLiteHTTPPullState(context.Background())
		uploaded := map[string]bool{}
		files := []dropbearFile{
			{Name: "dropbear", Data: largeDropbear},
			{Name: "start.sh", Data: smallStart},
		}
		if err := uploadSSH32TreeTracked(ctx, tr, "192.168.5.1", files, authLine, true, uploaded); err != nil {
			t.Fatalf("uploadSSH32TreeTracked failed: %v", err)
		}
		if tr.curlCalls != 1 || tr.maxCurlTO < liteTelnetCurlTimeout {
			t.Fatalf("expected 1 curl pull with timeout >= %v, got calls=%d to=%v", liteTelnetCurlTimeout, tr.curlCalls, tr.maxCurlTO)
		}
		if !committed || hex.EncodeToString(func() []byte { s := sha256.Sum256(pulledBody); return s[:] }()) != wantDropbearSHA {
			t.Fatalf("dropbear pull was not verified and committed cleanly (committed=%v len=%d)", committed, len(pulledBody))
		}
		for _, path := range tr.uploadCalls {
			if path == SSH32Dir+"/dropbear" {
				t.Fatalf("dropbear should have used HTTP pull fast path, not UploadBytes: %v", tr.uploadCalls)
			}
		}
		if !uploaded["dropbear"] || !uploaded["start.sh"] {
			t.Fatalf("expected uploaded tracking populated: %v", uploaded)
		}
	})

	t.Run("curl_blocked_falls_back_to_upload_bytes_and_disables_batch_pull", func(t *testing.T) {
		origHook := liteEphemeralServerHook
		liteEphemeralServerHook = makeLoopbackHTTPPullHook(t)
		defer func() { liteEphemeralServerHook = origHook }()

		tr := &sshPullTestTransport{fakeShell: newFakeShell(), wantPull: true}
		tr.onRun = func(cmd string, _ time.Duration) (string, string, int, error) {
			if strings.HasPrefix(cmd, "curl ") {
				return "", "Connection timed out", 28, nil
			}
			return "", "", 0, nil
		}

		ctx := withLiteHTTPPullState(context.Background())
		files := []dropbearFile{
			{Name: "dropbear", Data: largeDropbear},
			{Name: "libc.so", Data: largeLib},
		}
		if err := uploadSSH32TreeTracked(ctx, tr, "192.168.5.1", files, authLine, true, nil); err != nil {
			t.Fatalf("expected seamless fallback to UploadBytes, got: %v", err)
		}
		if tr.curlCalls != 1 {
			t.Fatalf("curl should only be attempted once before disabling batch HTTP pull, got %d", tr.curlCalls)
		}
		if !liteHTTPPullDisabled(ctx) {
			t.Fatal("expected HTTP pull disabled for rest of batch after curl timeout")
		}
		if !bytes.Equal(tr.fakeShell.files[SSH32Dir+"/dropbear"], largeDropbear) || !bytes.Equal(tr.fakeShell.files[SSH32Dir+"/libc.so"], largeLib) {
			t.Fatal("expected both files uploaded via UploadBytes fallback")
		}
	})

	t.Run("curl_rc23_enospc_fails_fast_without_fallback", func(t *testing.T) {
		origHook := liteEphemeralServerHook
		liteEphemeralServerHook = makeLoopbackHTTPPullHook(t)
		defer func() { liteEphemeralServerHook = origHook }()

		tr := &sshPullTestTransport{fakeShell: newFakeShell(), wantPull: true}
		tr.onRun = func(cmd string, _ time.Duration) (string, string, int, error) {
			if strings.HasPrefix(cmd, "curl ") {
				return "", "curl: (23) Failed writing body: No space left on device", 23, nil
			}
			return "", "", 0, nil
		}

		ctx := withLiteHTTPPullState(context.Background())
		err := uploadSSH32TreeTracked(ctx, tr, "192.168.5.1", []dropbearFile{{Name: "dropbear", Data: largeDropbear}}, authLine, true, nil)
		if !errors.Is(err, ErrFlashFloor) {
			t.Fatalf("expected ErrFlashFloor on curl rc=23 ENOSPC, got %v", err)
		}
		if len(tr.uploadCalls) != 0 {
			t.Fatalf("must not fall back to UploadBytes on disk-full curl rc=23: %v", tr.uploadCalls)
		}
	})

	t.Run("retryable_telnet_timeout_propagates", func(t *testing.T) {
		origHook := liteEphemeralServerHook
		liteEphemeralServerHook = makeLoopbackHTTPPullHook(t)
		defer func() { liteEphemeralServerHook = origHook }()

		tr := &sshPullTestTransport{fakeShell: newFakeShell(), wantPull: true}
		tr.onRun = func(cmd string, _ time.Duration) (string, string, int, error) {
			if strings.HasPrefix(cmd, "curl ") {
				return "", "", 1, fmt.Errorf("%w after 15s", telnet.ErrTimeout)
			}
			return "", "", 0, nil
		}

		ctx := withLiteHTTPPullState(context.Background())
		err := uploadSSH32TreeTracked(ctx, tr, "192.168.5.1", []dropbearFile{{Name: "dropbear", Data: largeDropbear}}, authLine, true, nil)
		if !errors.Is(err, telnet.ErrTimeout) || !isRetryableTelnetError(err) {
			t.Fatalf("expected retryable telnet timeout, got %v", err)
		}
		if !liteHTTPPullDisabled(ctx) {
			t.Fatal("expected HTTP pull disabled after Telnet timeout during curl")
		}
	})
}

func TestFirstSSHDeploymentCleansStagingAfterFailure(t *testing.T) {
	for _, cancelUpload := range []bool{false, true} {
		t.Run(fmt.Sprintf("cancel=%t", cancelUpload), func(t *testing.T) {
			env := newTestEnv(t)
			env.sshOpen = false
			env.deps.Probe = func(_ context.Context, _ string, port int, _ time.Duration) bool { return port == TelnetPort }
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			req := env.req()
			req.TelnetPassword = "fixture-only"
			dials, cleans := 0, 0
			env.deps.OpenTelnet = func(c context.Context, _ Request) (Transport, error) {
				dials++
				if dials == 3 || (cancelUpload && dials == 2) {
					if _, ok := c.Deadline(); !ok || c.Err() != nil {
						t.Fatal("recovery needs its own live deadline")
					}
				}
				tr := &customResultTransport{Transport: env.shell, onCmd: func(cmd string) (string, string, int, error, bool) {
					if strings.HasPrefix(cmd, "rm -f ") && strings.Contains(cmd, "dropbear.tmp") {
						if strings.Contains(cmd, "/*.tmp") || strings.Contains(cmd, "/*.b64") || strings.Contains(cmd, "unrelated.b64") || strings.Contains(cmd, SSH32AppDir) {
							t.Fatalf("cleanup must only remove touched staging files, got %q", cmd)
						}
						cleans++
						if cancelUpload {
							return "", "", 7, nil, true
						}
						return "", "", 0, nil, true
					}
					return "", "", 0, nil, false
				}}
				return &uploadFaultTransport{Transport: tr, onUpload: func(string) error {
					if cancelUpload {
						cancel()
						return context.Canceled
					}
					return telnet.ErrTimeout
				}}, nil
			}
			// Pre-populate an unrelated file under /Plugin/apps/ssh32 that must never be deleted.
			env.shell.files[SSH32AppDir+"/unrelated.b64"] = []byte("keep-me")
			_, err := SetupSSH(ctx, req, env.deps, SetupSSHOptions{DropbearPath: writeSSH32Fixture(t, t.TempDir())}, env.emit())
			if string(env.shell.files[SSH32AppDir+"/unrelated.b64"]) != "keep-me" {
				t.Fatal("unrelated file under /Plugin/apps/ssh32 was unexpectedly removed")
			}
			if cancelUpload {
				if !errors.Is(err, context.Canceled) || !strings.Contains(err.Error(), "rc=7") || cleans != 1 || dials != 2 {
					t.Fatalf("cancel recovery: %v cleans=%d dials=%d", err, cleans, dials)
				}
			} else if !errors.Is(err, telnet.ErrTimeout) || cleans != 2 || dials != 3 {
				t.Fatalf("retry recovery: %v cleans=%d dials=%d", err, cleans, dials)
			}
		})
	}
}

func TestFirstSSHDeploymentENOSPCClosedTelnetReconnectsToClean(t *testing.T) {
	origHook := liteEphemeralServerHook
	liteEphemeralServerHook = func(string, []byte) (string, func(), error) { return "http://127.0.0.1/fixture", nil, nil }
	defer func() { liteEphemeralServerHook = origHook }()

	env := newTestEnv(t)
	env.sshOpen = false
	env.deps.Probe = func(_ context.Context, _ string, port int, _ time.Duration) bool { return port == TelnetPort }
	req := env.req()
	req.TelnetPassword = "fixture-only"

	// Build a dropbear fixture >= ssh32HTTPPullMinBytes so HTTP pull runs.
	tree := writeSSH32Fixture(t, t.TempDir())
	if err := os.WriteFile(filepath.Join(tree, "dropbear"), bytes.Repeat([]byte("D"), ssh32HTTPPullMinBytes+64), 0o755); err != nil {
		t.Fatal(err)
	}

	dials, recoveryCleans := 0, 0
	env.deps.OpenTelnet = func(c context.Context, _ Request) (Transport, error) {
		dials++
		if dials == 1 {
			tr := &sshPullTestTransport{fakeShell: env.shell, wantPull: true}
			tr.onRun = func(cmd string, _ time.Duration) (string, string, int, error) {
				if strings.HasPrefix(cmd, "curl ") {
					return "", "curl: (23) Failed writing body: No space left on device", 23, nil
				}
				if strings.HasPrefix(cmd, "rm -f ") && strings.Contains(cmd, "dropbear.tmp") {
					return "", "", 1, telnet.ErrClosed
				}
				return "", "", 0, nil
			}
			return tr, nil
		}
		return &customResultTransport{Transport: env.shell, onCmd: func(cmd string) (string, string, int, error, bool) {
			if strings.HasPrefix(cmd, "rm -f ") && strings.Contains(cmd, "dropbear.tmp") {
				recoveryCleans++
				return "", "", 0, nil, true
			}
			return "", "", 0, nil, false
		}}, nil
	}

	_, err := SetupSSH(context.Background(), req, env.deps, SetupSSHOptions{DropbearPath: tree}, env.emit())
	if !errors.Is(err, ErrFlashFloor) {
		t.Fatalf("expected ErrFlashFloor preserved, got: %v", err)
	}
	if dials != 2 || recoveryCleans != 1 {
		t.Fatalf("expected 1 recovery reconnect and 1 cleanup, got dials=%d cleans=%d err=%v", dials, recoveryCleans, err)
	}
}

func TestSSH32PullCommitTimeoutAndCleanupFailure(t *testing.T) {
	orig := liteEphemeralServerHook
	defer func() { liteEphemeralServerHook = orig }()
	liteEphemeralServerHook = func(string, []byte) (string, func(), error) { return "http://127.0.0.1/fixture", nil, nil }
	data := bytes.Repeat([]byte("x"), ssh32HTTPPullMinBytes)
	for _, timeout := range []bool{true, false} {
		ctx := withLiteHTTPPullState(context.Background())
		tr := &sshPullTestTransport{fakeShell: newFakeShell(), wantPull: true}
		tr.onRun = func(cmd string, _ time.Duration) (string, string, int, error) {
			switch {
			case strings.HasPrefix(cmd, "curl "):
				return "ok", "", 0, nil
			case strings.Contains(cmd, "sha256sum"):
				return fmt.Sprintf("%x", sha256.Sum256(data)), "", 0, nil
			case strings.HasPrefix(cmd, "chmod "):
				if timeout {
					return "", "", 1, telnet.ErrTimeout
				}
				return "", "ENOSPC", 1, nil
			case strings.HasPrefix(cmd, "rm -f "):
				return "", "", 9, nil
			}
			t.Fatalf("unexpected command %s", cmd)
			return "", "", 1, nil
		}
		_, err := trySSH32HTTPPull(ctx, tr, "localhost", "/fixture", data, 0755)
		if timeout {
			if !errors.Is(err, telnet.ErrTimeout) || !liteHTTPPullDisabled(ctx) {
				t.Fatalf("commit timeout: %v", err)
			}
		} else if !errors.Is(err, ErrFlashFloor) || !strings.Contains(err.Error(), "rc=9") {
			t.Fatalf("cleanup: %v", err)
		}
	}
}

func TestRemoteErrDetailUsesTelnetRedaction(t *testing.T) {
	for _, raw := range []string{
		`<Row><DM name="TS_UPwd" val="fixture-secret"/></Row>`,
		"-----BEGIN EC PRIVATE KEY-----\nfixture-secret\n-----END EC PRIVATE KEY-----",
		"sendcmd 1 DB set Example 0 Field fixture-secret",
		strings.Repeat("%41", 32),
		strings.Repeat("界", 113) + strings.Repeat("abcd1234", 12),
		"Authorization: Bearer fixture-secret",
		"api_token=fixture-secret",
		"WPAKey=fixture-secret",
		"web_password=fixture-secret",
		"telnet_password=fixture-secret",
	} {
		hint := telnet.SanitizeRemoteHint(raw)
		if strings.Contains(hint, "fixture-secret") || strings.Contains(hint, "abcd") || !strings.Contains(strings.ToLower(hint), "redact") {
			t.Errorf("unsafe hint %q", hint)
		}
		detail := remoteErrDetail(raw, "")
		if strings.Contains(detail, "fixture-secret") || strings.Contains(detail, "abcd") {
			t.Errorf("unsafe remoteErrDetail %q for %q", detail, raw)
		}
		if detail != remoteErrDetail("ignored", raw) {
			t.Errorf("inconsistent stderr/stdout redaction for %q", raw)
		}
	}
}
