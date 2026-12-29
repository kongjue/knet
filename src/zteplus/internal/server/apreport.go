package server

// Sub-routers know their Wi-Fi clients, the main router only sees the cable
// they hang on. A small script on a sub-router (ap-report.sh) posts what
// its iw prints; the readings are kept in memory and joined into /devices.

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"io"
	"net/http"
	"net/netip"
	"sort"
	"strings"
	"sync"
	"time"

	"zteplus/internal/hwprofile"
	"zteplus/internal/model"
	"zteplus/internal/wifi"
)

const (
	apTokenFile    = "ap-token"
	maxAPReport    = 256 << 10
	apReportMaxAge = 30 * time.Second // the script posts every 5 s
)

type apStation struct {
	wifi.Station
	band         string
	rxBps, txBps int64 // as the client sees it: rx is its download
	ratesValid   bool
}

type apReport struct {
	mac, ip  string
	at       time.Time
	radios   []hwprofile.RadioSummary
	ssids    []apSSID
	stations map[string]apStation
}

type apSSID struct {
	Iface string `json:"iface"`
	SSID  string `json:"ssid"`
	Band  string `json:"band"`
}

type apReports struct {
	mu     sync.Mutex
	token  string
	byNode map[string]apReport // by the sub-router's MAC
	past   []apMoment          // one per five minutes, a day at most
}

func (s *Server) registerAPReport(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/ap-report", s.handleAPReport)
	mux.HandleFunc("GET /api/v1/ap-report", s.authRead(s.handleAPReportView))
}

// apToken is made on first use. It allows posting readings and nothing else.
func (s *Server) apToken() (string, error) {
	s.ap.mu.Lock()
	defer s.ap.mu.Unlock()
	if s.ap.token != "" {
		return s.ap.token, nil
	}
	b, err := s.readConsoleFile(apTokenFile)
	if err != nil {
		return "", err
	}
	token := strings.TrimSpace(string(b))
	if len(token) < 32 {
		raw := make([]byte, 24)
		if _, err := rand.Read(raw); err != nil {
			return "", err
		}
		token = hex.EncodeToString(raw)
		if err := s.writeConsoleFile(apTokenFile, []byte(token+"\n")); err != nil {
			return "", err
		}
	}
	s.ap.token = token
	return token, nil
}

func (s *Server) handleAPReport(w http.ResponseWriter, r *http.Request) {
	token, err := s.apToken()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "ap_token", err.Error())
		return
	}
	got := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if subtle.ConstantTimeCompare([]byte(got), []byte(token)) != 1 {
		writeError(w, http.StatusUnauthorized, "unauthorized", "token required")
		return
	}
	mac := ""
	from, err := netip.ParseAddrPort(r.RemoteAddr)
	if topo := s.be.Status().Mesh; err == nil && topo != nil {
		for _, n := range topo.Nodes {
			if ip, err := netip.ParseAddr(n.IP); err == nil && ip == from.Addr().Unmap() {
				mac = strings.ToLower(n.MAC)
			}
		}
	}
	if mac == "" {
		writeError(w, http.StatusForbidden, "unknown_ap", "sender is not a sub-router of this network")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxAPReport))
	if err != nil {
		writeError(w, http.StatusRequestEntityTooLarge, "too_large", err.Error())
		return
	}
	s.ap.add(mac, from.Addr().Unmap().String(), string(body), time.Now())
	w.WriteHeader(http.StatusNoContent)
}

// parseAPReport reads "@iw" (iw dev) and "@wlanN" (iw station) sections.
func parseAPReport(body string) apReport {
	rep := apReport{stations: map[string]apStation{}}
	sections := map[string]string{}
	for _, part := range strings.Split("\n"+body, "\n@")[1:] {
		name, text, _ := strings.Cut(part, "\n")
		sections[strings.TrimSpace(name)] = text
	}
	radios, bands := wifi.ParseIwDev([]byte(sections["iw"]))
	rep.radios = radios
	iface := ""
	for line := range strings.SplitSeq(sections["iw"], "\n") {
		key, value, _ := strings.Cut(strings.TrimSpace(line), " ")
		switch key {
		case "Interface":
			iface = value
		case "ssid":
			if wifi.IsWiFiIface(iface) {
				rep.ssids = append(rep.ssids, apSSID{iface, value, bands[iface]})
			}
		}
	}
	for name, text := range sections {
		if !wifi.IsWiFiIface(name) {
			continue
		}
		for mac, st := range wifi.ParseIwStations([]byte(text), name) {
			rep.stations[strings.ToLower(mac)] = apStation{Station: *st, band: bands[name]}
		}
	}
	for i := range rep.radios {
		for _, st := range rep.stations {
			if st.band == rep.radios[i].Band {
				rep.radios[i].ClientCount++
			}
		}
	}
	return rep
}

