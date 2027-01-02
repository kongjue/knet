package stewards

import (
	"bytes"
	"context"
	"strconv"
	"sync"
	"time"

	"zteplus/internal/hwprofile"
)

type portReader func(port byte) (netCounters, bool)

// isVerifiedSwitchtstSHA256 gates direct /dev/switch_dev ioctl access to stock
// /bin/switchtst binaries whose Command=56 request layout (0x4a8 B, inbytes at
// +16, outbytes at +112) has been verified on live firmware.
func isVerifiedSwitchtstSHA256(sum string) bool {
	switch sum {
	case "4af2e149453d6759f3720e8e300c4ba50c0e0d80eabbe2a822b0744930e80a8a", // SR7420 V1.0.0.2B4.8000
		"c6f3949098d58cd91d185b3cc43e2fd41c009c4b713eb7c8fbc44516ef1e8fd0": // SR7420 V1.0.0.3B6.8000
		return true
	default:
		return false
	}
}

// SwitchStats reads the physical port counters, including hardware-forwarded
// packets. The WAN and device samplers share the mapping and stock cache.
type SwitchStats struct {
	cmd         CommandRunner
	wan         string
	wanPort     byte
	lan         uint16 // One bit per physical LAN port.
	direct      portReader
	cache       *portCache
	failMu      sync.Mutex
	failRetryAt [9]time.Time
}

// verifiedSwitchBoards strictly allowlists router models whose switch port
// numbering, 64-bit hardware byte counters, and /proc/laninfo/portspeed
// semantics have been real-device validated. Other models stay on standard
// /proc/net/dev counters until individually verified to avoid port mismatches,
// 32-bit wraparound misreads, or subprocess fork storms on compact hardware.
var verifiedSwitchBoards = map[string]bool{
	"SR7420": true,
}

// NewZTESwitchStats enables hardware switch stats only for real-device-verified
// models with a usable fast counter source (either the verified read-only ioctl
// reader or /proc/laninfo/portspeed cache). If neither fast source is available,
// return nil rather than repeatedly forking /bin/switchtst in hot 2s/5s loops.
func NewZTESwitchStats(hw hwprofile.Profile, cmd CommandRunner) *SwitchStats {
	var pf portFile
	defer pf.close()
	return newZTESwitchStats(hw, cmd, nativeSwitchReader(), &pf, time.Now())
}

func newZTESwitchStats(hw hwprofile.Profile, cmd CommandRunner, direct portReader, ports ProcReader, now time.Time) *SwitchStats {
	if !verifiedSwitchBoards[hw.BoardType] || !hw.ExplicitWANPort || cmd == nil {
		return nil
	}
	s := switchPorts(hw.Ports, cmd)
	if s == nil {
		return nil
	}
	if direct != nil {
		s.direct = direct
		if _, ok := s.read(s.wan); ok {
			// Direct /dev/switch_dev ioctl is read-only, zero-subprocess, and
			// exact at the sampling instant. Skip /proc/laninfo/portspeed so
			// live rates do not inherit its ~1.1-1.2 s firmware refresh beat.
			return s
		}
		s.direct = nil
	}
	// Check /proc/laninfo/portspeed before running /bin/switchtst so hosts
	// without a verified ioctl or usable portspeed never fork subprocesses.
	if ports == nil {
		return nil
	}
	c := new(portCache)
	if c.poll(ports, now) {
		s.cache = c
		if _, ok := s.cached(s.wan, now); !ok {
			s.cache = nil
		}
	}
	if s.cache == nil {
		return nil
	}
	if _, ok := s.read(s.wan); !ok {
		return nil
	}
	return s
}

func probeSwitch(ports []hwprofile.EthPort, cmd CommandRunner, direct portReader) *SwitchStats {
	s := switchPorts(ports, cmd)
	if s == nil {
		return nil
	}
	if direct != nil {
		s.direct = direct
		if _, ok := s.read(s.wan); ok {
			return s
		}
		s.direct = nil
	}
	if _, ok := s.read(s.wan); !ok {
		return nil
	}
	return s
}

// switchtst uses the logical ethN index. The Port column in ethernetmac
// contains PHY IDs, which can be unrelated to this index.
func ethIndex(name string) (byte, bool) {
	if len(name) != 4 || name[:3] != "eth" {
		return 0, false
	}
	n := name[3] - '0'
	return n, n <= 8
}

func switchPorts(ports []hwprofile.EthPort, cmd CommandRunner) *SwitchStats {
	s := &SwitchStats{cmd: cmd}
	for _, p := range ports {
		n, ok := ethIndex(p.Name)
		if !ok {
			continue
		}
		if p.Name == s.wan || s.lan&(1<<n) != 0 {
			return nil
		}
		switch p.Role {
		case "wan":
			if s.wan != "" {
				return nil
			}
			s.wan = p.Name
			s.wanPort = n
		case "lan":
			s.lan |= 1 << n
		}
	}
	if s.wan == "" || s.lan == 0 {
		return nil
	}
	return s
}

// Throttle the command fallback independently per missing, stalled, or
// repeatedly failing port when running in cache mode without a direct reader.
func (s *SwitchStats) readSample(iface string, now time.Time, healthy bool) (netCounters, bool) {
	n, ok := ethIndex(iface)
	if !ok {
		return netCounters{}, false
	}
	if c := s.cache; c != nil && s.direct == nil {
		if !healthy {
			c.mu.Lock()
			if now.Before(c.retryAt[n]) {
				c.mu.Unlock()
				return netCounters{}, false
			}
			c.retryAt[n] = now.Add(switchCheck)
			c.mu.Unlock()
		}
		s.failMu.Lock()
		if now.Before(s.failRetryAt[n]) {
			s.failMu.Unlock()
			return netCounters{}, false
		}
		s.failMu.Unlock()
	}
	ctr, ok := s.read(iface)
	if s.cache != nil && s.direct == nil {
		s.failMu.Lock()
		if ok {
			s.failRetryAt[n] = time.Time{}
		} else {
			s.failRetryAt[n] = now.Add(switchCheck)
		}
		s.failMu.Unlock()
	}
	return ctr, ok
}

func (s *SwitchStats) read(iface string) (netCounters, bool) {
	n, ok := ethIndex(iface)
	if !ok {
		return netCounters{}, false
	}
	if s.direct != nil {
		return s.direct(n)
	}
	if s.cmd == nil {
		return netCounters{}, false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	port := strconv.Itoa(int(n))
	out, _, err := s.cmd.Run(ctx, "/bin/switchtst", "-gpstatics", port)
	if err != nil {
		return netCounters{}, false
	}
	var reported, inBytes, outBytes []byte
	for line := range bytes.Lines(out) {
		key, value, ok := bytes.Cut(line, []byte("="))
		if !ok {
			continue
		}
		switch string(bytes.TrimSpace(key)) {
		case "port":
			reported = bytes.TrimSpace(value)
		case "Statistics1.inbytes":
			inBytes = bytes.TrimSpace(value)
		case "Statistics1.outbytes":
			outBytes = bytes.TrimSpace(value)
		}
	}
	rx, rxErr := strconv.ParseUint(string(inBytes), 10, 64)
	tx, txErr := strconv.ParseUint(string(outBytes), 10, 64)
	if string(reported) != port || rxErr != nil || txErr != nil {
		return netCounters{}, false
	}
	return netCounters{Rx: rx, Tx: tx}, true
}
