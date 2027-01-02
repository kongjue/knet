package server

import (
	"context"
	"crypto/rand"
	"net/http"
	"sync"
	"time"
	"zteplus/internal/auth"
	"zteplus/internal/rpkg"
	"zteplus/internal/rpkghost"
	"zteplus/web"
)

type consoleBackend interface {
	ConsoleHost() (*rpkghost.Manager, bool)
	ConsoleSelection() (string, string)
	SetConsoleSelection(string, string) error
}
type consoleTrial struct {
	ID       string `json:"id"`
	Token    string `json:"token"`
	Expires  int64  `json:"expires_at"`
	sha      string
	deadline time.Time
}
type consoleFallback struct {
	awaitingTrial bool
	ID            string `json:"id"`
	Reason        string `json:"reason"`
	Message       string `json:"message"`
	At            int64  `json:"at"`
}
type consoleConfirmRecord struct {
	token    string
	id       string
	sha      string
	deadline time.Time
}
type consoleState struct {
	sync.Mutex
	now            func() time.Time
	startup        rpkghost.StartupConsole
	startupActive  bool
	confirmed      rpkghost.ConsolePage
	trials         map[string]consoleTrial
	last           *consoleFallback
	lastMCPConfirm *consoleConfirmRecord
	mcpGeneration  uint64
}

const (
	rescueCookie       = "router_rescue"
	consoleAPI         = "/api/v1/console-ui"
	mcpConsoleTrialKey = "__mcp_console_trial__"
	consoleTrialTTL    = 120 * time.Second
)

func (c *consoleState) clock() time.Time {
	if c.now != nil {
		return c.now()
	}
	return time.Now()
}

func needsPassword(p, old rpkghost.ConsolePage) bool {
	return old.ID == "" || old.Publisher == "" || old.Publisher != p.Publisher || p.Signature != rpkg.SigVerified || old.Signature != rpkg.SigVerified
}

func (s *Server) consoleRoutes(m *http.ServeMux) {
	// Without recover the rescue page would be a dead end: the console is a
	// plugin as well, so disabling them all takes it away.
	for _, op := range []string{"disable-all", "recover"} {
		m.HandleFunc("POST /api/v1/plugins/"+op, s.authMutate(func(w http.ResponseWriter, r *http.Request) {
			b, ok := s.be.(interface {
				DisableAllPlugins(context.Context) error
				RecoverPlugins(context.Context) error
			})
			if !ok {
				http.NotFound(w, r)
				return
			}
			run := b.DisableAllPlugins
			if op == "recover" {
				run = b.RecoverPlugins
			}
			if err := run(r.Context()); err != nil {
				writeError(w, 409, "disabled", err.Error())
				return
			}
			writeJSON(w, 200, map[string]bool{"disabled": op != "recover"})
		}))
	}
	m.HandleFunc("GET "+consoleAPI, s.authRead(s.consoleAPI))
	for _, op := range []string{"trial", "confirm", "reset"} {
		m.HandleFunc("POST "+consoleAPI+"/"+op, s.authMutate(s.consoleAPI))
	}
	for _, url := range []string{"/ui/rescue", "/ui/default"} {
		m.HandleFunc("GET "+url, func(w http.ResponseWriter, r *http.Request) {
			value, age := "1", 0
			if r.URL.Path == "/ui/default" {
				value, age = "", -1
			}
			http.SetCookie(w, &http.Cookie{Name: rescueCookie, Value: value, Path: "/", HttpOnly: true, Secure: r.TLS != nil, SameSite: http.SameSiteLaxMode, MaxAge: age})
			w.Header().Set("Cache-Control", "no-store")
			http.Redirect(w, r, "/", http.StatusFound)
		})
	}
}
func consoleSession(r *http.Request) string {
	if c, e := r.Cookie(auth.CookieName); e == nil && c.Value != "" && c.Value != mcpConsoleTrialKey {
		return c.Value
	}
	return ""
}

var fallbackMessages = map[string]string{
	"not_confirmed": "新界面 2 分钟内没有确认正常",
	"missing":       "界面包或文件缺失",
	"damaged":       "界面包校验失败",
	"disabled":      "界面包已停用",
	"safe_mode":     "安全模式下使用救援页",
	"incompatible":  "界面需要更新的基座，请先升级基座",
}

func (c *consoleState) record(id, reason string) {
	c.last = &consoleFallback{ID: id, Reason: reason, Message: fallbackMessages[reason], At: c.clock().Unix()}
}
func consoleCheck(m *rpkghost.Manager, safe bool, id, sha string) (rpkghost.ConsolePage, string) {
	if safe {
		return rpkghost.ConsolePage{}, "safe_mode"
	}
	if m == nil {
		return rpkghost.ConsolePage{}, "disabled"
	}
	page, why := m.ConfirmedConsole(id, sha)
	if why == "" && !page.Compatible {
		why = "incompatible"
	}
	if why == "" && page.SHA256 != sha {
		why = "not_confirmed"
	}
	return page, why
}

func startupRoot(b consoleBackend) string {
	if boot, ok := b.(interface{ ConsoleStartupRoot() string }); ok {
		return boot.ConsoleStartupRoot()
	}
	return ""
}

