package stewards

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"os"
	"slices"
	"sync"
	"syscall"
	"time"
)

const (
	meshProbeTimeout     = 400 * time.Millisecond // per node
	meshProbeConcurrency = 8
)

// meshReachProbe returns the current management IP of every given node MAC that
// answers on the LAN right now. MACs that do not answer are omitted.
type meshReachProbe func(macs []string) map[string]string

type meshDialFunc func(ctx context.Context, network, address string) (net.Conn, error)

// newMeshReachProbe confirms nodes that P1905DeviceInfo does not report as
// active. The ARP table only maps a node MAC to its current IP: completed entries
// can outlive the device, so a TCP answer (accept or refuse) is required as well.
// A node without a completed ARP entry has no address to ask and stays offline.
func newMeshReachProbe(ctx context.Context) meshReachProbe {
	return func(macs []string) map[string]string {
		arp, err := os.ReadFile("/proc/net/arp")
		if err != nil {
			return nil
		}
		var prefixes []netip.Prefix
		if br, err := net.InterfaceByName("br0"); err == nil {
			addrs, _ := br.Addrs()
			for _, addr := range addrs {
				if p, err := netip.ParsePrefix(addr.String()); err == nil && p.Addr().Is4() {
					prefixes = append(prefixes, p.Masked())
				}
			}
		}
		return probeMeshNodes(ctx, macs, arp, (&net.Dialer{}).DialContext, meshProbeTimeout, prefixes...)
	}
}

func probeMeshNodes(ctx context.Context, macs []string, arp []byte, dial meshDialFunc, timeout time.Duration, prefixes ...netip.Prefix) map[string]string {
	if ctx == nil {
		ctx = context.Background()
	}
	ipByMAC := map[string][]netip.Addr{}
	for _, d := range ParseARP(arp) {
		// The EasyMesh tables only exist on ZTE stock firmware, whose LAN bridge is
		// br0. IsPrivate rules out public, CGNAT, link-local and multicast targets.
		if ip, err := netip.ParseAddr(d.IP); err == nil && ip.Is4() && d.Interface == "br0" && ip.IsPrivate() && !subnetEndpoint(ip, prefixes) {
			mac := normalizeMeshMAC(d.MAC)
			ipByMAC[mac] = append(ipByMAC[mac], ip)
		}
	}

	var (
		wg  sync.WaitGroup
		mu  sync.Mutex
		out = map[string]string{}
		sem = make(chan struct{}, meshProbeConcurrency)
	)
	for _, mac := range macs {
		ips := ipByMAC[mac]
		if len(ips) == 0 {
			continue
		}
		delete(ipByMAC, mac) // ask each node once
		select {
		case sem <- struct{}{}:
		case <-ctx.Done():
			wg.Wait()
			return out
		}
		if ctx.Err() != nil {
			<-sem
			break
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			dialCtx, cancel := context.WithTimeout(ctx, timeout)
			defer cancel()
			slices.SortFunc(ips, netip.Addr.Compare)
			unique := slices.Compact(ips)
			for i, addr := range unique {
				if dialCtx.Err() != nil {
					return
				}
				attemptCtx := dialCtx
				var attemptCancel context.CancelFunc
				if rem := len(unique) - i; rem > 1 {
					if dl, ok := dialCtx.Deadline(); ok {
						if left := time.Until(dl); left > 0 {
							sliceBudget := left / time.Duration(rem)
							if sliceBudget < 50*time.Millisecond && left > 50*time.Millisecond {
								sliceBudget = 50 * time.Millisecond
							}
							attemptCtx, attemptCancel = context.WithTimeout(dialCtx, sliceBudget)
						}
					}
				}
				ip := addr.String()
				conn, err := dial(attemptCtx, "tcp4", net.JoinHostPort(ip, "80"))
				if attemptCancel != nil {
					attemptCancel()
				}
				if err == nil {
					_ = conn.Close()
				} else if !errors.Is(err, syscall.ECONNREFUSED) {
					continue
				}
				mu.Lock()
				out[mac] = ip
				mu.Unlock()
				return
			}
		}()
	}
	wg.Wait()
	return out
}

// /31 and /32 have no reserved network or broadcast endpoints.
func subnetEndpoint(ip netip.Addr, prefixes []netip.Prefix) bool {
	for _, p := range prefixes {
		if !p.Contains(ip) || p.Bits() >= 31 {
			continue
		}
		if ip == p.Masked().Addr() || !p.Contains(ip.Next()) {
			return true
		}
	}
	return false
}
