package server

// The script on a sub-router lives in its RAM and is gone after a power cut.
// When a sub-router is online but silent, log in over telnet and start it again.
// Only sub-routers with a login in ap-login.json are touched.

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"strings"
	"time"
)

//go:embed ap-report.sh
var apScript string

const (
	apLoginFile    = "ap-login.json" // {"<sub-router MAC>": {"user": "root", "password": "..."}}
	apProbeEvery   = 30 * time.Second
	apProbeSilence = time.Minute // a script that runs posts every 5 s
	apProbeRetry   = 2 * time.Minute
	apProbeMaxWait = time.Hour
	apProbeTimeout = 50 * time.Second
)

var errAPLogin = errors.New("login refused")

type apLogin struct {
	User     string `json:"user"`
	Password string `json:"password"`
}

type apAttempt struct {
	silentSince, next time.Time
	wait              time.Duration
}

// due tells whether to log in now, given whether the node is online and
// whether it reports. Each failure doubles the pause.
func (a *apAttempt) due(online, reporting bool, now time.Time) bool {
	if !online || reporting {
		*a = apAttempt{}
		return false
	}
	if a.silentSince.IsZero() {
		a.silentSince = now
	}
	if now.Sub(a.silentSince) < apProbeSilence || now.Before(a.next) {
		return false
	}
	a.wait = min(max(a.wait*2, apProbeRetry), apProbeMaxWait)
	a.next = now.Add(a.wait)
	return true
}

func (s *Server) runAPProbes(ctx context.Context) {
	t := time.NewTicker(apProbeEvery)
	defer t.Stop()
	tries := map[string]*apAttempt{}
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		topo := s.be.Status().Mesh
		b, err := s.readConsoleFile(apLoginFile)
		if err != nil || len(b) == 0 || topo == nil {
			continue
		}
		var logins map[string]apLogin
		if err := json.Unmarshal(b, &logins); err != nil {
			continue
		}
		now := time.Now()
		reporting := map[string]bool{}
		for _, rep := range s.ap.fresh(now) {
			reporting[rep.mac] = true
		}
		for _, n := range topo.Nodes {
			mac := strings.ToLower(n.MAC)
			login, ok := logins[mac]
			ip, err := netip.ParseAddr(n.IP)
			if !ok || err != nil || !ip.IsPrivate() {
				continue
			}
			a := tries[mac]
			if a == nil {
				a = &apAttempt{}
				tries[mac] = a
			}
			if !a.due(n.Online, reporting[mac], now) {
				continue
			}
			err = s.startAPProbe(ctx, ip, login)
			if errors.Is(err, errAPLogin) {
				a.wait, a.next = apProbeMaxWait, time.Now().Add(apProbeMaxWait)
			}
			if s.log != nil && err != nil {
				s.log.Printf("ap probe: %s: %v", ip, err)
			} else if s.log != nil {
				s.log.Printf("ap probe: started on %s", ip)
			}
		}
	}
}

func (s *Server) startAPProbe(ctx context.Context, ip netip.Addr, login apLogin) error {
	token, err := s.apToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, apProbeTimeout)
	defer cancel()
	conn, err := (&net.Dialer{Timeout: 5 * time.Second}).DialContext(ctx, "tcp4", netip.AddrPortFrom(ip, 23).String())
	if err != nil {
		return err
	}
	defer conn.Close()
	defer context.AfterFunc(ctx, func() { conn.Close() })()
	// The address the sub-router reaches us at is the one it should post to.
	self, _, err := net.SplitHostPort(conn.LocalAddr().String())
	if err != nil {
		return err
	}
	return installAPProbe(conn, login, apProbeCommands(token, self))
}

