package server

// Endpoints of the console that the panel had no counterpart for: speed tests,
// the firewall overview and the floor plan. See speedtest.go for the first.

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"zteplus/internal/config"
	"zteplus/internal/stocktune"
)

const (
	maxFloorplanBytes = 128 << 10
	maxSpeedRecords   = 40
)

type consoleRuntime struct {
	speedRun sync.Mutex // held during a WAN test
	fileMu   sync.Mutex // guards the files in consoleDir
}

func (s *Server) consoleDir() string {
	if s.cfg.DevMock {
		return filepath.Join(os.TempDir(), "zteplus-devmock-console")
	}
	return filepath.Join(config.DefaultDataDir, "config", "console")
}

func (s *Server) registerConsole(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/lan-speed/ping", s.authRead(handleLANPing))
	mux.HandleFunc("GET /api/v1/lan-speed/down", s.authRead(handleLANDown))
	mux.HandleFunc("POST /api/v1/lan-speed/up", s.authMutate(handleLANUp))
	mux.HandleFunc("GET /api/v1/speedtest/stream", s.authRead(s.handleWANSpeed))
	mux.HandleFunc("GET /api/v1/speed-history", s.authRead(s.handleSpeedHistory))
	mux.HandleFunc("POST /api/v1/speed-history", s.authMutate(s.handleSpeedHistoryAdd))
	mux.HandleFunc("DELETE /api/v1/speed-history", s.authMutate(s.handleSpeedHistoryDelete))
	mux.HandleFunc("GET /api/v1/dhcp", s.authRead(s.handleDHCP))
	mux.HandleFunc("POST /api/v1/dhcp/static", s.authMutate(s.handleDHCPStatic))
	mux.HandleFunc("POST /api/v1/dhcp/confirm", s.authMutate(s.handleFirewallConfirm))
	mux.HandleFunc("GET /api/v1/firewall", s.authRead(s.handleFirewall))
	mux.HandleFunc("POST /api/v1/firewall/port-forward", s.authMutate(s.handlePortForward))
	mux.HandleFunc("POST /api/v1/firewall/confirm", s.authMutate(s.handleFirewallConfirm))
	mux.HandleFunc("GET /api/v1/floorplan", s.authRead(s.handleFloorplan))
	mux.HandleFunc("PUT /api/v1/floorplan", s.authMutate(s.handleFloorplanSave))
}

// readFile returns nil for a file that does not exist yet.
func (s *Server) readConsoleFile(name string) ([]byte, error) {
	b, err := os.ReadFile(filepath.Join(s.consoleDir(), name))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	return b, err
}

func (s *Server) writeConsoleFile(name string, data []byte) error {
	dir := s.consoleDir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp := filepath.Join(dir, name+".tmp")
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, name))
}

// firewallView is what the stock firmware's own firewall is set to. A section
// that cannot be read is null and named in Errors.
type firewallView struct {
	Level    map[string]string  `json:"level"`
	DMZ      map[string]string  `json:"dmz"`
	IPv6     []stocktune.CSPRow `json:"ipv6_allow"`
	UPnP     []stocktune.CSPRow `json:"upnp"`
	Forwards any                `json:"forwards"`
	Lines    []wanAddress       `json:"lines"`
	Errors   map[string]string  `json:"errors,omitempty"`
}

// wanAddress tells whether a line has an IPv4 address the internet can reach.
// Behind carrier NAT no port forward works, whatever the router is set to.
type wanAddress struct {
	Label  string `json:"label"`
	IPv4   string `json:"ipv4"`
	Public bool   `json:"public"`
}

var carrierNAT = netip.MustParsePrefix("100.64.0.0/10")

func publicIPv4(ip netip.Addr) bool {
	return ip.Is4() && ip.IsGlobalUnicast() && !ip.IsPrivate() && !carrierNAT.Contains(ip)
}

func interfaceIPv4(name string) netip.Addr {
	ifc, err := net.InterfaceByName(name)
	if err != nil {
		return netip.Addr{}
	}
	addrs, _ := ifc.Addrs()
	for _, a := range addrs {
		if p, err := netip.ParsePrefix(a.String()); err == nil && p.Addr().Is4() {
			return p.Addr()
		}
	}
	return netip.Addr{}
}

func (s *Server) handleFirewall(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	view := firewallView{Errors: map[string]string{}}
	table := func(name string) []stocktune.CSPRow {
		rep, err := s.be.InspectStockCSP(ctx, name)
		if err != nil {
			view.Errors[name] = err.Error()
			return nil
		}
		if rep.Rows == nil {
			return []stocktune.CSPRow{}
		}
		return rep.Rows
	}
	first := func(name string) map[string]string {
		if rows := table(name); len(rows) > 0 {
			return rows[0].Fields
		}
		return nil
	}
	for _, line := range s.be.Status().WAN.Interfaces {
		if ip := interfaceIPv4(line.Iface); ip.IsValid() {
			view.Lines = append(view.Lines, wanAddress{line.Label, ip.String(), publicIPv4(ip)})
		}
	}
	view.Level = first("FWLevel")
	view.DMZ = first("FWDMZ")
	view.IPv6 = table("FWLEVELSC")
	view.UPnP = table("UPnPPortMap")
	if res, err := s.be.StockPortForward(ctx, stocktune.PortForwardRequest{Action: "list"}); err != nil {
		view.Errors["forwards"] = err.Error()
	} else {
		view.Forwards = res.Data
	}
	writeJSON(w, http.StatusOK, view)
}

// handlePortForward applies one change. The stock engine takes it back unless
// handleFirewallConfirm follows, so a change that cuts the panel off undoes itself.
func (s *Server) handlePortForward(w http.ResponseWriter, r *http.Request) {
	var req stocktune.PortForwardRequest
	if !decodeJSON(w, r, &req, 8<<10) {
		return
	}
	res, err := s.be.StockPortForward(r.Context(), req)
	if err != nil {
		writeError(w, http.StatusBadRequest, "port_forward_failed", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleFirewallConfirm(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"transaction_id"`
	}
	if !decodeJSON(w, r, &req, 4<<10) {
		return
	}
	res, err := s.be.StockTuningConfirm(r.Context(), strings.TrimSpace(req.ID))
	if err != nil {
		writeError(w, http.StatusConflict, "confirm_failed", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// The floor plan is the browser's document: {"layout":…,"pins":…}. The router
// only keeps it, so that every device shows the same one.
func (s *Server) handleFloorplan(w http.ResponseWriter, _ *http.Request) {
	s.console.fileMu.Lock()
	b, err := s.readConsoleFile("floorplan.json")
	s.console.fileMu.Unlock()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "floorplan_unreadable", err.Error())
		return
	}
	if len(b) == 0 {
		b = []byte("{}")
	}
	writeJSON(w, http.StatusOK, json.RawMessage(b))
}

func (s *Server) handleFloorplanSave(w http.ResponseWriter, r *http.Request) {
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxFloorplanBytes))
	var doc struct {
		Layout json.RawMessage `json:"layout,omitempty"`
		Pins   json.RawMessage `json:"pins,omitempty"`
	}
	if err != nil || json.Unmarshal(b, &doc) != nil {
		writeError(w, http.StatusBadRequest, "floorplan_invalid", "户型文件无效或超过 128 KB")
		return
	}
	out, err := json.Marshal(doc)
	if err == nil {
		s.console.fileMu.Lock()
		err = s.writeConsoleFile("floorplan.json", out)
		s.console.fileMu.Unlock()
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "floorplan_not_saved", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
