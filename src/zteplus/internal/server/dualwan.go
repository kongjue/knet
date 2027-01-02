package server

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"zteplus/internal/config"
	"zteplus/internal/dualwan"
	"zteplus/internal/rpkghost"
)

const (
	// dualwanPluginConfig is where the plugin replaced by the engine kept its
	// settings. rpkghost never starts that plugin (see rpkghost.BuiltinPlugin).
	dualwanPluginConfig = config.DefaultDataDir + "/plugins/rpkg-v1/" + rpkghost.BuiltinPlugin + "/data/config.json"
	dualwanSyncInterval = 15 * time.Second
	dualwanStartDelay   = 5 * time.Second
	dualwanCleanupLimit = 8 * time.Second
)

// dualwanRuntime owns the built-in dual-WAN engine. engine is nil before
// start-up and after shutdown.
type dualwanRuntime struct {
	mu      sync.Mutex
	engine  *dualwan.Engine
	handler http.Handler
	lastErr error
}

// dualwanHostDevices supplies names, addresses and ports for the device list.
func (s *Server) dualwanHostDevices() []dualwan.HostDevice {
	devices := s.be.Devices()
	out := make([]dualwan.HostDevice, 0, len(devices))
	for _, d := range devices {
		mac, ok := dualwan.NormalizeMAC(d.MAC)
		if !ok {
			continue
		}
		out = append(out, dualwan.HostDevice{
			MAC: mac, IP: d.IP, Hostname: d.Hostname, Alias: d.Alias,
			Online: d.Online, Interface: d.Interface, Vendor: d.Vendor,
		})
	}
	return out
}

func (s *Server) dualwanDirs() (dataDir, runtimeDir string) {
	if s.cfg.DevMock {
		base := filepath.Join(os.TempDir(), "knet-devmock-dualwan")
		return filepath.Join(base, "data"), filepath.Join(base, "run")
	}
	baseData := config.DefaultDataDirPath()
	baseRun := config.DefaultRuntimeDir()
	if p, ok := s.be.(interface{ Store() *config.Store }); ok && p.Store() != nil {
		cfg := p.Store().Get()
		if d := strings.TrimSpace(cfg.EffectiveDataDir()); d != "" {
			baseData = d
		}
		if r := strings.TrimSpace(cfg.RuntimeDir); r != "" {
			baseRun = r
		}
	}
	return filepath.Join(baseData, "config", "dualwan"), filepath.Join(baseRun, "dualwan")
}

// stepDualWAN starts the engine when needed and reconciles its rules.
func (s *Server) stepDualWAN(ctx context.Context) {
	rt := &s.dualwan
	rt.mu.Lock()
	defer rt.mu.Unlock()
	if rt.engine == nil {
		dataDir, runtimeDir := s.dualwanDirs()
		err := s.startDualWANLocked(dataDir, runtimeDir, dualwanPluginConfig)
		if err != nil {
			if rt.lastErr == nil || rt.lastErr.Error() != err.Error() {
				s.log.Printf("dualwan: %v", err)
			}
			rt.lastErr = err
			s.caps.dualWANFailed(err)
			return
		}
		rt.lastErr = nil
		s.log.Printf("dualwan: built-in engine active")
	}
	s.caps.dualWANRead(rt.engine.Sync(ctx).Manager.Hardware, time.Now())
}

func (s *Server) startDualWANLocked(dataDir, runtimeDir, pluginConfig string) error {
	rt := &s.dualwan
	if err := os.MkdirAll(runtimeDir, 0o700); err != nil {
		return err
	}
	if !s.cfg.DevMock {
		if err := inheritDualWANConfig(dataDir, pluginConfig); err != nil {
			return err
		}
	}
	engine, err := dualwan.NewEngine(dataDir, runtimeDir, "", s.cfg.DevMock)
	if err != nil {
		return err
	}
	host := dualwan.NewHostBridge()
	host.Devices = s.dualwanHostDevices
	rt.engine, rt.handler = engine, dualwan.NewServer(engine, host)
	return nil
}

// inheritDualWANConfig copies the replaced plugin's settings on first use. The
// plugin's own file is left untouched, so going back to it stays possible.
func inheritDualWANConfig(dataDir, pluginConfig string) error {
	if _, err := os.Stat(filepath.Join(dataDir, "config.json")); !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if _, err := os.Stat(pluginConfig); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	cfg, err := dualwan.LoadConfig(filepath.Dir(pluginConfig), "")
	if err != nil {
		return err
	}
	return dualwan.SaveConfig(dataDir, cfg)
}

// RunDualWAN keeps the built-in engine reconciled until ctx ends, then removes
// every rule it installed. Wait for it before the process exits.
func (s *Server) RunDualWAN(ctx context.Context) {
	defer s.stopDualWAN()
	timer := time.NewTimer(dualwanStartDelay)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		s.stepDualWAN(ctx)
		timer.Reset(dualwanSyncInterval)
	}
}

func (s *Server) stopDualWAN() {
	s.dualwan.mu.Lock()
	defer s.dualwan.mu.Unlock()
	if s.dualwan.engine == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), dualwanCleanupLimit)
	defer cancel()
	s.dualwan.engine.Cleanup(ctx)
	s.dualwan.engine, s.dualwan.handler = nil, nil
}

// registerDualWAN mounts dual-WAN management under /api/v1/dualwan/*.
func (s *Server) registerDualWAN(mux *http.ServeMux) {
	forward := func(w http.ResponseWriter, r *http.Request) {
		s.dualwan.mu.Lock()
		handler, lastErr := s.dualwan.handler, s.dualwan.lastErr
		s.dualwan.mu.Unlock()
		if handler == nil {
			message := "双 WAN 引擎正在启动，请稍候"
			if lastErr != nil {
				message = "双 WAN 引擎无法启动：" + lastErr.Error()
			}
			writeError(w, http.StatusServiceUnavailable, "dualwan_unavailable", message)
			return
		}
		req := r.Clone(r.Context())
		req.URL.Path = "/api/" + strings.TrimPrefix(r.URL.Path, "/api/v1/dualwan/")
		handler.ServeHTTP(w, req)
	}
	mux.HandleFunc("GET /api/v1/dualwan/health", s.authRead(forward))
	mux.HandleFunc("GET /api/v1/dualwan/state", s.authRead(forward))
	mux.HandleFunc("GET /api/v1/dualwan/diagnostics", s.authRead(forward))
	mux.HandleFunc("POST /api/v1/dualwan/config", s.authMutate(forward))
	mux.HandleFunc("POST /api/v1/dualwan/pause", s.authMutate(forward))
	mux.HandleFunc("POST /api/v1/dualwan/trial", s.authMutate(forward))
	mux.HandleFunc("POST /api/v1/dualwan/sync", s.authMutate(forward))
}
