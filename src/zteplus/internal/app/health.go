package app

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"zteplus/internal/model"
	"zteplus/internal/util"
)

const (
	healthWindow            = 15
	busyCPU                 = 70
	heavyMemoryFloor        = 96 << 20
	compactHeavyMemoryFloor = 18 << 20
	memoryLowFloor          = 32 << 20
	compactMemoryLowFloor   = 16 << 20
)

func (a *App) heavyMemoryFloor() uint64 {
	if a.compactTier() {
		return compactHeavyMemoryFloor
	}
	return heavyMemoryFloor
}

func (a *App) memoryLowFloor() uint64 {
	if a.compactTier() {
		return compactMemoryLowFloor
	}
	return memoryLowFloor
}

// eventHold keeps a one-off warning on the active list after it was last
// raised. Such alerts have no recovery signal of their own.
const eventHold = 30 * time.Minute

// alertLogSize bounds the transitions kept for the home timeline.
const alertLogSize = 128

type healthMonitor struct {
	mu         sync.Mutex
	active     map[string]bool
	info       map[string]activeCondition
	events     map[string]recentEvent
	log        []model.AlertRecord
	seq        uint64
	checked    int64
	overloaded bool
	compact    compactGate
}

// activeCondition describes a fault while it lasts. since carries a
// monotonic reading, so clock steps do not change how long it has lasted.
type activeCondition struct {
	kind, object, level, message string
	since                        time.Time
}

type recentEvent struct {
	al          model.Alert
	first, last time.Time
}

func (h *healthMonitor) busy() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.overloaded || h.active["cpu_high"] || h.active["memory_low"]
}

func (h *healthMonitor) snapshot() (int64, []string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	codes := make([]string, 0, len(h.active))
	for code := range h.active {
		codes = append(codes, code)
	}
	slices.Sort(codes)
	return h.checked, codes
}

func (a *App) condition(code, message string, bad bool) {
	a.conditionOf(code, "", code, message, bad)
}

// conditionOf tracks one object of a family of faults: code is unique per
// object (adblock2_feed_error), kind is shared (feed_error).
func (a *App) conditionOf(kind, object, code, message string, bad bool) {
	h := &a.health
	h.mu.Lock()
	if h.active == nil {
		h.active = make(map[string]bool)
	}
	if h.info == nil {
		h.info = make(map[string]activeCondition)
	}
	changed := bad != h.active[code]
	if bad {
		h.active[code] = true
		if changed {
			h.info[code] = activeCondition{kind: kind, object: object, level: "warn", message: message, since: time.Now()}
		} else if c, ok := h.info[code]; ok {
			c.message = message
			h.info[code] = c
		}
	} else {
		delete(h.active, code)
		delete(h.info, code)
	}
	h.mu.Unlock()
	if !changed {
		return
	}
	switch code {
	case "dns_down":
		if bad {
			a.queueTrigger(code)
		} else {
			a.queueTrigger("dns_recovered")
		}
	case "cpu_high", "memory_low", "plugin_low_space":
		if bad {
			a.queueTrigger(code)
		}
	}
	al := model.Alert{Code: code, Level: "warn", Message: message, Kind: kind, Object: object}
	if !bad {
		al.Recovers = code
		al.Code = code + "_recovered"
		al.Message = "已恢复 · " + message
		al.Level = "info"
	}
	a.raiseAlert(al)
}

// noteAlert keeps what the active list and the home timeline need. It is
// called for every raised alert.
func (h *healthMonitor) noteAlert(al model.Alert, now time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()
	record := al.Kind != "" // fault or recovery of a tracked condition
	if al.Kind == "" && al.Recovers == "" && (al.Level == "warn" || al.Level == "error") {
		if h.events == nil {
			h.events = make(map[string]recentEvent)
		}
		e, held := h.events[al.Code]
		if !held || now.Sub(e.last) > eventHold {
			e.first = now
			record = true // newly active, not a repeat
		}
		e.al, e.last = al, now
		h.events[al.Code] = e
	}
	if !record {
		return
	}
	h.seq++
	h.log = append(h.log, model.AlertRecord{Seq: h.seq, Alert: al, At: now})
	if over := len(h.log) - alertLogSize; over > 0 {
		h.log = slices.Clone(h.log[over:])
	}
}

// AlertsAfter returns fault and recovery transitions after seq, oldest
// first, and the latest seq. At carries a monotonic reading.
func (a *App) AlertsAfter(seq uint64) ([]model.AlertRecord, uint64) {
	h := &a.health
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []model.AlertRecord
	for _, r := range h.log {
		if r.Seq > seq {
			out = append(out, r)
		}
	}
	return out, h.seq
}