// Resolve from current host state on every request, including after automatic
// upgrades. No previous approval can authorize different package bytes.
func (c *consoleState) resolve(b consoleBackend, r *http.Request) (rpkghost.ConsolePage, *consoleTrial, bool) {
	m, safe := b.ConsoleHost()
	key := consoleSession(r)
	curNow := c.clock()
	if c.lastMCPConfirm != nil && !curNow.Before(c.lastMCPConfirm.deadline) {
		c.lastMCPConfirm = nil
	}
	now := curNow.Unix()
	for k, t := range c.trials {
		if t.Expires <= now || (!t.deadline.IsZero() && !curNow.Before(t.deadline)) || safe {
			why := "not_confirmed"
			if safe {
				why = "safe_mode"
			}
			c.record(t.ID, why)
			delete(c.trials, k)
		}
	}
	id, sha := b.ConsoleSelection()
	var page rpkghost.ConsolePage
	c.startupActive = false
	if m == nil && !safe {
		if root := startupRoot(b); root != "" {
			c.startupActive = true
			page = c.startup.Load(root, id, sha)
			c.confirmed = page
			if cookie, e := r.Cookie(rescueCookie); r.URL.Path != consoleAPI && e == nil && cookie.Value == "1" {
				page = rpkghost.ConsolePage{}
			}
			return page, nil, false
		}
		// Activation may have completed between the two reads.
		m, safe = b.ConsoleHost()
	}
	c.startup = rpkghost.StartupConsole{}
	if id != "" {
		p, why := consoleCheck(m, safe, id, sha)
		if why != "" {
			c.record(id, why)
			if why == "not_confirmed" {
				c.last.awaitingTrial = true
				c.last.Message = "界面包已更新，请重新试用并确认"
			}
			// Safe mode and disabled plugins are temporary: the choice comes back.
			if m != nil && !safe {
				_ = b.SetConsoleSelection("", "")
			}
		} else {
			page = p
		}
	}
	c.confirmed = page
	if cookie, e := r.Cookie(rescueCookie); e == nil && cookie.Value == "1" {
		return rpkghost.ConsolePage{}, nil, safe
	}
	if t, ok := c.trials[key]; ok {
		var p rpkghost.ConsolePage
		why := "disabled"
		if m != nil && !safe {
			p, why = m.ConsolePage(t.ID)
			if why == "" && p.SHA256 != t.sha {
				why = "not_confirmed"
			}
		}
		if why != "" {
			delete(c.trials, key)
			c.record(t.ID, why)
			return page, nil, safe
		}
		return p, &t, safe
	}
	return page, nil, safe
}

