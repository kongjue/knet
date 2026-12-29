package stockcmd

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
)

func TestDoTakesTurns(t *testing.T) {
	var running, most atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _, _ = Do(context.Background(), func() ([]byte, []byte, error) {
				if n := running.Add(1); n > most.Load() {
					most.Store(n)
				}
				defer running.Add(-1)
				return []byte("<Tbl>"), nil, nil
			})
		}()
	}
	wg.Wait()
	if most.Load() != 1 {
		t.Fatalf("%d ran at once", most.Load())
	}
}

func TestDoRetriesCollision(t *testing.T) {
	calls := 0
	out, _, err := Do(context.Background(), func() ([]byte, []byte, error) {
		if calls++; calls < 3 {
			return []byte("create socket failed \n"), nil, nil
		}
		return []byte("<Tbl>"), nil, nil
	})
	if err != nil || string(out) != "<Tbl>" || calls != 3 {
		t.Fatalf("out %q err %v calls %d", out, err, calls)
	}
}

func TestDoReportsLastingCollision(t *testing.T) {
	out, _, err := Do(context.Background(), func() ([]byte, []byte, error) {
		return []byte("create socket failed \n"), nil, nil
	})
	if !errors.Is(err, ErrBusy) || len(out) != 0 {
		t.Fatalf("out %q err %v", out, err)
	}
}