// activeAlerts reports what has not recovered. It returns nil until the
// first health pass, so a caller can tell "not known yet" from "all well".
func (a *App) activeAlerts() []model.ActiveAlert {
	h := &a.health
	now := time.Now()
	blocked := a.dpBlocked()
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.checked == 0 {
		return nil
	}
	out := make([]model.ActiveAlert, 0, len(h.info)+len(h.events))
	for code, c := range h.info {
		if !h.active[code] {
			continue
		}
		d := now.Sub(c.since)
		out = append(out, model.ActiveAlert{Code: code, Kind: c.kind, Object: c.object, Level: c.level,
			Message: c.message, Since: now.Add(-d), ForS: int64(d / time.Second)})
	}
	for code, e := range h.events {
		// The data plane stays in bypass until restart; that is a state.
		if now.Sub(e.last) > eventHold && !(code == "iptables_unsupported" && blocked) {
			continue
		}
		d := now.Sub(e.first)
		out = append(out, model.ActiveAlert{Code: code, Kind: code, Level: e.al.Level, Message: e.al.Message,
			Since: now.Add(-d), ForS: int64(d / time.Second), Event: true})
	}
	slices.SortFunc(out, func(x, y model.ActiveAlert) int {
		if x.Kind != y.Kind {
			return strings.Compare(x.Kind, y.Kind)
		}
		return strings.Compare(x.Code, y.Code)
	})
	return out
}

func (a *App) inspectHealth() {
	c := a.store.Get()
	window := a.Live(healthWindow)
	if len(window) == healthWindow {
		var cpu float64
		lowFloor := a.memoryLowFloor()
		low := true
		for _, s := range window {
			cpu += s.CPUPercent
			low = low && s.MemAvailable > 0 && s.MemAvailable < lowFloor
		}
		available := window[len(window)-1].MemAvailable
		a.health.mu.Lock()
		a.health.overloaded = cpu > busyCPU*healthWindow || (available > 0 && available < a.heavyMemoryFloor())
		a.health.mu.Unlock()
		a.condition("cpu_high", "30 秒平均 CPU 占用超过 85%", cpu > 85*healthWindow)
		a.condition("memory_low", fmt.Sprintf("可用内存持续低于 %d MiB", lowFloor>>20), low)
	}
	if free, err := util.FreeSpace(c.Plugins.Dir); err == nil {
		a.condition("plugin_low_space", "扩展存储区可用空间过低", free < c.Plugins.FlashFloorBytes)
	}
	a.checkLocalDNS(a.localDNSNeeded(c), a.safeMode.Load(), a.dns.Running())
	for _, kind := range feedKinds {
		f := a.feedByKind(kind)
		f.statusMu.RLock()
		bad := f.status.Error != ""
		f.statusMu.RUnlock()
		a.conditionOf("feed_error", kind, kind+"_feed_error", "过滤列表更新失败", bad)
	}
	if clock := a.clockStatus(); clock.Suspect {
		a.condition("clock_unsynced", clockUnsyncedMessage, true)
	} else {
		a.condition("clock_unsynced", clockUnsyncedMessage, false)
	}
	a.trimRuntimeDaemonLog(c.RuntimeDir)
	a.health.mu.Lock()
	a.health.checked = time.Now().Unix()
	a.health.mu.Unlock()
}

const (
	daemonLogMaxBytes  int64 = 512 << 10 // rotate daemon.log on tmpfs above 512 KiB
	daemonLogKeepBytes int64 = 128 << 10 // keep last 128 KiB in daemon.log.prev
)

// trimRuntimeDaemonLog bounds <RuntimeDir>/logs/daemon.log during long uptimes
// so repeated warning logs can never fill tmpfs. Because init.sh opens the log
// with O_APPEND (>>), truncating in place resets subsequent writes to offset 0
// immediately for both new installs and OTA-upgraded routers.
func (a *App) trimRuntimeDaemonLog(runtimeDir string) {
	if runtimeDir == "" {
		return
	}
	trimDaemonLogFile(filepath.Join(runtimeDir, "logs", "daemon.log"), daemonLogMaxBytes, daemonLogKeepBytes)
}

func trimDaemonLogFile(logPath string, maxBytes, keepBytes int64) bool {
	if logPath == "" || maxBytes <= 0 {
		return false
	}
	fi, err := os.Lstat(logPath)
	if err != nil || !fi.Mode().IsRegular() || fi.Size() <= maxBytes {
		return false
	}
	if keepBytes > 0 {
		if f, err := os.Open(logPath); err == nil {
			start := fi.Size() - keepBytes
			if start < 0 {
				start = 0
			}
			if _, serr := f.Seek(start, io.SeekStart); serr == nil {
				if tail, rerr := io.ReadAll(io.LimitReader(f, keepBytes)); rerr == nil && len(tail) > 0 {
					_ = util.AtomicWriteFile(logPath+".prev", tail, 0o600)
				}
			}
			_ = f.Close()
		}
	}
	return os.Truncate(logPath, 0) == nil
}

func dnsState(needed, paused, running bool, samples, failed int) string {
	switch {
	case paused:
		return "paused"
	case !needed:
		return "off"
	case !running:
		return "down"
	case samples == 0:
		return "unknown"
	case samples >= 3 && failed == samples:
		return "failed"
	case failed > 0:
		return "errors"
	default:
		return "answered"
	}
}

func (a *App) checkLocalDNS(needed, paused, running bool) {
	if needed && !paused {
		a.condition("dns_down", "本地 DNS 监听异常", !running)
		return
	}
	// With no remaining demand there is no recovery transition.
	a.health.mu.Lock()
	delete(a.health.active, "dns_down")
	delete(a.health.info, "dns_down")
	a.health.mu.Unlock()
	b := &a.automation
	b.queueMu.Lock()
	delete(b.pending, "dns_down")
	delete(b.pending, "dns_recovered")
	b.queueMu.Unlock()
}
