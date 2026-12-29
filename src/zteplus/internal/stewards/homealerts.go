package stewards

import (
	"context"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"zteplus/internal/config"
	"zteplus/internal/model"
	"zteplus/internal/nethistory"
	"zteplus/internal/util"
)

// HomeAlerts has one owner (the timeline sampler). Only the provider call
// runs asynchronously. Never replay events read from disk.
type HomeAlerts struct {
	center   *Center
	known    map[string]bool
	state    AlertState
	watching bool
	outages  map[string]*outage
	pending  []notice
	overflow int
	finished chan *homeBatch
	retries  []*homeBatch
}

// AlertState rides along in the existing readings snapshots.
type AlertState struct {
	Known              []string
	Sent               []time.Time
	HotSince, LastTemp time.Time
	HotSent            bool
}

type AlertDevice struct {
	MAC  string `json:"mac"` // local API only
	Name string `json:"name"`
}

type outage struct {
	since      time.Time
	name, kind string
	reported   bool
}

type notice struct {
	kind, key, text string
	deferable, down bool
	device          AlertDevice
}

type homeBatch struct {
	event     model.Event
	devices   []AlertDevice
	delivered map[string]bool
	items     []notice
	attempts  int
	after     time.Time
}

const knownLimit = 1024

func NewHomeAlerts(c *Center) *HomeAlerts {
	return &HomeAlerts{center: c, known: map[string]bool{}, outages: map[string]*outage{}}
}

func (a *HomeAlerts) Snapshot() AlertState {
	s := a.state
	s.Known = slices.Clone(s.Known)
	s.Sent = slices.Clone(s.Sent)
	return s
}

func (a *HomeAlerts) Restore(s AlertState) {
	for _, mac := range s.Known {
		a.Remember(mac)
	}
	a.state.Sent = slices.Clone(s.Sent[max(0, len(s.Sent)-60):])
	a.state.HotSince, a.state.LastTemp, a.state.HotSent = s.HotSince, s.LastTemp, s.HotSent
}

// Remember is also used while establishing the baseline, including devices
// which are currently offline. A new MAC is retained even with alerts off.
func (a *HomeAlerts) Remember(raw string) string {
	if raw == "" || a.known[raw] {
		return ""
	}
	mac, err := util.NormalizeMAC(raw)
	if err != nil || a.known[mac] {
		return ""
	}
	if len(a.state.Known) >= knownLimit {
		delete(a.known, a.state.Known[0])
		a.state.Known = a.state.Known[1:]
	}
	a.state.Known = append(a.state.Known, mac)
	a.known[mac] = true
	return mac
}

// The timeline uses an IP as a fallback name. Also reject addresses embedded
// in hostnames, URLs, long identifiers and markup before forwarding a name.
var unsafeName = regexp.MustCompile("(?i)[^\\p{L}\\p{N} _().-]|[0-9a-f]{12}|([0-9a-f]{2}[-.]){5}[0-9a-f]{2}|([0-9a-f]{4}[.]){2}[0-9a-f]{4}|[0-9]+([.-][0-9]+){3}|[a-z0-9]{24}")

func alertName(name, fallback string) string {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 32 || unsafeName.MatchString(name) {
		return fallback
	}
	return name
}

func (a *HomeAlerts) add(n notice) {
	if len(a.pending) < 64 {
		a.pending = append(a.pending, n)
	} else {
		a.overflow++
	}
}

func (a *HomeAlerts) device(e nethistory.Event) {
	mac := a.Remember(e.MAC)
	if mac == "" || !a.watching {
		return
	}
	name := alertName(e.Name, "新设备")
	kind := ""
	if e.Band == "wired" {
		kind = "有线"
	} else if e.Band != "" {
		kind = "无线"
	}
	text := name + " 首次" + kind + "接入"
	first, _ := strconv.ParseUint(mac[:2], 16, 8)
	if first&2 != 0 {
		text += "，可能是手机的私有地址"
	}
	a.add(notice{kind: "new_device", text: text, device: AlertDevice{mac, name}})
}

