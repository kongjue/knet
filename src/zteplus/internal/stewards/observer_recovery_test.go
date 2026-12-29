package stewards

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"zteplus/internal/model"
)

func TestMeshCoalescesSlowColdCollection(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var calls atomic.Int32
		o := NewMeshObserver(func(context.Context) *model.MeshTopology {
			calls.Add(1)
			time.Sleep(meshCacheTTL + time.Second)
			return &model.MeshTopology{Nodes: []model.MeshNode{{IP: "192.0.2.1"}}}
		}, time.Now)
		var wg sync.WaitGroup
		for range 16 {
			wg.Go(func() { s := o.Snapshot(); s.Nodes[0].IP = "" })
		}
		wg.Wait()
		if s := o.Snapshot(); calls.Load() != 1 || s.Nodes[0].IP == "" {
			t.Fatal(calls.Load(), s)
		}
		time.Sleep(meshCacheTTL)
		o.Snapshot()
		if calls.Load() != 2 {
			t.Fatal(calls.Load())
		}
	})
}

func TestMeshARPDeterministicSubnetEndpoints(t *testing.T) {
	const mac = "02:00:00:00:00:03"
	for _, ips := range [][]string{{"192.168.4.0", "192.168.5.255", "192.168.5.0", "192.168.4.255"}, {"192.168.4.255", "192.168.5.0", "192.168.5.255", "192.168.4.0"}} {
		arp := meshARPHeader
		for _, ip := range ips {
			arp += meshARPRow(ip, "0x2", mac, "br0")
		}
		got := probeMeshNodes(t.Context(), []string{mac}, []byte(arp), func(_ context.Context, _, addr string) (net.Conn, error) {
			if addr != "192.168.4.255:80" {
				t.Error(addr)
			}
			return nil, meshRefused()
		}, time.Second, netip.MustParsePrefix("192.168.4.0/23"))
		if got[mac] != "192.168.4.255" {
			t.Fatal(got)
		}
	}
}

func TestMeshCancelWhileQueued(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var calls atomic.Int32
	var macs []string
	arp := meshARPHeader
	for i := 1; i <= meshProbeConcurrency*3; i++ {
		mac := fmt.Sprintf("02:00:00:00:00:%02x", i)
		macs = append(macs, mac)
		arp += meshARPRow(fmt.Sprintf("192.168.5.%d", i), "0x2", mac, "br0")
	}
	probeMeshNodes(ctx, macs, []byte(arp), func(ctx context.Context, _, _ string) (net.Conn, error) {
		if calls.Add(1) == meshProbeConcurrency {
			cancel()
		}
		<-ctx.Done()
		return nil, ctx.Err()
	}, time.Second)
	if calls.Load() != meshProbeConcurrency {
		t.Fatal(calls.Load())
	}
}

type countedSwitch struct{ calls int }

func (c *countedSwitch) Run(context.Context, string, ...string) ([]byte, []byte, error) {
	c.calls++
	return nil, nil, context.DeadlineExceeded
}
func TestPortCachePartialAndBackoff(t *testing.T) {
	cmd := new(countedSwitch)
	s := testSwitch(cmd)
	s.cache = new(portCache)
	now := time.Unix(100, 0)
	proc := &fakeProc{files: map[string]string{portSpeedPath: "eth3 rx_bps:80 tx_bps:80\n"}}
	s.cache.poll(proc, now)
	if _, ok := s.cached("eth0", now); ok {
		t.Fatal("LAN accepted for WAN")
	}
	if _, ok := s.cached("eth3", now); !ok {
		t.Fatal("missing LAN")
	}
	for i := range 10 {
		s.readSample("eth0", now.Add(time.Duration(i)*time.Second), false)
	}
	if cmd.calls != 1 {
		t.Fatal(cmd.calls)
	}
	s.readSample("eth3", now.Add(10*time.Second), false)
	s.readSample("eth0", now.Add(switchCheck), false)
	if cmd.calls != 3 {
		t.Fatal(cmd.calls)
	}
	// Even when cache is healthy, repeated hardware baseline failures must back off per port.
	s.readSample("eth0", now.Add(switchCheck+time.Second), true)
	s.readSample("eth0", now.Add(switchCheck+2*time.Second), true)
	if cmd.calls != 3 {
		t.Fatalf("expected failed hardware baseline backed off, got calls=%d", cmd.calls)
	}
}

func TestMeshProbeSplitsBudgetAcrossMultipleARPAddresses(t *testing.T) {
	const mac = "aa:bb:cc:00:00:09"
	arp := meshARPRow("192.168.5.10", "0x2", mac, "br0") +
		meshARPRow("192.168.5.11", "0x2", mac, "br0")
	dial := func(ctx context.Context, _, addr string) (net.Conn, error) {
		if addr == "192.168.5.10:80" {
			// First (sorted) IP is dead and blocks until its sliced budget expires.
			<-ctx.Done()
			return nil, ctx.Err()
		}
		if addr == "192.168.5.11:80" {
			return nil, meshRefused()
		}
		return nil, errors.New("unexpected")
	}
	got := probeMeshNodes(t.Context(), []string{mac}, []byte(meshARPHeader+arp), dial, 200*time.Millisecond)
	if got[mac] != "192.168.5.11" {
		t.Fatalf("expected fallback to reachable second IP after sliced timeout, got %v", got)
	}
}
