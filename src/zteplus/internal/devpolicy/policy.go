// Package devpolicy holds the per-device schedule, daily quota and temporary
// lift rules of the "安全防护 / 设备管控" page.  Everything here is pure: the
// app decides who is blocked by feeding Evaluate, and the result only joins the
// existing ZTEPLUS_PAUSED MAC list.  No iptables chain is owned by this package.
package devpolicy

import (
	"errors"
	"fmt"
	"math"
	"net"
	"os"
	"strconv"
	"strings"
	"time"
)

// Device states reported to the panel.
const (
	StateNormal    = "normal"    // no restriction right now
	StateLimited   = "limited"   // only a stock rate limit applies
	StateScheduled = "scheduled" // inside a scheduled offline window
	StateQuota     = "quota"     // today's quota used up, offline until 00:00
	StateOverride  = "override"  // schedule and quota lifted for a while
	StatePaused    = "paused"    // manual pause (permanent or temporary)
)

// QuotaActionBlock is the only supported over-quota action: offline until the
// next local midnight.  Throttling is deliberately not offered: it would need
// the stock rate limiter to be rewritten by a timer.
const QuotaActionBlock = "block"

// OverrideMinutes is the fixed length of "放行 30 分钟".
const OverrideMinutes = 30

// MaxQuotaGB bounds the daily quota.
const MaxQuotaGB = 1000

// Schedule is one weekly offline window.  Days uses time.Weekday bits
// (bit 0 = Sunday … bit 6 = Saturday) and names the day the window STARTS on,
// so 22:30-07:00 on Friday ends Saturday morning.
type Schedule struct {
	Enabled bool   `json:"enabled"`
	Days    int    `json:"days"`
	Start   string `json:"start"`
	End     string `json:"end"`
}

func parseHHMM(s string) (int, bool) {
	if len(s) != 5 || s[2] != ':' {
		return 0, false
	}
	h, err1 := strconv.Atoi(s[:2])
	m, err2 := strconv.Atoi(s[3:])
	if err1 != nil || err2 != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, false
	}
	return h*60 + m, true
}

// Validate checks an enabled schedule.  A disabled one may hold anything
// parseable so the panel can keep the last times the user picked.
func (s Schedule) Validate() error {
	start, ok1 := parseHHMM(s.Start)
	end, ok2 := parseHHMM(s.End)
	if !ok1 || !ok2 {
		return errors.New("请按 24 小时制填写断网的开始和结束时间")
	}
	if !s.Enabled {
		return nil
	}
	if start == end {
		return errors.New("断网的开始和结束时间不能相同")
	}
	if s.Days <= 0 || s.Days > 0x7f {
		return errors.New("请至少选择一天")
	}
	return nil
}

// window is one concrete offline interval.
type window struct{ from, to time.Time }

// windows lists the concrete intervals that start between the day before
// `now` and a week after it, in order.
func (s Schedule) windows(now time.Time, loc *time.Location) []window {
	if !s.Enabled || s.Validate() != nil {
		return nil
	}
	start, _ := parseHHMM(s.Start)
	end, _ := parseHHMM(s.End)
	dur := end - start
	if dur <= 0 {
		dur += 24 * 60
	}
	local := now.In(loc)
	y, mo, d := local.Date()
	var out []window
	for k := -1; k <= 7; k++ {
		day := time.Date(y, mo, d+k, 0, 0, 0, 0, loc)
		if s.Days&(1<<uint(day.Weekday())) == 0 {
			continue
		}
		from := time.Date(y, mo, d+k, start/60, start%60, 0, 0, loc)
		out = append(out, window{from, from.Add(time.Duration(dur) * time.Minute)})
	}
	return out
}

// activeAt reports whether now falls in a window, and when it ends.  Windows
// that touch are merged so the reported end is when access really returns.
func (s Schedule) activeAt(now time.Time, loc *time.Location) (bool, time.Time) {
	ws := s.windows(now, loc)
	for i, w := range ws {
		if now.Before(w.from) || !now.Before(w.to) {
			continue
		}
		end := w.to
		for _, n := range ws[i+1:] {
			if n.from.After(end) {
				break
			}
			if n.to.After(end) {
				end = n.to
			}
		}
		return true, end
	}
	return false, time.Time{}
}

// nextStart returns the start of the next window after now (zero if none).
func (s Schedule) nextStart(now time.Time, loc *time.Location) time.Time {
	for _, w := range s.windows(now, loc) {
		if w.from.After(now) {
			return w.from
		}
	}
	return time.Time{}
}

