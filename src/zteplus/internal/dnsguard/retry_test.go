package dnsguard

import (
	"context"
	"net"
	"sync"
	"testing"
	"time"
)

// TestStockOnlyInstallDoesNotReportRetries guards the recovered-today counter:
// a fresh install with only the factory resolver must not mark every answer as
// "retried".
func TestStockOnlyInstallDoesNotReportRetries(t *testing.T) {
	up, stop := startUpstream(t, "udp")
	defer stop()
	s := New(Config{
		Upstream: up,
		Resolver: &ResolverConfig{
			Strategy:      "fastest",
			StockFallback: true,
			StockAddress:  up,
			CacheEnabled:  true, CacheSize: 32, MinTTL: 30, MaxTTL: 600,
		},
	})
	s.Process(makeQuery("stockonly.example", typeA, 1), "127.0.0.1", "udp")
	entries := s.Entries(1)
	if len(entries) != 1 || entries[0].Retried {
		t.Fatalf("stock-only query marked retried: %+v", entries)
	}
	if st := s.Stats(); st.RecoveredToday != 0 {
		t.Fatalf("recovered counter inflated: %d", st.RecoveredToday)
	}
}

// TestStockRetryIsReportedWhenUpstreamsFail proves the counter still works when
// a configured upstream really did fail first.
func TestStockRetryIsReportedWhenUpstreamsFail(t *testing.T) {
	dead := startFlakyUpstream(t, 0)
	dead.fail.Store(true)
	stock, stop := startUpstream(t, "udp")
	defer stop()
	s := New(Config{
		Upstream: stock,
		Resolver: &ResolverConfig{
			Strategy:      "fastest",
			StockFallback: true,
			StockAddress:  stock,
			CacheEnabled:  false,
			Upstreams:     []ResolverUpstream{{ID: "dead", Name: "dead", Address: dead.addr, Role: "domestic"}},
		},
	})
	s.Process(makeQuery("retry.example", typeA, 2), "127.0.0.1", "udp")
	entries := s.Entries(1)
	if len(entries) != 1 || !entries[0].Retried {
		t.Fatalf("stock fallback not reported as a retry: %+v", entries)
	}
}

// TestStockAnswersAfterUpstreamsUseUpBudget covers a race that times out and a
// third upstream that spends the rest of queryBudget: stock must still answer.
func TestStockAnswersAfterUpstreamsUseUpBudget(t *testing.T) {
	stock, stop := startUpstream(t, "udp")
	defer stop()
	cfg := ResolverConfig{Strategy: "race", StockFallback: true, StockAddress: stock}
	for _, id := range []string{"a", "b", "c"} {
		silent, err := net.ListenPacket("udp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer silent.Close()
		cfg.Upstreams = append(cfg.Upstreams, ResolverUpstream{ID: id, Address: silent.LocalAddr().String(), Role: "domestic"})
	}
	s := New(Config{Upstream: stock, Resolver: &cfg})
	s.Process(makeQuery("budget.example", typeA, 3), "127.0.0.1", "udp")
	if e := s.Entries(1); len(e) != 1 || e[0].Upstream != "stock" || !e[0].Retried {
		t.Fatalf("stock did not answer after upstream timeouts: %+v", e)
	}
}

// TestRecheckStockClearsOutageStreak covers a boot without WAN: nothing answers,
// then the upstreams recover and no client query reaches stock again.
func TestRecheckStockClearsOutageStreak(t *testing.T) {
	up, stock := startFlakyUpstream(t, 0), startFlakyUpstream(t, 0)
	up.fail.Store(true)
	stock.fail.Store(true)
	s := New(Config{Upstream: stock.addr, Resolver: &ResolverConfig{
		Strategy: "race", StockFallback: true, StockAddress: stock.addr,
		Upstreams: []ResolverUpstream{{ID: "up", Address: up.addr, Role: "domestic"}},
	}})
	stockHealth := func() Health {
		all := s.UpstreamHealth()
		return all[len(all)-1]
	}
	s.Process(makeQuery("offline.example", typeA, 4), "127.0.0.1", "udp")
	s.RecheckStock(context.Background())
	if h := stockHealth(); h.ConsecutiveFails != 2 || h.Errors != 2 {
		t.Fatalf("failed recheck must keep the streak: %+v", h)
	}

	up.fail.Store(false)
	stock.fail.Store(false)
	s.Process(makeQuery("online.example", typeA, 5), "127.0.0.1", "udp")
	if h := stockHealth(); h.ConsecutiveFails != 2 {
		t.Fatalf("upstream answer should not touch stock: %+v", h)
	}
	s.RecheckStock(context.Background())
	if h := stockHealth(); h.ConsecutiveFails != 0 || h.Errors != 0 || h.Queries != 1 || h.SuccessRate != 1 || h.LastError != "" || h.Tripped {
		t.Fatalf("streak not cleared after recovery: %+v", h)
	}

	calls := stock.calls.Load()
	s.RecheckStock(context.Background())
	if stock.calls.Load() != calls {
		t.Fatal("healthy stock must not be queried again")
	}
}

func TestStockGraceRespectsExplicitCancelAndConcurrentRecheckNeverNegative(t *testing.T) {
	// 1. Explicitly cancelled parent context must NOT be granted stockGrace.
	stock := startFlakyUpstream(t, 0)
	r, err := newResolver(ResolverConfig{
		Strategy:      "failover",
		StockFallback: true,
		StockAddress:  stock.addr,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	cancel()
	if _, _, _, err := r.exchange(ctx, makeQuery("canceled.example", typeA, 6), "udp"); err == nil {
		t.Fatal("expected canceled exchange to fail")
	}
	if stock.calls.Load() != 0 {
		t.Fatalf("explicitly canceled ctx must not dial stock, calls=%d", stock.calls.Load())
	}

	// 2. Concurrent RecheckStock calls serialize cleanly and never produce negative counts.
	up, st := startFlakyUpstream(t, 0), startFlakyUpstream(t, 0)
	up.fail.Store(true)
	st.fail.Store(true)
	s := New(Config{Upstream: st.addr, Resolver: &ResolverConfig{
		Strategy: "race", StockFallback: true, StockAddress: st.addr,
		Upstreams: []ResolverUpstream{{ID: "up", Address: up.addr, Role: "domestic"}},
	}})
	s.Process(makeQuery("concurrent-fail.example", typeA, 7), "127.0.0.1", "udp")
	up.fail.Store(false)
	st.fail.Store(false)

	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s.RecheckStock(context.Background())
		}()
	}
	wg.Wait()
	all := s.UpstreamHealth()
	h := all[len(all)-1]
	if h.Queries < 1 || h.Errors < 0 || h.Errors > h.Queries || h.ConsecutiveFails != 0 || h.SuccessRate != 1 {
		t.Fatalf("unexpected health after concurrent recheck: %+v", h)
	}
}
