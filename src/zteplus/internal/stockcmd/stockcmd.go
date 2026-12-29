// Package stockcmd takes turns on the stock firmware's sendcmd tool.
//
// sendcmd binds one fixed socket, so two at once collide. The loser prints
// "create socket failed" and still exits 0, which reads as an empty table.
package stockcmd

import (
	"bytes"
	"context"
	"errors"
	"os/exec"
	"path"
	"time"
)

// ErrBusy means another process held sendcmd's socket; the command never ran.
var ErrBusy = errors.New("sendcmd busy: create socket failed")

var (
	gate     = make(chan struct{}, 1)
	backoffs = [...]time.Duration{20 * time.Millisecond, 50 * time.Millisecond, 120 * time.Millisecond, 250 * time.Millisecond}
)

// Is reports whether name is the sendcmd binary.
func Is(name string) bool { return path.Base(name) == "sendcmd" }

func collided(out, errb []byte) bool {
	const mark = "create socket failed"
	return bytes.HasPrefix(bytes.TrimSpace(out), []byte(mark)) || bytes.HasPrefix(bytes.TrimSpace(errb), []byte(mark))
}

// Do runs once with sendcmd to itself. The stock firmware calls sendcmd too, so a
// collision is retried; that is safe for writes, as a collided command was not sent.
func Do(ctx context.Context, once func() (out, errb []byte, err error)) ([]byte, []byte, error) {
	select {
	case gate <- struct{}{}:
		defer func() { <-gate }()
	case <-ctx.Done():
		return nil, nil, ctx.Err()
	}
	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return nil, nil, err
		}
		out, errb, err := once()
		if !collided(out, errb) {
			return out, errb, err
		}
		if attempt == len(backoffs) {
			return nil, errb, ErrBusy
		}
		timer := time.NewTimer(backoffs[attempt])
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, nil, ctx.Err()
		case <-timer.C:
		}
	}
}

// Table reads one stock configuration table as the XML sendcmd prints.
func Table(ctx context.Context, name string) (string, error) {
	out, _, err := Do(ctx, func() ([]byte, []byte, error) {
		cmd := exec.CommandContext(ctx, "sendcmd", "1", "DB", "p", name)
		cmd.WaitDelay = time.Second
		out, err := cmd.CombinedOutput()
		return out, nil, err
	})
	return string(out), err
}
