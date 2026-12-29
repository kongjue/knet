package server

// The address ledger: what the stock DHCP server handed out and which
// addresses are reserved. Reservations are written by the stock engine, which
// takes a change back unless firewall/confirm follows.

import (
	"context"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"zteplus/internal/model"
	"zteplus/internal/stocktune"
)

type dhcpPool struct {
	Start    string `json:"start"`
	End      string `json:"end"`
	LeaseSec int64  `json:"lease_s,omitempty"`
}

type dhcpLease struct {
	MAC     string `json:"mac"`
	IP      string `json:"ip"`
	Name    string `json:"name,omitempty"`
	Port    string `json:"port,omitempty"`
	Expires int64  `json:"expires,omitempty"` // unix ms; absent: never
}

type dhcpStatic struct {
	MAC     string `json:"mac"`
	IP      string `json:"ip"`
	Name    string `json:"name,omitempty"`
	Enabled bool   `json:"enabled"`
}

type dhcpView struct {
	Pools   []dhcpPool        `json:"pools"`
	Leases  []dhcpLease       `json:"leases"`
	Statics []dhcpStatic      `json:"statics"`
	Errors  map[string]string `json:"errors,omitempty"`
}

func buildDHCP(read func(table string) ([]stocktune.CSPRow, error), uptime float64, now time.Time) dhcpView {
	v := dhcpView{Pools: []dhcpPool{}, Leases: []dhcpLease{}, Statics: []dhcpStatic{}, Errors: map[string]string{}}
	rows := func(table string) []stocktune.CSPRow {
		out, err := read(table)
		if err != nil {
			v.Errors[table] = err.Error()
		}
		return out
	}
	for _, r := range rows("DHCP4sPool") {
		if f := r.Fields; f["Enable"] == "1" && f["MinAddress"] != "" {
			lease, _ := strconv.ParseInt(f["LeaseTime"], 10, 64)
			v.Pools = append(v.Pools, dhcpPool{f["MinAddress"], f["MaxAddress"], lease})
		}
	}
	for _, r := range rows("DHCP4sStaticAddr") {
		f := r.Fields
		v.Statics = append(v.Statics, dhcpStatic{strings.ToLower(f["Chaddr"]), f["Yiaddr"], f["Alias"], f["Enable"] == "1"})
	}
	for _, r := range rows("DHCPSHostInfo") {
		f := r.Fields
		l := dhcpLease{MAC: strings.ToLower(f["MacAddr"]), IP: f["IpAddr"], Name: f["HostName"], Port: f["PhyPortAliasName"]}
		// Counted in seconds since the router started; all ones: no end.
		if end, err := strconv.ParseInt(f["ExpiredTime"], 10, 64); err == nil && end < 1<<32-1 && uptime > 0 {
			l.Expires = now.Add(time.Duration(float64(end)-uptime) * time.Second).UnixMilli()
		}
		v.Leases = append(v.Leases, l)
	}
	return v
}

func (s *Server) handleDHCP(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	raw, _ := os.ReadFile("/proc/uptime")
	first, _, _ := strings.Cut(string(raw), " ")
	uptime, _ := strconv.ParseFloat(first, 64)
	writeJSON(w, http.StatusOK, buildDHCP(func(table string) ([]stocktune.CSPRow, error) {
		rep, err := s.be.InspectStockCSP(ctx, table)
		return rep.Rows, err
	}, uptime, time.Now()))
}

func (s *Server) handleDHCPStatic(w http.ResponseWriter, r *http.Request) {
	var req stocktune.DHCPLeaseRequest
	if !decodeJSON(w, r, &req, 4<<10) {
		return
	}
	res, err := s.be.StockDHCPLeases(r.Context(), req)
	if err != nil {
		writeError(w, http.StatusBadRequest, "dhcp_failed", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// reservedNames are the names given in the stock page for address reservations.
// They stand in for devices that tell no name themselves.
type reservedNames struct {
	mu    sync.Mutex
	at    time.Time
	byMAC map[string]string
}

func (n *reservedNames) refresh(ctx context.Context, be Backend, now time.Time) {
	n.mu.Lock()
	due := now.Sub(n.at) >= 10*time.Minute || now.Before(n.at)
	if due {
		n.at = now
	}
	n.mu.Unlock()
	if !due {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	rep, err := be.InspectStockCSP(ctx, "DHCP4sStaticAddr")
	if err != nil {
		return
	}
	names := map[string]string{}
	for _, r := range rep.Rows {
		if name := strings.TrimSpace(r.Fields["Alias"]); name != "" && !strings.HasPrefix(name, "zteplus-") {
			names[strings.ToLower(r.Fields["Chaddr"])] = name
		}
	}
	n.mu.Lock()
	n.byMAC = names
	n.mu.Unlock()
}

func (n *reservedNames) apply(devices []model.Device) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for i := range devices {
		if d := &devices[i]; d.Alias == "" && (d.Hostname == "" || d.Hostname == d.IP) {
			if name := n.byMAC[strings.ToLower(d.MAC)]; name != "" {
				d.Hostname = name
			}
		}
	}
}
