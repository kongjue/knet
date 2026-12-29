package server

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
	"zteplus/internal/auth"
	"zteplus/internal/rpkghost"
)

type expiredConsole struct{}

func (expiredConsole) ConsoleHost() (*rpkghost.Manager, bool)   { return nil, false }
func (expiredConsole) ConsoleSelection() (string, string)       { return "", "" }
func (expiredConsole) SetConsoleSelection(string, string) error { return nil }
func TestConsoleUIExpired(t *testing.T) {
	c := consoleState{trials: map[string]consoleTrial{"browser": {ID: "tiny-ui", Token: "expired", Expires: time.Now().Unix()}}}
	r := httptest.NewRequest("GET", "/", nil)
	r.AddCookie(&http.Cookie{Name: auth.CookieName, Value: "browser"})
	if p, trial, _ := c.resolve(expiredConsole{}, r); p.ID != "" || trial != nil || len(c.trials) != 0 || c.last == nil || c.last.Reason != "not_confirmed" {
		t.Fatal(c.last)
	}
}

func TestConsoleUIPublisher(t *testing.T) {
	old := rpkghost.ConsolePage{ID: "tiny-ui", Publisher: "alice", Signature: "verified"}
	next := old
	if !needsPassword(next, rpkghost.ConsolePage{}) || needsPassword(next, old) {
		t.Fatal("first or trusted upgrade")
	}
	next.Publisher = "bob"
	if !needsPassword(next, old) {
		t.Fatal("publisher change")
	}
	for _, sig := range []string{"unsigned", "signed_unverified"} {
		next = old
		next.Signature = sig
		if !needsPassword(next, old) || !needsPassword(old, next) {
			t.Fatal(sig)
		}
	}
}