func delay(kind string) time.Duration {
	if kind == "mesh" {
		return 3 * time.Minute
	}
	return time.Minute
}

func (a *HomeAlerts) change(e nethistory.Event) {
	key, kind, name := "line:"+e.Line, "wan", alertName(e.Name, "宽带")
	if e.Kind == "ap_offline" || e.Kind == "ap_online" {
		key, kind, name = "ap:"+e.AP, "mesh", alertName(e.APName, "子路由")
	}
	at := time.UnixMilli(e.TS)
	switch e.Kind {
	case "wan_down", "wan_cut", "ap_offline":
		// A reachability failure can be followed by loss of the physical link.
		if a.outages[key] == nil && len(a.outages) < 64 {
			a.outages[key] = &outage{since: at, name: name, kind: kind}
		}
	case "wan_up", "wan_reach", "ap_online":
		o := a.outages[key]
		if o == nil {
			return
		}
		delete(a.outages, key)
		// Replace a withheld down message with the complete incident.
		a.pending = slices.DeleteFunc(a.pending, func(n notice) bool { return n.key == key && n.down })
		d := at.Sub(o.since)
		if d >= delay(kind) {
			text := fmt.Sprintf("%s 已恢复，中断 %d 分 %d 秒", o.name, int(d/time.Minute), int(d/time.Second)%60)
			a.add(notice{kind: kind, key: key, text: text, deferable: true})
		}
	}
}

func (a *HomeAlerts) temperature(at time.Time, c float64, now time.Time) {
	s := &a.state
	if at.IsZero() || at.After(now) || now.Sub(at) > 6*time.Minute || !at.After(s.LastTemp) {
		return
	}
	if at.Sub(s.LastTemp) > 6*time.Minute || c < 85 {
		s.HotSince, s.HotSent = time.Time{}, false
	}
	s.LastTemp = at
	if c < 85 {
		return
	}
	if s.HotSince.IsZero() {
		s.HotSince = at
	}
	if !s.HotSent && at.Sub(s.HotSince) >= 10*time.Minute {
		a.add(notice{kind: "high_temp", text: fmt.Sprintf("路由器已持续高温 10 分钟，当前 %.0f°C，请检查通风", c)})
		s.HotSent = true
	}
}

func reachable(l nethistory.Line) bool { return l.Up && (l.Reach == nil || *l.Reach) }

func recovering(key string, sample nethistory.Sample) bool {
	for _, l := range sample.Lines {
		if key == "line:"+l.ID {
			return reachable(l)
		}
	}
	for _, n := range sample.Nodes {
		if key == "ap:"+n.MAC {
			return n.Online
		}
	}
	return false
}

// Observe consumes only new events. The current sample guards the exact
// threshold while the tracker is still debouncing a recovery.
func (a *HomeAlerts) Observe(ctx context.Context, now time.Time, valid bool, sample nethistory.Sample, events []nethistory.Event, tempAt time.Time, temp float64) {
	cfg := a.center.Config()
	active := cfg.PushPlus.Enabled || cfg.ServerChan.Enabled || cfg.WeCom.Enabled || cfg.Bark.Enabled || cfg.Telegram.Enabled || cfg.Webhook.Enabled
	enabled := active && cfg.Preferences["new_device"]
	if !enabled {
		a.watching = false
	}
	if !a.watching {
		for _, d := range sample.Devices {
			a.Remember(d.MAC)
		}
	}
	for _, e := range events {
		switch e.Kind {
		case "online":
			a.device(e)
		case "wan_ip":
			if cfg.Preferences["wan_ip"] {
				a.add(notice{kind: "wan_ip", text: alertName(e.Name, "宽带") + " 的公网地址变了"})
			}
		case "wan_down", "wan_up", "wan_cut", "wan_reach", "ap_offline", "ap_online":
			a.change(e)
		}
	}
	a.watching = enabled
	if !active {
		clear(a.outages)
		a.pending, a.retries, a.finished, a.overflow = nil, nil, nil, 0
		return
	}
	if !valid {
		return
	}
	if cfg.Preferences["high_temp"] {
		a.temperature(tempAt, temp, now)
	}
	a.pending = slices.DeleteFunc(a.pending, func(n notice) bool { return !cfg.Preferences[n.kind] })
	if len(a.pending) == 0 {
		a.overflow = 0
	}
	for key, o := range a.outages {
		if !cfg.Preferences[o.kind] {
			delete(a.outages, key)
			continue
		}
		if !o.reported && now.Sub(o.since) >= delay(o.kind) && !recovering(key, sample) {
			o.reported = true
			a.add(notice{kind: o.kind, key: key, text: fmt.Sprintf("%s 已断开 %d 分钟", o.name, int(now.Sub(o.since)/time.Minute)), deferable: o.kind == "mesh", down: true})
		}
	}
	// While the first line comes back, wait for confirmation by the
	// timeline. Otherwise we could send a stale failure just before recovery.
	online := len(sample.Lines) == 0 || slices.ContainsFunc(sample.Lines, func(l nethistory.Line) bool { return reachable(l) && a.outages["line:"+l.ID] == nil })
	if online {
		a.dispatch(ctx, now, cfg)
	}
}

