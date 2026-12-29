package stewards

import (
	"context"
	"testing"
	"testing/synctest"
	"time"
)

type stalledSendcmd struct{ calls int }

func (r *stalledSendcmd) Run(ctx context.Context, _ string, _ ...string) ([]byte, []byte, error) {
	r.calls++
	select {
	case <-ctx.Done():
		return nil, nil, ctx.Err()
	case <-time.After(30 * time.Second):
		return nil, nil, nil
	}
}

func TestSecGuardCheckCachedBoundsUnresponsiveFirmware(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		r := &stalledSendcmd{}
		sg := NewSecGuard(nil, r, "", time.Now)
		start := time.Now()
		got := sg.CheckCached(context.Background(), time.Minute)
		if elapsed := time.Since(start); elapsed > 5*time.Second {
			t.Fatalf("startup waited %v for an unresponsive sendcmd", elapsed)
		}
		if got.SilentUpgrade.Known || got.SilentUpgrade.Error != context.DeadlineExceeded.Error() || r.calls != 1 {
			t.Fatalf("status after %d probes: %+v", r.calls, got.SilentUpgrade)
		}
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		start = time.Now()
		sg.CheckCached(ctx, 0)
		if time.Since(start) > time.Second || r.calls != 2 {
			t.Fatal("forced refresh must honor a shorter caller deadline")
		}
	})
}
