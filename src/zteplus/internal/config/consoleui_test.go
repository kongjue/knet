package config

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestConsoleUIConfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if id, sha := s.ConsoleSelection(); id != "" || sha != "" {
		t.Fatal(id, sha)
	}
	sha := strings.Repeat("1", 64)
	if err = s.Update(func(c *Config) error { c.ConsoleID = "tiny-ui"; c.ConsoleSHA256 = sha; return nil }); err != nil {
		t.Fatal(err)
	}
	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if id, sum := again.ConsoleSelection(); id != "tiny-ui" || sum != sha {
		t.Fatal(id, sum)
	}
}
