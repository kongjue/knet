package server

import (
	"context"
	"net/http"
	"sync"
	"time"

	"zteplus/internal/model"
	"zteplus/internal/util"
)

const (
	devFineStep   = 10 * time.Second
	devFineKeep   = 360 // an hour
	devCoarseStep = 5 * time.Minute
	devCoarseKeep = 288 // a day
	devMax        = 128
)

// devRing holds the mean rates of one device, one slot per step of the clock.
// Slots nobody sampled read as -1.
type devRing struct {
	step int64 // seconds
	last int64 // number of the newest slot
	sum  [][2]int64
	n    []uint16
}

func newDevRing(step time.Duration, keep int) *devRing {
	return &devRing{step: int64(step / time.Second), sum: make([][2]int64, keep), n: make([]uint16, keep)}
}

func (r *devRing) add(now time.Time, down, up int64) {
	slot := now.Unix() / r.step
	keep := int64(len(r.sum))
	if slot > r.last {
		for i := max(r.last+1, slot-keep+1); i <= slot; i++ {
			r.sum[i%keep], r.n[i%keep] = [2]int64{}, 0
		}
		r.last = slot
	} else if slot <= r.last-keep {
		return // the clock went back
	}
	i := slot % keep
	r.sum[i][0] += down
	r.sum[i][1] += up
	r.n[i]++
}

// view returns the count slots ending now, oldest first.
func (r *devRing) view(now time.Time, count int) (down, up []int64) {
	keep := int64(len(r.sum))
	end := now.Unix() / r.step
	down, up = make([]int64, count), make([]int64, count)
	for i := range count {
		slot := end - int64(count-1-i)
		down[i], up[i] = -1, -1
		if slot > r.last || slot <= r.last-keep || slot < 0 {
			continue
		}
		if n := int64(r.n[slot%keep]); n > 0 {
			s := r.sum[slot%keep]
			down[i], up[i] = s[0]/n, s[1]/n
		}
	}
	return down, up
}

type devHistory struct {
	mu   sync.Mutex
	fine map[string]*devRing
	day  map[string]*devRing
}

func (h *devHistory) sample(devices []model.Device, now time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.fine == nil {
		h.fine, h.day = map[string]*devRing{}, map[string]*devRing{}
	}
	for i := range devices {
		d := &devices[i]
		if !d.Online {
			continue
		}
		if h.fine[d.MAC] == nil {
			if len(h.fine) >= devMax {
				h.forget(now)
			}
			if len(h.fine) >= devMax {
				continue
			}
			h.fine[d.MAC] = newDevRing(devFineStep, devFineKeep)
			h.day[d.MAC] = newDevRing(devCoarseStep, devCoarseKeep)
		}
		down, up := deviceRates(d)
		h.fine[d.MAC].add(now, down, up)
		h.day[d.MAC].add(now, down, up)
	}
}

// forget drops devices that were not seen for a day.
func (h *devHistory) forget(now time.Time) {
	for mac, r := range h.day {
		if now.Unix()/r.step-r.last >= devCoarseKeep {
			delete(h.day, mac)
			delete(h.fine, mac)
		}
	}
}

// deviceRates prefers rates counted by a sub-router over the estimate.
func deviceRates(d *model.Device) (down, up int64) {
	if d.RateSource == "wifi" {
		return int64(d.RxBps), int64(d.TxBps)
	}
	return int64(d.RxBpsEst), int64(d.TxBpsEst)
}

func (s *Server) runDevHistory(ctx context.Context) {
	t := time.NewTicker(devFineStep)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-t.C:
			devices := s.be.Devices()
			s.ap.apply(devices, now)
			s.reserved.refresh(ctx, s.be, now)
			s.reserved.apply(devices)
			s.devs.sample(devices, now)
			s.recordDeviceUsage(devices, now)
			s.sampleHome(ctx, devices, now)
			if now.After(clockFloor) { // the router boots with an old date
				s.ap.remember(now)
				s.domains.feed(s.be.AdblockLogs(500), now)
			}
		}
	}
}

func (s *Server) handleDevHistory(w http.ResponseWriter, r *http.Request) {
	mac, err := util.NormalizeMAC(r.PathValue("mac"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_device", "设备地址无效")
		return
	}
	h := &s.devs
	rings, step, count := &h.fine, devFineStep, devFineKeep
	switch r.URL.Query().Get("window") {
	case "", "1h":
	case "6h":
		rings, step, count = &h.day, devCoarseStep, 72
	case "24h":
		rings, step, count = &h.day, devCoarseStep, devCoarseKeep
	default:
		writeError(w, http.StatusBadRequest, "invalid_window", "时间范围无效")
		return
	}
	now := time.Now()
	down, up := []int64{}, []int64{}
	h.mu.Lock()
	if ring := (*rings)[mac]; ring != nil {
		down, up = ring.view(now, count)
	}
	h.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{
		"end": now.Truncate(step), "step_s": int(step / time.Second), "down_bps": down, "up_bps": up,
	})
}

// handleDevPing times one echo to a device of the list, never to a given address.
func (s *Server) handleDevPing(w http.ResponseWriter, r *http.Request) {
	mac, err := util.NormalizeMAC(r.PathValue("mac"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_device", "设备地址无效")
		return
	}
	for _, d := range s.be.Devices() {
		if d.MAC != mac || d.IP == "" {
			continue
		}
		ms, ok := pingTime(r.Context(), "br0", d.IP, 7)
		writeJSON(w, http.StatusOK, map[string]any{"ms": ms, "lost": !ok})
		return
	}
	writeError(w, http.StatusNotFound, "device_not_found", "没有找到这台设备")
}
