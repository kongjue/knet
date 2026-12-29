package config

import (
	"errors"
	"time"
)

type QuietHours struct {
	Enabled bool   `json:"enabled"`
	Start   string `json:"start"`
	End     string `json:"end"`
}

func (q QuietHours) Validate() error {
	for _, v := range []string{q.Start, q.End} {
		if _, err := time.Parse("15:04", v); len(v) != 5 || err != nil {
			return errors.New("请按 24 小时制设置免打扰时间")
		}
	}
	if q.Start == q.End {
		return errors.New("免打扰的开始和结束时间不能相同")
	}
	return nil
}

// The router's minimal firmware may have no local time zone database.
var chinaTime = time.FixedZone("UTC+8", 8*3600)

func (q QuietHours) Active(now time.Time) bool {
	if !q.Enabled {
		return false
	}
	t := now.In(chinaTime).Format("15:04")
	if q.Start > q.End {
		return t >= q.Start || t < q.End
	}
	return t >= q.Start && t < q.End
}