// Policy is what the panel stores for one device.
type Policy struct {
	Schedule    *Schedule `json:"schedule,omitempty"`
	QuotaGB     float64   `json:"quota_gb,omitempty"`
	QuotaAction string    `json:"quota_action,omitempty"`
	// RateOwned marks a stock per-MAC rate rule created or taken over from
	// this panel.  Clearing the policy only deletes owned rules.
	RateOwned bool  `json:"rate_owned,omitempty"`
	UpdatedAt int64 `json:"updated_at,omitempty"`

	// extra keeps fields written by a newer panel so a downgrade followed by
	// an edit does not drop them.
	extra map[string]rawJSON
}

// HasSchedule reports whether an enabled schedule is stored.
func (p Policy) HasSchedule() bool { return p.Schedule != nil && p.Schedule.Enabled }

// HasQuota reports whether a daily quota is stored.
func (p Policy) HasQuota() bool { return p.QuotaGB > 0 }

// Restricts reports whether the policy can take a device offline, which is
// what "放行 30 分钟" lifts.
func (p Policy) Restricts() bool { return p.HasSchedule() || p.HasQuota() }

// Empty reports whether nothing worth keeping is left.
func (p Policy) Empty() bool {
	return p.Schedule == nil && p.QuotaGB == 0 && !p.RateOwned && len(p.extra) == 0
}

// QuotaBytes converts the decimal-GB quota to bytes.
func (p Policy) QuotaBytes() int64 { return int64(math.Round(p.QuotaGB * 1e9)) }

// Validate checks the user-editable parts.
func (p Policy) Validate() error {
	if p.Schedule != nil {
		if err := p.Schedule.Validate(); err != nil {
			return err
		}
	}
	if math.IsNaN(p.QuotaGB) || math.IsInf(p.QuotaGB, 0) || p.QuotaGB < 0 || p.QuotaGB > MaxQuotaGB {
		return fmt.Errorf("每日流量配额需在 0 到 %d GB 之间", MaxQuotaGB)
	}
	if p.QuotaGB > 0 && p.QuotaGB < 0.1 {
		return errors.New("每日流量配额至少 0.1 GB")
	}
	if p.QuotaGB > 0 && p.QuotaAction != "" && p.QuotaAction != QuotaActionBlock {
		return errors.New("超额后只支持断网到次日 0 点")
	}
	return nil
}

// Input is everything Evaluate needs for one device.
type Input struct {
	Now     time.Time
	Loc     *time.Location
	ClockOK bool

	ManualPaused   bool      // permanent pause from the device page
	TempPauseUntil time.Time // temporary pause from the device page

	Policy        Policy
	UsageBytes    int64
	UsageKnown    bool
	OverrideUntil time.Time
	RateLimited   bool // a stock rate rule exists for the device
}

// Verdict is the outcome for one device.
type Verdict struct {
	Block  bool      `json:"block"`
	State  string    `json:"state"`
	Reason string    `json:"reason"`
	Next   time.Time `json:"-"`
	// ByPolicy is true when this package (schedule or quota) is what blocks.
	ByPolicy bool `json:"-"`
}

// NextLocalMidnight returns the next 00:00 in loc strictly after now.
func NextLocalMidnight(now time.Time, loc *time.Location) time.Time {
	l := now.In(loc)
	y, m, d := l.Date()
	return time.Date(y, m, d+1, 0, 0, 0, 0, loc)
}

func hhmm(t time.Time, loc *time.Location) string { return t.In(loc).Format("15:04") }