func (a *apReports) add(mac, ip, body string, now time.Time) {
	rep := parseAPReport(body)
	rep.mac, rep.ip, rep.at = mac, ip, now
	a.mu.Lock()
	defer a.mu.Unlock()
	prev := a.byNode[mac]
	dt := now.Sub(prev.at).Seconds()
	for m, st := range rep.stations {
		old, ok := prev.stations[m]
		if !ok || dt < 1 || dt > apReportMaxAge.Seconds() || old.Iface != st.Iface ||
			!st.RxOK || !st.TxOK || !old.RxOK || !old.TxOK || st.RxBytes < old.RxBytes || st.TxBytes < old.TxBytes {
			continue
		}
		st.rxBps = int64(float64(st.TxBytes-old.TxBytes) * 8 / dt)
		st.txBps = int64(float64(st.RxBytes-old.RxBytes) * 8 / dt)
		st.ratesValid = true
		rep.stations[m] = st
	}
	if a.byNode == nil {
		a.byNode = map[string]apReport{}
	}
	a.byNode[mac] = rep
}

// fresh lists the current reports, oldest first, so that for a client that
// just roamed the newest one wins.
func (a *apReports) fresh(now time.Time) []apReport {
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []apReport
	for _, rep := range a.byNode {
		if now.Sub(rep.at) <= apReportMaxAge {
			out = append(out, rep)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].at.Before(out[j].at) })
	return out
}

func (a *apReports) apply(devices []model.Device, now time.Time) {
	reports := a.fresh(now)
	for i := range devices {
		d := &devices[i]
		for _, rep := range reports {
			st, ok := rep.stations[strings.ToLower(d.MAC)]
			if !ok {
				continue
			}
			d.Online = true
			d.ConnectionType, d.PortLabel = "wifi", ""
			d.WiFiBand, d.WiFiMode = st.band, st.Mode
			d.MeshParentMAC = rep.mac
			d.Signal, d.LinkMbps = st.SignalDBm, st.LinkMbps
			d.RateSource, d.RxBps, d.TxBps = "", 0, 0
			if st.ratesValid {
				d.RateSource, d.RxBps, d.TxBps = "wifi", st.rxBps, st.txBps
			}
		}
	}
}

type apRadioMoment struct {
	MAC     string `json:"mac"`
	Band    string `json:"band"`
	Clients int    `json:"clients"`
	Signal  int    `json:"signal,omitempty"` // mean of the clients, dBm
}

type apMoment struct {
	At     int64           `json:"at"`
	Radios []apRadioMoment `json:"radios"`
}

// remember keeps how busy each radio was and how well its clients were heard.
func (a *apReports) remember(now time.Time) {
	a.mu.Lock()
	n := len(a.past)
	due := n == 0 || time.UnixMilli(a.past[n-1].At).Truncate(portBucket) != now.Truncate(portBucket)
	a.mu.Unlock()
	reports := a.fresh(now)
	if !due || len(reports) == 0 {
		return
	}
	at := apMoment{At: now.UnixMilli()}
	for _, rep := range reports {
		done := map[string]bool{}
		for _, radio := range rep.radios {
			if done[radio.Band] {
				continue
			}
			done[radio.Band] = true
			m, sum, heard := apRadioMoment{MAC: rep.mac, Band: radio.Band}, 0, 0
			for _, st := range rep.stations {
				if st.band != radio.Band {
					continue
				}
				m.Clients++
				if st.SignalDBm < 0 {
					sum += st.SignalDBm
					heard++
				}
			}
			if heard > 0 {
				m.Signal = sum / heard
			}
			at.Radios = append(at.Radios, m)
		}
	}
	a.mu.Lock()
	a.past = append(a.past, at)
	a.past = a.past[max(0, len(a.past)-portBuckets):]
	a.mu.Unlock()
}

type apView struct {
	MAC      string                   `json:"mac"`
	IP       string                   `json:"ip"`
	At       time.Time                `json:"at"`
	Radios   []hwprofile.RadioSummary `json:"radios"`
	SSIDs    []apSSID                 `json:"ssids"`
	Stations int                      `json:"stations"`
}

func (s *Server) handleAPReportView(w http.ResponseWriter, _ *http.Request) {
	out := []apView{}
	for _, rep := range s.ap.fresh(time.Now()) {
		out = append(out, apView{rep.mac, rep.ip, rep.at, rep.radios, rep.ssids, len(rep.stations)})
	}
	s.ap.mu.Lock()
	past := append([]apMoment{}, s.ap.past...)
	s.ap.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"aps": out, "history": past})
}
