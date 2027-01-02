package stewards

import (
	"context"
	"os"
	"sort"
	"time"

	"zteplus/internal/model"
	"zteplus/internal/wifi"
)

type station struct {
	netCounters
	rxOK, txOK bool
	signal     int
	link       float64
	mode       string
}

func stations(raw []byte) map[string]*station {
	return fromWiFiStations(wifi.ParseIwStations(raw, ""))
}

func apstatsStations(raw []byte) map[string]*station {
	return fromWiFiStations(wifi.ParseApstats(raw, ""))
}

func fromWiFiStations(in map[string]*wifi.Station) map[string]*station {
	out := make(map[string]*station, len(in))
	for mac, ws := range in {
		out[mac] = &station{
			netCounters: netCounters{Rx: ws.RxBytes, Tx: ws.TxBytes},
			rxOK:        ws.RxOK,
			txOK:        ws.TxOK,
			signal:      ws.SignalDBm,
			link:        ws.LinkMbps,
			mode:        ws.Mode,
		}
	}
	return out
}

func (m *LinkMeter) isLANPort(name string) bool {
	n, ok := ethIndex(name)
	if !ok {
		return false
	}
	if m.Switch != nil {
		return m.Switch.lan&(1<<n) != 0
	}
	return n != 0
}

type linkReading struct {
	netCounters
	iface    string
	at       time.Time
	hardware bool
	cache    portSample
}

// LinkMeter is owned by the monitoring goroutine. Invalidate the baseline on
// every missed reading, roaming event, counter reset or shared Ethernet port.
type LinkMeter struct {
	Switch     *SwitchStats
	previous   map[string]linkReading
	wifiVendor string
}

// SetWiFiVendor pins the Wi-Fi driver ("qualcomm" or "mediatek"); empty uses auto-fallback.
func (m *LinkMeter) SetWiFiVendor(vendor string) {
	m.wifiVendor = vendor
}

func (m *LinkMeter) Sample(devices []model.Device, cmd CommandRunner) {
	ports := map[string]int{}
	targetMACs := map[string][]string{}
	for _, d := range devices {
		if d.Online && !d.Internal {
			ports[d.Interface]++
			if wifi.IsWiFiIface(d.Interface) {
				targetMACs[d.Interface] = append(targetMACs[d.Interface], d.MAC)
			}
		}
	}
	var ifaces []string
	for name := range ports {
		if wifi.IsWiFiIface(name) {
			ifaces = append(ifaces, name)
		}
	}
	sort.Strings(ifaces)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	drv := wifi.NewDriver(m.wifiVendor, cmd)
	rawWiFi := drv.Stations(ctx, ifaces, targetMACs)
	parsedWiFi := make(map[string]map[string]*station, len(rawWiFi))
	for iface, stMap := range rawWiFi {
		parsedWiFi[iface] = fromWiFiStations(stMap)
	}
	m.update(devices, ports, parsedWiFi, nil, time.Now())
}

func (m *LinkMeter) update(devices []model.Device, ports map[string]int, wifiStats map[string]map[string]*station, nets map[string]netCounters, now time.Time) {
	next := map[string]linkReading{}
	for i := range devices {
		d := &devices[i]
		d.RateSource, d.RxBps, d.TxBps = "", 0, 0
		d.Signal, d.LinkMbps, d.WiFiMode = 0, 0, ""
		if !d.Online || d.Internal {
			continue
		}
		var nc netCounters
		var cacheSample portSample
		hardware := false
		source := "wifi"
		if st := wifiStats[d.Interface][d.MAC]; st != nil {
			d.Signal, d.LinkMbps, d.WiFiMode = st.signal, st.link, st.mode
			if !st.rxOK || !st.txOK {
				continue
			}
			nc = st.netCounters
		} else if m.isLANPort(d.Interface) && ports[d.Interface] == 1 {
			if m.Switch != nil && (d.IsMeshNode || d.BehindMesh || d.ConnectionType == "wifi") {
				continue
			}
			source = "port"
			if p, ok := m.Switch.cached(d.Interface, now); ok {
				cacheSample, nc, hardware = p, p.sum, true
			} else if m.Switch != nil {
				nc, hardware = m.Switch.readSample(d.Interface, now, false)
			}
			if !hardware {
				// Read netdev at most once and only for ports that need it.
				if nets == nil {
					raw, _ := os.ReadFile("/proc/net/dev")
					nets = ParseNetDev(raw)
				}
				var ok bool
				if nc, ok = nets[d.Interface]; !ok {
					continue
				}
			}
		} else {
			continue
		}
		next[d.MAC] = linkReading{nc, d.Interface, now, hardware, cacheSample}
		prev := m.previous[d.MAC]
		dt := now.Sub(prev.at).Seconds()
		if prev.iface != d.Interface || prev.hardware != hardware || prev.cache.epoch != cacheSample.epoch || dt < 1 || dt > 30 || nc.Tx < prev.Tx || nc.Rx < prev.Rx {
			continue
		}
		// AP TX is a client download. These counters also include local transfers.
		rateDt := dt
		if hardware && cacheSample.epoch != 0 {
			rateDt = cacheSample.rateSeconds(prev.cache, dt)
		}
		d.RxBps = int64(float64(nc.Tx-prev.Tx) * 8 / rateDt)
		d.TxBps = int64(float64(nc.Rx-prev.Rx) * 8 / rateDt)
		d.RateSource = source
	}
	m.previous = next
}
