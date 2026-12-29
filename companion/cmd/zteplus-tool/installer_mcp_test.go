package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestInstallerMCP(t *testing.T) {
	input := `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"knet_open_installer","arguments":{"password":"private-fixture"}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"companion_install","arguments":{}}}
{"jsonrpc":"2.0","method":"tools/call","params":{"name":"knet_open_installer","arguments":{}}}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"knet_open_installer","host":"private-fixture"}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"knet_open_installer","arguments":{}}}
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"knet_open_installer"}}
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"knet_open_installer"}}`
	var out bytes.Buffer
	calls := 0
	err := serveInstaller(strings.NewReader(input), &out, func() error {
		calls++
		if calls == 1 {
			return errors.New("token=private-fixture")
		}
		return nil
	})
	if err != nil || calls != 2 || strings.Contains(out.String(), "private-fixture") || strings.Contains(out.String(), "token=") {
		t.Fatal("unexpected launch or disclosure")
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 8 {
		t.Fatal("unexpected notification reply")
	}
	for i, line := range lines {
		var r struct {
			ID     int
			Error  *struct{ Code int }
			Result struct {
				IsError         bool
				Tools           []struct{ Name string }
				ProtocolVersion string
			}
		}
		if json.Unmarshal([]byte(line), &r) != nil || r.ID != i+1 {
			t.Fatalf("response %d", i)
		}
		if i == 0 && r.Result.ProtocolVersion != "2025-11-25" || i == 1 && (len(r.Result.Tools) != 1 || r.Result.Tools[0].Name != "knet_open_installer") ||
			(r.Error != nil) != (i >= 2 && i <= 4) || r.Result.IsError != (i == 5) {
			t.Fatalf("bad response %d", i)
		}
	}
	for _, mode := range []string{"assist", "install-mcp"} {
		if run([]string{mode, "--host", "private-fixture"}, &out, &out) == nil {
			t.Fatal("accepted flags")
		}
	}
}
