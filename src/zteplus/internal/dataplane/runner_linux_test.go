package dataplane

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestXtablesProbeCanExpireWhileQueued(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "iptables")
	ready := filepath.Join(dir, "ready")
	// The shell's child inherits the output pipes and can outlive the shell.
	if err := os.WriteFile(bin, []byte("#!/bin/sh\n: > \"$1\"\n/bin/sleep 4\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	r := ExecRunner{}
	done := make(chan error, 1)
	go func() {
		_, _, err := r.Run(ctx, bin, ready)
		done <- err
	}()
	for {
		if _, err := os.Stat(ready); err == nil {
			break
		}
		select {
		case err := <-done:
			t.Fatalf("first command never started: %v", err)
		case <-time.After(5 * time.Millisecond):
		}
	}

	short, stop := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer stop()
	start := time.Now()
	_, _, err := r.Run(short, bin, ready)
	if !errors.Is(err, context.DeadlineExceeded) || time.Since(start) >= time.Second {
		t.Errorf("queued probe returned %v after %v", err, time.Since(start))
	}
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Error("canceled command unexpectedly succeeded")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("inherited output pipes held the xtables lock after cancellation")
	}
}
