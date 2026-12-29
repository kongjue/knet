package model

import (
	"bytes"
	"os"
	"testing"
)

// The server tests run as a bare binary on the router, so they embed a copy of
// the contract example. This keeps the copy honest wherever the repository is.
func TestCapabilityExampleCopy(t *testing.T) {
	want, err := os.ReadFile("../../../../docs/console-contract/capabilities.example.json")
	if err != nil {
		t.Skip("documentation is not here: ", err)
	}
	got, err := os.ReadFile("../server/testdata/capabilities.example.json")
	if err != nil {
		t.Fatal(err)
	}
	lf := func(b []byte) []byte { return bytes.ReplaceAll(b, []byte("\r\n"), []byte("\n")) }
	if !bytes.Equal(lf(want), lf(got)) {
		t.Fatal("internal/server/testdata/capabilities.example.json differs from docs/console-contract")
	}
}