func (s *Server) consoleAPI(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	b, ok := s.be.(consoleBackend)
	if meta, embedded := web.EmbeddedConsoleMeta(); embedded {
		var safe bool
		if ok {
			_, safe = b.ConsoleHost()
		}
		switch r.URL.Path {
		case consoleAPI:
			res := map[string]any{
				"embedded": true,
				"active": map[string]any{
					"id":       meta.ID,
					"version":  meta.Version,
					"revision": meta.Revision,
					"embedded": true,
				},
				"options": []rpkghost.ConsolePage{},
			}
			if safe {
				res["last_fallback"] = &consoleFallback{
					ID:      meta.ID,
					Reason:  "safe_mode",
					Message: fallbackMessages["safe_mode"],
					At:      s.consoleUI.clock().Unix(),
				}
			}
			writeJSON(w, 200, res)
			return
		case consoleAPI + "/trial", consoleAPI + "/confirm":
			writeError(w, 409, "embedded", "管理界面已随系统内置，无需单独试用或安装界面包")
			return
		case consoleAPI + "/reset":
			if ok {
				s.consoleUI.Lock()
				_ = s.consoleUI.resetLocked(b)
				s.consoleUI.Unlock()
			}
			http.SetCookie(w, &http.Cookie{Name: rescueCookie, Value: "1", Path: "/", HttpOnly: true, Secure: r.TLS != nil, SameSite: http.SameSiteLaxMode})
			writeJSON(w, 200, map[string]any{"ok": true, "embedded": true})
			return
		}
	}
	if !ok {
		http.NotFound(w, r)
		return
	}
	var req struct {
		ID       string `json:"id"`
		Password string `json:"password"`
		Token    string `json:"token"`
	}
	if r.Method == http.MethodPost {
		if !decodeJSON(w, r, &req, 4096) {
			return
		}
		// Back up before c is locked: a finished plugin install waits for c while holding the plugin lock.
		if r.URL.Path == consoleAPI+"/trial" && !s.snapshotBefore(w, r, SnapshotBeforeConsole, req.ID) {
			return
		}

	}
	c := &s.consoleUI
	c.Lock()
	defer c.Unlock()
	key := consoleSession(r)
	page, t, safe := c.resolve(b, r)
	m, _ := b.ConsoleHost()
	switch r.URL.Path {
	case consoleAPI:
		result := c.statusLocked(m, page, safe)
		if t != nil {
			result["trial"] = t
		}
		writeJSON(w, 200, result)
		return
	case consoleAPI + "/trial":
		if safe {
			writeError(w, 409, "safe_mode", fallbackMessages["safe_mode"])
			return
		}
		if m == nil {
			if startupRoot(b) != "" {
				writeError(w, 409, "starting", "正在启动，请稍后再试")
				return
			}
			writeError(w, 409, "disabled", "界面包不可用")
			return
		}
		p, why := m.ConsolePage(req.ID)
		if why == "" && !p.Compatible {
			why = "incompatible"
		}
		if why == "" {
			_, why = p.Read("index.html")
		}
		if why != "" {
			writeError(w, 409, why, fallbackMessages[why])
			return
		}
		if needsPassword(p, c.confirmed) && (!s.passwordAllowed(w, r) || !s.verifyConsolePassword(w, r, req.Password)) {
			return
		}
		if c.trials == nil {
			c.trials = make(map[string]consoleTrial)
		}
		deadline := c.clock().Add(consoleTrialTTL)
		c.trials[key] = consoleTrial{ID: p.ID, Token: rand.Text(), Expires: deadline.Unix(), sha: p.SHA256, deadline: deadline}
		http.SetCookie(w, &http.Cookie{Name: rescueCookie, Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: r.TLS != nil})
	case consoleAPI + "/confirm":
		if t == nil || t.Token != req.Token || !c.clock().Before(t.deadline) {
			writeError(w, 409, "not_confirmed", "试用已失效")
			return
		}
		if _, why := page.Read("index.html"); why != "" {
			delete(c.trials, key)
			c.record(t.ID, why)
			writeError(w, 409, why, fallbackMessages[why])
			return
		}
		if err := b.SetConsoleSelection(t.ID, t.sha); err != nil {
			writeError(w, 500, "internal", "无法保存界面设置")
			return
		}
		c.trials = nil
		c.last = nil
		c.lastMCPConfirm = nil
	case consoleAPI + "/reset":
		if err := c.resetLocked(b); err != nil {
			writeError(w, 500, "internal", "无法保存界面设置")
			return
		}
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// statusLocked is the GET body without the trial, which belongs to one
// browser. Caller holds c and has just called resolve.
func (c *consoleState) statusLocked(m *rpkghost.Manager, page rpkghost.ConsolePage, safe bool) map[string]any {
	var active any
	if c.confirmed.ID != "" {
		active = map[string]any{"id": c.confirmed.ID, "version": c.confirmed.Version, "revision": c.confirmed.Revision}
	}
	options := []rpkghost.ConsolePage{}
	if m == nil && page.ID != "" && !page.Previous() {
		options = append(options, page)
	}
	if m != nil && !safe {
		for _, id := range m.ConsoleIDs() {
			if p, why := m.ConsolePage(id); why == "" {
				options = append(options, p)
			}
		}
	}
	for i := range options {
		p := &options[i]
		p.Confirmed = p.ID == c.confirmed.ID && p.SHA256 == c.confirmed.SHA256
		p.NeedsPassword = needsPassword(*p, c.confirmed)
	}
	result := map[string]any{"active": active, "options": options}
	if c.last != nil {
		result["last_fallback"] = c.last
	}
	return result
}

// resetLocked stops using any console package: every browser gets the
// rescue page. Caller holds c.
func (c *consoleState) resetLocked(b consoleBackend) error {
	if err := b.SetConsoleSelection("", ""); err != nil {
		return err
	}
	c.trials = nil
	c.last = nil
	c.lastMCPConfirm = nil
	return nil
}

// Revoke approval even if the package is reinstalled before the next GET.
func (s *Server) watchConsoleChanges() {
	b, ok := s.be.(interface {
		consoleBackend
		WatchConsoleChanges(func(string, string))
	})
	if !ok {
		return
	}
	c := &s.consoleUI
	b.WatchConsoleChanges(func(id, reason string) {
		c.Lock()
		defer c.Unlock()
		for k, t := range c.trials {
			if id == "" || t.ID == id {
				delete(c.trials, k)
				c.record(t.ID, reason)
			}
		}
		if c.lastMCPConfirm != nil && (id == "" || c.lastMCPConfirm.id == id) {
			c.lastMCPConfirm = nil
		}
		active, sha := b.ConsoleSelection()
		if active == "" || (id != "" && active != id) {
			return
		}
		if reason == "not_confirmed" {
			m, safe := b.ConsoleHost()
			_, reason = consoleCheck(m, safe, active, sha)
			if reason == "" {
				return
			}
		}
		c.record(active, reason)
		if reason == "not_confirmed" {
			c.last.awaitingTrial = true
			c.last.Message = "界面包已更新，请重新试用并确认"
		}
		if err := b.SetConsoleSelection("", ""); err != nil {
			s.log.Printf("clear console selection: %v", err)
		}
	})
}

func (s *Server) rollbackWithSnapshot(w http.ResponseWriter, r *http.Request) {
	if s.snapshotBefore(w, r, SnapshotBeforeUpdate, "rollback") {
		s.handleUpdateRollback(w, r)
	}
}