func apProbeCommands(token, self string) []string {
	cmds := []string{
		"umask 077; mkdir -p /var/ap-report; cd /var/ap-report; p=$(cat pid 2>/dev/null)",
		`[ -n "$p" ] && grep -q ap-report /proc/$p/cmdline 2>/dev/null && kill $p; rm -f run.sh pid`,
		"echo 'Authorization: Bearer " + token + "' > header",
	}
	for line := range strings.Lines(apScript) {
		line = strings.ReplaceAll(strings.TrimRight(line, "\r\n"), "\t", " ")
		if line == "" || strings.HasPrefix(line, "# ") {
			continue
		}
		cmds = append(cmds, "echo '"+line+"' >> run.sh")
	}
	return append(cmds,
		"sh -n run.sh && (setsid sh /var/ap-report/run.sh "+self+" </dev/null >/dev/null 2>&1 &)",
		`sleep 2; kill -0 $(cat pid) && echo PROBE_"UP"`)
}

// installAPProbe logs in and types the commands, each one after the previous
// one is done. Output is not logged: it echoes the token.
func installAPProbe(conn net.Conn, login apLogin, cmds []string) error {
	t := telnet{conn: conn}
	if _, err := t.until("ogin:"); err != nil {
		return fmt.Errorf("no login prompt: %w", err)
	}
	t.send(login.User)
	if _, err := t.until("assword:"); err != nil {
		return fmt.Errorf("no password prompt: %w", err)
	}
	t.send(login.Password)
	got, err := t.until("# ", "$ ", "ncorrect", "ogin:")
	if err != nil {
		return fmt.Errorf("no shell: %w", err)
	}
	if strings.Contains(got, "ncorrect") || strings.HasSuffix(got, "ogin:") {
		return errAPLogin
	}
	for _, c := range cmds {
		// The quotes keep the echo of the command from looking like its end.
		t.send(c + `; echo STEP_"DONE"`)
		if got, err = t.until("STEP_DONE"); err != nil {
			return fmt.Errorf("command not finished: %w", err)
		}
	}
	t.send("exit")
	if !strings.Contains(got, "PROBE_UP") {
		return errors.New("script did not start")
	}
	return nil
}

type telnet struct {
	conn net.Conn
	raw  []byte // received, not yet decoded
	text []byte // decoded, not yet consumed
}

func (t *telnet) send(line string) { _, _ = t.conn.Write([]byte(line + "\r\n")) }

// until reads up to the first of the given strings and returns the text with it.
func (t *telnet) until(ends ...string) (string, error) {
	buf := make([]byte, 2048)
	for {
		first := -1
		for _, e := range ends {
			if i := bytes.Index(t.text, []byte(e)); i >= 0 && (first < 0 || i+len(e) < first) {
				first = i + len(e)
			}
		}
		if first >= 0 {
			out := string(t.text[:first])
			t.text = t.text[first:]
			return out, nil
		}
		if len(t.text) > 64<<10 {
			return "", errors.New("too much output")
		}
		_ = t.conn.SetReadDeadline(time.Now().Add(15 * time.Second))
		n, err := t.conn.Read(buf)
		if err != nil {
			return "", err
		}
		t.decode(buf[:n])
	}
}

// decode strips telnet option negotiation and declines every option.
func (t *telnet) decode(b []byte) {
	const iac, dont, do, wont, will = 255, 254, 253, 252, 251
	t.raw = append(t.raw, b...)
	for len(t.raw) > 0 {
		c := t.raw[0]
		if c != iac {
			if c != '\r' && c != 0 {
				t.text = append(t.text, c)
			}
			t.raw = t.raw[1:]
			continue
		}
		if len(t.raw) < 2 {
			return
		}
		switch cmd := t.raw[1]; cmd {
		case do, dont, will, wont:
			if len(t.raw) < 3 {
				return
			}
			if cmd == do {
				_, _ = t.conn.Write([]byte{iac, wont, t.raw[2]})
			} else if cmd == will {
				_, _ = t.conn.Write([]byte{iac, dont, t.raw[2]})
			}
			t.raw = t.raw[3:]
		default:
			t.raw = t.raw[2:]
		}
	}
}
