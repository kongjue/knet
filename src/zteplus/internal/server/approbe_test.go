package server

import (
	"bufio"
	"errors"
	"net"
	"strings"
	"testing"
	"time"
)

func TestAPProbeDue(t *testing.T) {
	var a apAttempt
	t0 := time.Now()
	at := func(sec int, online, reporting bool) bool {
		return a.due(online, reporting, t0.Add(time.Duration(sec)*time.Second))
	}
	for _, c := range []struct {
		sec               int
		online, reporting bool
		want              bool
	}{
		{0, true, false, false}, {30, true, false, false}, {60, true, false, true},
		{90, true, false, false}, {180, true, false, true}, {300, true, false, false}, {420, true, false, true},
		{430, true, true, false}, {440, true, false, false}, {500, false, false, false}, {505, true, false, false}, {565, true, false, true},
	} {
		if got := at(c.sec, c.online, c.reporting); got != c.want {
			t.Fatalf("%+v: got %v", c, got)
		}
	}
}

func TestAPProbeInstall(t *testing.T) {
	if strings.Contains(strings.Join(apProbeCommands("tok", "192.168.5.1"), "\n"), "\t") {
		t.Fatal("a tab would trigger completion")
	}
	for _, c := range apProbeCommands("tok", "192.168.5.1") {
		if n := strings.Count(c, "'"); n != 0 && n != 2 {
			t.Fatalf("quotes: %s", c)
		}
	}
	run := func(password string) (string, error) {
		client, server := net.Pipe()
		defer client.Close()
		var typed strings.Builder
		done := make(chan struct{})
		go func() {
			defer close(done)
			defer server.Close()
			in := bufio.NewReader(server)
			line := func() string { s, _ := in.ReadString('\n'); return strings.TrimSpace(s) }
			server.Write([]byte{255, 253})
			go server.Write([]byte("\x01\r\nSR7310 login: "))
			ans := make([]byte, 3)
			for i := range ans {
				ans[i], _ = in.ReadByte()
			}
			if ans[0] != 255 || ans[1] != 252 || ans[2] != 1 {
				t.Errorf("negotiation: %v", ans)
			}
			line()
			server.Write([]byte("Password: "))
			if line() != "right" {
				server.Write([]byte("\r\nLogin incorrect\r\nlogin: "))
				return
			}
			server.Write([]byte("\r\n~ # "))
			for {
				l := line()
				if l == "exit" || l == "" {
					return
				}
				typed.WriteString(l + "\n")
				server.Write([]byte(l + "\r\n"))
				if strings.Contains(l, "PROBE_") {
					server.Write([]byte("PROBE_UP\r\n"))
				}
				server.Write([]byte("STEP_DONE\r\n~ # "))
			}
		}()
		err := installAPProbe(client, apLogin{"root", password}, apProbeCommands("tok", "192.168.5.1"))
		client.Close()
		<-done
		return typed.String(), err
	}
	typed, err := run("right")
	if err != nil || !strings.Contains(typed, "Bearer tok") || !strings.Contains(typed, "run.sh 192.168.5.1 ") {
		t.Fatalf("%v\n%s", err, typed)
	}
	if _, err := run("wrong"); !errors.Is(err, errAPLogin) {
		t.Fatalf("wrong password: %v", err)
	}
}
