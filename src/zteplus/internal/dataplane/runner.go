// Package dataplane owns every iptables, ip-rule and sysctl mutation made by
// zteplus.  All of it is expressed against a tiny ExecRunner interface so the
// complete rule engine can be unit-tested without touching a real kernel.
//
// BE5100 / iptables 1.4.13 redlines enforced here:
//   - never delete a rule by line number (EMLINK on "-i br0 -m mac" rules);
//     every deletion replays the exact argv of an "iptables -S" line;
//   - never pass -w / --wait (added in iptables 1.4.20; fails with exit 2 on
//     BE5100's iptables v1.4.13); in-process concurrency is serialized by
//     xtablesGate in ExecRunner with bounded retry on transient EAGAIN contention;
//   - no TPROXY, nft, ipset, raw table, CONNMARK, -m comment/owner/socket/conntrack;
//   - respect non-zero stock marks (0xfe prohibit) via a leading mark==0 guard.
package dataplane

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"zteplus/internal/stockcmd"
)

// xtablesGate serializes all in-process iptables/ip6tables/ebtables executions.
// BE5100 ships iptables v1.4.13, which predates the -w/--wait lock flag
// (introduced in 1.4.20). A queued probe must still observe its deadline.
var xtablesGate = make(chan struct{}, 1)

func isXtablesBinary(name string) bool {
	switch filepath.Base(name) {
	case "iptables", "ip6tables", "iptables-restore", "ip6tables-restore", "ebtables":
		return true
	default:
		return false
	}
}

func isTransientXtablesLockErr(stderr []byte) bool {
	s := strings.ToLower(string(stderr))
	return strings.Contains(s, "resource temporarily unavailable") ||
		strings.Contains(s, "xtables lock")
}

// Runner abstracts command execution.
type Runner interface {
	Run(ctx context.Context, name string, args ...string) (stdout, stderr []byte, err error)
}

// ExecRunner executes real binaries.  It is deliberately stateless, while
// xtables binaries share a process-wide gate to replace legacy-incompatible -w.
type ExecRunner struct{}

// Run implements Runner.
func (ExecRunner) Run(ctx context.Context, name string, args ...string) ([]byte, []byte, error) {
	if stockcmd.Is(name) {
		return stockcmd.Do(ctx, func() ([]byte, []byte, error) { return execOnce(ctx, name, args...) })
	}
	if !isXtablesBinary(name) {
		return execOnce(ctx, name, args...)
	}
	select {
	case xtablesGate <- struct{}{}:
		defer func() { <-xtablesGate }()
	case <-ctx.Done():
		return nil, nil, ctx.Err()
	}
	backoffs := [...]time.Duration{50 * time.Millisecond, 100 * time.Millisecond, 200 * time.Millisecond}
	var out, errb []byte
	var err error
	for attempt := 0; attempt <= len(backoffs); attempt++ {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return nil, nil, ctxErr
		}
		out, errb, err = execOnce(ctx, name, args...)
		if err == nil || attempt == len(backoffs) || !isTransientXtablesLockErr(errb) {
			return out, errb, err
		}
		timer := time.NewTimer(backoffs[attempt])
		select {
		case <-ctx.Done():
			timer.Stop()
			return out, errb, ctx.Err()
		case <-timer.C:
		}
	}
	return out, errb, err
}

func execOnce(ctx context.Context, name string, args ...string) ([]byte, []byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	// A child of the command can keep its output pipes open after cancellation.
	cmd.WaitDelay = time.Second
	var out, errb bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &errb
	err := cmd.Run()
	return out.Bytes(), errb.Bytes(), err
}

// Sysctl abstracts /proc/sys reads and writes.
type Sysctl interface {
	Get(key string) (string, error)
	Set(key, value string) error
}

// ProcSysctl reads and writes the real /proc/sys tree.
type ProcSysctl struct{ Root string }

func (p ProcSysctl) path(key string) string {
	root := p.Root
	if root == "" {
		root = "/proc/sys"
	}
	return root + "/" + strings.ReplaceAll(key, ".", "/")
}

// Get implements Sysctl.
func (p ProcSysctl) Get(key string) (string, error) {
	b, err := os.ReadFile(p.path(key))
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(b)), nil
}

// Set implements Sysctl.
func (p ProcSysctl) Set(key, value string) error {
	return os.WriteFile(p.path(key), []byte(value+"\n"), 0o644)
}

// commandError preserves the command line and stderr for diagnostics.
type commandError struct {
	Name   string
	Args   []string
	Stderr string
	Err    error
}

func (e *commandError) Error() string {
	msg := strings.TrimSpace(e.Stderr)
	if msg == "" {
		msg = e.Err.Error()
	}
	return fmt.Sprintf("%s %s: %s", e.Name, strings.Join(e.Args, " "), msg)
}

func (e *commandError) Unwrap() error { return e.Err }

func run(r Runner, ctx context.Context, name string, args ...string) (string, error) {
	out, errb, err := r.Run(ctx, name, args...)
	if err != nil {
		return strings.TrimSpace(string(out)), &commandError{Name: name, Args: args, Stderr: string(errb), Err: err}
	}
	return strings.TrimSpace(string(out)), nil
}

var errNoChain = errors.New("dataplane: chain does not exist")
