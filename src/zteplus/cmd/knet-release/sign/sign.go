// Package sign creates single-package KNet release manifests.
package sign

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"zteplus/internal/config"
	"zteplus/internal/model"
)

type Options struct {
	Package, Product, Build, Version, URL, Notes, Key, Public string
}

type manifest struct {
	Version   string `json:"version"`
	Product   string `json:"product_version"`
	Build     string `json:"product_build"`
	Published string `json:"published_at"`
	URL       string `json:"url"`
	SHA       string `json:"sha256"`
	Size      int    `json:"size"`
	Notes     string `json:"notes,omitempty"`
	Signature string `json:"manifest_signature"`
}

// Matches app.canonicalManifestPayload with empty compatibility build and no files.
func (m manifest) payload() []byte {
	return fmt.Appendf(nil, "ZTEPLUS-MANIFEST-V1\nversion=%s\nbuild=\nproduct_version=%s\nproduct_build=%s\npublished_at=%s\nurl=%s\nsha256=%s\nsize=%d\n", m.Version, m.Product, m.Build, m.Published, m.URL, m.SHA, m.Size)
}

func readLimited(path string, max int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, max+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > max {
		return nil, fmt.Errorf("input exceeds %d bytes", max)
	}
	return b, nil
}

func Manifest(o Options) ([]byte, error) {
	if !model.ValidProductVersion(o.Product) || !model.ValidProductVersion(o.Version) || !regexp.MustCompile("^[0-9]{1,18}$").MatchString(o.Build) {
		return nil, errors.New("invalid product version, product build or compatibility version")
	}
	u, err := url.Parse(o.URL)
	if err != nil || u.Scheme != "https" || u.User != nil || !strings.Contains(u.Hostname(), ".") || u.Port() != "" && u.Port() != "443" || u.Fragment != "" || len(o.URL) > 4096 || strings.TrimSpace(o.URL) != o.URL || config.IsOfficialUpdateURL(o.URL) {
		return nil, errors.New("expected a public KNet HTTPS package URL")
	}
	if !utf8.ValidString(o.Notes) || utf8.RuneCountInString(o.Notes) > 4000 {
		return nil, errors.New("expected UTF-8 notes up to 4000 characters")
	}
	pkg, err := readLimited(o.Package, 8<<20)
	if err != nil {
		return nil, err
	}
	if !bytes.HasPrefix(pkg, []byte("\xfd7zXZ\x00\x00\x01")) {
		return nil, errors.New("expected CRC32 XZ header")
	}
	pubText, err := readLimited(o.Public, 1024)
	if err != nil {
		return nil, err
	}
	pub, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(pubText)))
	if err != nil || len(pub) != ed25519.PublicKeySize {
		return nil, errors.New("invalid release public key")
	}
	raw, err := readLimited(o.Key, 1024)
	if err != nil {
		return nil, err
	}
	defer clear(raw)
	encoded := bytes.TrimSpace(bytes.TrimPrefix(bytes.TrimSpace(raw), []byte("rpkg-v1-seed ")))
	var seed [ed25519.SeedSize]byte
	defer clear(seed[:])
	if len(encoded) != hex.EncodedLen(len(seed)) {
		return nil, errors.New("invalid Ed25519 seed file")
	}
	if _, err := hex.Decode(seed[:], encoded); err != nil {
		return nil, errors.New("invalid Ed25519 seed file")
	}
	priv := ed25519.NewKeyFromSeed(seed[:])
	defer clear(priv)
	m := manifest{Version: o.Version, Product: o.Product, Build: o.Build, Published: time.Now().UTC().Format(time.RFC3339), URL: o.URL, SHA: fmt.Sprintf("%x", sha256.Sum256(pkg)), Size: len(pkg), Notes: o.Notes}
	m.Signature = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, m.payload()))
	data, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return nil, err
	}
	data = append(data, '\n')
	if len(data) > 64<<10 {
		return nil, errors.New("manifest exceeds 64 KiB")
	}
	var wire manifest
	if err := json.Unmarshal(data, &wire); err != nil {
		return nil, err
	}
	sig, err := base64.StdEncoding.DecodeString(wire.Signature)
	if err != nil || !ed25519.Verify(pub, wire.payload(), sig) {
		return nil, errors.New("manifest verification failed, check release public key")
	}
	return data, nil
}