func (a *HomeAlerts) dispatch(ctx context.Context, now time.Time, cfg config.NotificationConfig) {
	if a.finished != nil {
		select {
		case retry := <-a.finished:
			a.finished = nil
			if retry != nil {
				a.retries = append(a.retries, retry)
			}
		default:
			return
		}
	}
	quiet := cfg.QuietHours.Active(now)
	// A recovery retry waiting for morning must not block urgent alerts.
	a.retries = slices.DeleteFunc(a.retries, func(b *homeBatch) bool {
		return slices.ContainsFunc(b.items, func(n notice) bool { return !cfg.Preferences[n.kind] || n.down && a.outages[n.key] == nil })
	})
	for i, b := range a.retries {
		if now.Before(b.after) || quiet && slices.ContainsFunc(b.items, func(n notice) bool { return n.deferable }) {
			continue
		}
		a.retries = slices.Delete(a.retries, i, i+1)
		a.send(ctx, b)
		return
	}
	if len(a.retries) >= 4 || len(a.pending) == 0 {
		return
	}
	a.state.Sent = slices.DeleteFunc(a.state.Sent, func(t time.Time) bool { return now.Sub(t) >= time.Hour })
	if len(a.state.Sent) >= cfg.HourlyLimit {
		return
	}
	var ready []notice
	a.pending = slices.DeleteFunc(a.pending, func(n notice) bool {
		if quiet && n.deferable {
			return false
		}
		ready = append(ready, n)
		return true
	})
	if len(ready) == 0 {
		return
	}
	b := &homeBatch{items: ready, delivered: map[string]bool{}}
	var lines []string
	kind := ready[0].kind
	for i, n := range ready {
		if n.kind != kind {
			kind = "home_summary"
		}
		if i < 6 {
			lines = append(lines, n.text)
		}
		if n.device.MAC != "" {
			b.devices = append(b.devices, n.device)
		}
	}
	if extra := len(ready) - len(lines) + a.overflow; extra > 0 {
		lines = append(lines, fmt.Sprintf("另有 %d 条提醒", extra))
	}
	a.overflow = 0
	b.event = model.Event{Type: kind, Title: "家庭网络提醒", Message: strings.Join(lines, "\n"), Time: now}
	a.state.Sent = append(a.state.Sent, now)
	a.send(ctx, b)
}

func (a *HomeAlerts) send(ctx context.Context, b *homeBatch) {
	done := make(chan *homeBatch, 1)
	a.finished = done
	go func() {
		b.attempts++
		if err := a.center.notify(ctx, b.event, b); err != nil && b.attempts < notifyMaxFailRetries {
			b.after = a.center.now().Add(notifyBaseRetryBackoff << (b.attempts - 1))
			done <- b
			return
		}
		done <- nil
	}()
}
