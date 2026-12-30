// Package routertz provides the router's local timezone for both ZTEPlus builds.
package routertz

import (
	"os"
	"strconv"
	"strings"
	"time"
)

// InitLocal applies BusyBox/uClibc POSIX TZ strings (e.g. "CST-8" in
// /etc/TZ or /var/TZ) when Go's time.Local falls back to UTC on embedded Linux
// routers lacking /etc/localtime and /usr/share/zoneinfo.
func InitLocal() {
	if name, off := time.Now().Zone(); off != 0 || (name != "" && name != "UTC") {
		return
	}
	if loc, ok := resolve([]string{"/var/TZ", "/var/tmp/TZ", "/etc/TZ", "/etc/timezone"}); ok {
		time.Local = loc
	}
}

func resolve(files []string) (*time.Location, bool) {
	if tz, set := os.LookupEnv("TZ"); set {
		if tz == "" {
			return time.UTC, true
		}
		return parsePOSIXTZ(tz)
	}
	for _, p := range files {
		raw, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		if loc, ok := parsePOSIXTZ(string(raw)); ok {
			return loc, true
		}
	}
	return nil, false
}

// parsePOSIXTZ extracts the standard offset (without DST transitions) from
// POSIX TZ specs and common IANA aliases on systems without tzdata.
// Note POSIX sign convention: negative hours mean east of UTC (CST-8 = UTC+8).
func parsePOSIXTZ(raw string) (*time.Location, bool) {
	s := strings.TrimPrefix(strings.TrimSpace(raw), ":")
	if i := strings.IndexAny(s, "\r\n"); i >= 0 {
		s = strings.TrimSpace(s[:i])
	}
	if s == "" {
		return nil, false
	}
	switch s {
	case "Asia/Shanghai", "Asia/Chongqing", "Asia/Harbin",
		"Asia/Hong_Kong", "Asia/Taipei", "Asia/Macau", "Asia/Singapore":
		return time.FixedZone("CST", 8*3600), true
	case "Asia/Urumqi":
		return time.FixedZone("XJT", 6*3600), true
	case "UTC", "GMT", "Etc/UTC", "Etc/GMT":
		return time.UTC, true
	}
	var name, rest string
	if s[0] == '<' {
		end := strings.IndexByte(s, '>')
		if end <= 1 {
			return nil, false
		}
		name = s[1:end]
		rest = s[end+1:]
	} else {
		i := 0
		for i < len(s) && ((s[i] >= 'A' && s[i] <= 'Z') || (s[i] >= 'a' && s[i] <= 'z')) {
			i++
		}
		if i < 3 {
			return nil, false
		}
		name = s[:i]
		rest = s[i:]
	}
	if rest == "" {
		return nil, false
	}
	// POSIX: '-' = east of UTC (+offset), '+' or omitted = west of UTC (-offset).
	east := false
	switch rest[0] {
	case '-':
		east = true
		rest = rest[1:]
	case '+':
		rest = rest[1:]
	}
	n := 0
	for n < len(rest) && ((rest[n] >= '0' && rest[n] <= '9') || rest[n] == ':') {
		n++
	}
	if n == 0 {
		return nil, false
	}
	tail := rest[n:]
	if tail != "" {
		c := tail[0]
		if c != '<' && (c < 'A' || c > 'Z') && (c < 'a' || c > 'z') {
			return nil, false
		}
		if strings.ContainsAny(tail, " \t") {
			return nil, false
		}
	}
	parts := strings.Split(rest[:n], ":")
	if len(parts) > 3 {
		return nil, false
	}
	h, err := strconv.Atoi(parts[0])
	if err != nil || h < 0 || h > 14 {
		return nil, false
	}
	m, sec := 0, 0
	if len(parts) >= 2 {
		if m, err = strconv.Atoi(parts[1]); err != nil || m < 0 || m > 59 {
			return nil, false
		}
	}
	if len(parts) == 3 {
		if sec, err = strconv.Atoi(parts[2]); err != nil || sec < 0 || sec > 59 {
			return nil, false
		}
	}
	off := h*3600 + m*60 + sec
	if !east {
		off = -off
	}
	if off < -12*3600 || off > 14*3600 {
		return nil, false
	}
	if off == 0 {
		return time.UTC, true
	}
	return time.FixedZone(name, off), true
}