// Evaluate applies the fixed priority:
//
//  1. manual pause (permanent, then temporary) — never lifted by an override
//  2. an active "放行 30 分钟" lifts schedule and quota
//  3. scheduled offline window
//  4. today's quota used up
//  5. stock rate limit (informational only, enforced by the firmware)
//
// Schedule and quota need a trusted clock; without one they are skipped and
// the reason says so instead of guessing.
func Evaluate(in Input) Verdict {
	loc := in.Loc
	if loc == nil {
		loc = time.UTC
	}
	now := in.Now
	if in.ManualPaused {
		return Verdict{Block: true, State: StatePaused, Reason: "已在设备页暂停上网"}
	}
	if !in.TempPauseUntil.IsZero() && now.Before(in.TempPauseUntil) {
		return Verdict{Block: true, State: StatePaused, Reason: "临时暂停上网，" + hhmm(in.TempPauseUntil, loc) + " 恢复", Next: in.TempPauseUntil}
	}
	p := in.Policy
	idle := func(reason string, next time.Time) Verdict {
		if in.RateLimited {
			if reason == "" {
				reason = "原厂限速生效中"
			}
			return Verdict{State: StateLimited, Reason: reason, Next: next}
		}
		return Verdict{State: StateNormal, Reason: reason, Next: next}
	}
	if !p.Restricts() {
		return idle("", time.Time{})
	}
	if !in.ClockOK {
		return idle("路由器时间还没校准，定时断网和流量配额暂不执行", time.Time{})
	}
	if !in.OverrideUntil.IsZero() && now.Before(in.OverrideUntil) {
		return Verdict{State: StateOverride, Reason: "已放行到 " + hhmm(in.OverrideUntil, loc) + "，之后恢复限制", Next: in.OverrideUntil}
	}
	schedOn, schedEnd := false, time.Time{}
	if p.HasSchedule() {
		schedOn, schedEnd = p.Schedule.activeAt(now, loc)
	}
	quotaOn := p.HasQuota() && in.UsageKnown && in.UsageBytes >= p.QuotaBytes()
	midnight := NextLocalMidnight(now, loc)
	switch {
	case schedOn && quotaOn:
		end := schedEnd
		if midnight.After(end) {
			end = midnight
		}
		return Verdict{Block: true, ByPolicy: true, State: StateScheduled, Reason: "定时断网中，今日流量也已用完，" + hhmm(end, loc) + " 恢复", Next: end}
	case schedOn:
		return Verdict{Block: true, ByPolicy: true, State: StateScheduled, Reason: "定时断网中，" + hhmm(schedEnd, loc) + " 恢复", Next: schedEnd}
	case quotaOn:
		return Verdict{Block: true, ByPolicy: true, State: StateQuota, Reason: "今日流量已用完，次日 0 点恢复", Next: midnight}
	}
	var next time.Time
	if p.HasSchedule() {
		next = p.Schedule.nextStart(now, loc)
	}
	reason := ""
	if p.HasQuota() && !in.UsageKnown {
		reason = "今日用量未知，配额暂不拦截"
	}
	return idle(reason, next)
}

// IsRandomMAC reports a locally administered unicast address (a phone's
// "private Wi-Fi address").  Rules keyed by it stop matching after a change.
func IsRandomMAC(mac string) bool {
	hw, err := net.ParseMAC(strings.TrimSpace(mac))
	if err != nil || len(hw) == 0 {
		return false
	}
	return hw[0]&0x02 != 0 && hw[0]&0x01 == 0
}

// Location returns the router's local time zone.  The firmware usually ships
// without a zone database, so a POSIX TZ string ("CST-8") from the
// environment or /etc/TZ is honoured, and UTC+8 is the fallback — the same
// assumption the quiet-hours setting makes.
func Location() (*time.Location, string) {
	if tz := strings.TrimSpace(os.Getenv("TZ")); tz != "" {
		if loc, label, ok := parsePosixTZ(tz); ok {
			return loc, label
		}
	}
	if b, err := os.ReadFile("/etc/TZ"); err == nil {
		if loc, label, ok := parsePosixTZ(strings.TrimSpace(string(b))); ok {
			return loc, label
		}
	}
	return time.FixedZone("UTC+8", 8*3600), "UTC+8"
}

// parsePosixTZ understands the "NAME[+-]H[:MM]" prefix of a POSIX TZ value.
// Daylight-saving rules are ignored; none of the target markets use them.
func parsePosixTZ(s string) (*time.Location, string, bool) {
	i := 0
	for i < len(s) && (s[i] >= 'A' && s[i] <= 'Z' || s[i] >= 'a' && s[i] <= 'z') {
		i++
	}
	if i < 3 || i >= len(s) {
		return nil, "", false
	}
	rest := s[i:]
	sign := 1
	if rest[0] == '+' || rest[0] == '-' {
		if rest[0] == '-' {
			sign = -1
		}
		rest = rest[1:]
	}
	j := 0
	for j < len(rest) && (rest[j] >= '0' && rest[j] <= '9' || rest[j] == ':') {
		j++
	}
	num := rest[:j]
	if num == "" {
		return nil, "", false
	}
	hs, ms, _ := strings.Cut(num, ":")
	h, err := strconv.Atoi(hs)
	if err != nil || h > 14 {
		return nil, "", false
	}
	m := 0
	if ms != "" {
		if m, err = strconv.Atoi(ms); err != nil || m > 59 {
			return nil, "", false
		}
	}
	// POSIX offsets are west-positive: CST-8 is UTC+8.
	off := -sign * (h*3600 + m*60)
	label := "UTC"
	if off != 0 {
		label = fmt.Sprintf("UTC%+d", off/3600)
		if off%3600 != 0 {
			label += fmt.Sprintf(":%02d", abs(off%3600)/60)
		}
	}
	return time.FixedZone(label, off), label, true
}

func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}
