package devpolicy

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"

	"zteplus/internal/util"
)

type rawJSON = json.RawMessage

// FileVersion is written into device-policy.json.
const FileVersion = 1

// MaxDevices bounds the number of stored device policies.
const MaxDevices = 128

// File is the on-flash document.  It lives next to config.json rather than
// inside it, so an older panel that does not know it never rewrites it, and
// unknown fields from a newer panel survive a downgrade-and-edit.
type File struct {
	Version int               `json:"version"`
	Devices map[string]Policy `json:"devices"`

	extra map[string]rawJSON
}

var policyKeys = map[string]bool{"schedule": true, "quota_gb": true, "quota_action": true, "rate_owned": true, "updated_at": true}

// UnmarshalJSON keeps unknown keys.
func (p *Policy) UnmarshalJSON(b []byte) error {
	type plain Policy
	var v plain
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	var all map[string]rawJSON
	if err := json.Unmarshal(b, &all); err != nil {
		return err
	}
	*p = Policy(v)
	p.extra = nil
	for k, raw := range all {
		if !policyKeys[k] {
			if p.extra == nil {
				p.extra = map[string]rawJSON{}
			}
			p.extra[k] = raw
		}
	}
	return nil
}

// MarshalJSON writes unknown keys back.
func (p Policy) MarshalJSON() ([]byte, error) {
	type plain Policy
	known, err := json.Marshal(plain(p))
	if err != nil || len(p.extra) == 0 {
		return known, err
	}
	return mergeExtra(known, p.extra)
}

// UnmarshalJSON keeps unknown top-level keys.
func (f *File) UnmarshalJSON(b []byte) error {
	type plain File
	var v plain
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	var all map[string]rawJSON
	if err := json.Unmarshal(b, &all); err != nil {
		return err
	}
	*f = File(v)
	f.extra = nil
	for k, raw := range all {
		if k != "version" && k != "devices" {
			if f.extra == nil {
				f.extra = map[string]rawJSON{}
			}
			f.extra[k] = raw
		}
	}
	return nil
}

// MarshalJSON writes unknown top-level keys back.
func (f File) MarshalJSON() ([]byte, error) {
	type plain File
	known, err := json.Marshal(plain(f))
	if err != nil || len(f.extra) == 0 {
		return known, err
	}
	return mergeExtra(known, f.extra)
}

func mergeExtra(known []byte, extra map[string]rawJSON) ([]byte, error) {
	var m map[string]rawJSON
	if err := json.Unmarshal(known, &m); err != nil {
		return nil, err
	}
	for k, v := range extra {
		if _, ok := m[k]; !ok {
			m[k] = v
		}
	}
	return json.Marshal(m)
}

// LoadFile reads path.  A missing file is an empty document.  Invalid entries
// are dropped rather than failing the whole panel.
func LoadFile(path string) (File, error) {
	f := File{Version: FileVersion, Devices: map[string]Policy{}}
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return f, nil
	}
	if err != nil {
		return f, err
	}
	var got File
	if err := json.Unmarshal(b, &got); err != nil {
		return f, fmt.Errorf("设备管控配置损坏: %w", err)
	}
	if got.Devices == nil {
		got.Devices = map[string]Policy{}
	}
	clean := make(map[string]Policy, len(got.Devices))
	for raw, p := range got.Devices {
		mac, err := util.NormalizeMAC(raw)
		if err != nil || p.Validate() != nil {
			continue
		}
		clean[mac] = p
	}
	got.Devices = clean
	if got.Version == 0 {
		got.Version = FileVersion
	}
	return got, nil
}

// SaveFile writes f atomically.
func SaveFile(path string, f File) error {
	if f.Version < FileVersion {
		f.Version = FileVersion
	}
	if f.Devices == nil {
		f.Devices = map[string]Policy{}
	}
	b, err := json.MarshalIndent(f, "", "  ")
	if err != nil {
		return err
	}
	return util.AtomicWriteFile(path, append(b, '\n'), 0o600)
}

// SortedMACs returns the device keys in order.
func (f File) SortedMACs() []string {
	out := make([]string, 0, len(f.Devices))
	for mac := range f.Devices {
		out = append(out, mac)
	}
	sort.Strings(out)
	return out
}

// Clone deep-copies the document so callers can edit it safely.
func (f File) Clone() File {
	out := File{Version: f.Version, Devices: make(map[string]Policy, len(f.Devices)), extra: f.extra}
	for k, p := range f.Devices {
		if p.Schedule != nil {
			s := *p.Schedule
			p.Schedule = &s
		}
		out.Devices[k] = p
	}
	return out
}

// Summary is a short human description of a policy, for logs and events.
func (p Policy) Summary() string {
	var parts []string
	if p.HasSchedule() {
		parts = append(parts, "定时断网 "+p.Schedule.Start+"-"+p.Schedule.End)
	}
	if p.HasQuota() {
		parts = append(parts, fmt.Sprintf("每日 %.1f GB", p.QuotaGB))
	}
	if len(parts) == 0 {
		return "无"
	}
	return strings.Join(parts, "，")
}
