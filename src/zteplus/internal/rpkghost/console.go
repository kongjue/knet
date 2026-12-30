package rpkghost

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"zteplus/internal/model"
	"zteplus/internal/rpkg"
)

// ConsolePage is a snapshot. Only files from the verified installation may be served.
type ConsolePage struct {
	ID                       string `json:"id"`
	Name                     string `json:"name"`
	Version                  string `json:"version"`
	Revision                 int64  `json:"revision"`
	Publisher                string `json:"publisher"`
	Signature                string `json:"signature"`
	Compatible               bool   `json:"compatible"`
	Message                  string `json:"message"`
	SHA256                   string `json:"-"`
	Directory                string `json:"-"`
	root, static, tree, slot string
	Confirmed                bool `json:"confirmed"`
	NeedsPassword            bool `json:"needs_password"`
	files                    map[string]string
	stamps                   map[string]fileStamp
}

type fileStamp struct{ size, modified int64 }

// Check metadata on shell navigation so a missing entry chunk cannot strand
// the browser on a blank page. Every file is still hashed when actually served.
func (p ConsolePage) checkFiles(root *os.Root, initial bool) string {
	for name := range p.files {
		if !strings.HasPrefix(name, p.static+"/") {
			continue
		}
		st, err := root.Lstat(name)
		if os.IsNotExist(err) {
			return "missing"
		}
		if err != nil || !st.Mode().IsRegular() {
			return "damaged"
		}
		stamp := fileStamp{st.Size(), st.ModTime().UnixNano()}
		if initial {
			p.stamps[name] = stamp
		} else if p.stamps[name] != stamp {
			return "damaged"
		}
	}
	return ""
}

func (m *Manager) ConsoleIDs() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	var ids []string
	for id, p := range m.plugins {
		if p.rec.Manifest.Console != nil {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	return ids
}

func (p ConsolePage) open(parts ...string) (*os.Root, error) {
	root, err := os.OpenRoot(p.root)
	if err != nil {
		return nil, err
	}
	slot := p.slot
	if slot == "" {
		slot = "pkg"
	}
	for _, name := range append([]string{p.ID, slot}, parts...) {
		next, e := OpenStorageDir(root, name, false)
		root.Close()
		if e != nil {
			return nil, e
		}
		root = next
	}
	return root, nil
}

// ConsolePage checks the installation tree once per package. Never hold the
// manager lock while hashing flash, or expose the mutable plugin record.
func (m *Manager) ConsolePage(id string) (ConsolePage, string) {
	return m.consoleVersion(id, "", false)
}
func (m *Manager) ConfirmedConsole(id, sha string) (ConsolePage, string) {
	return m.consoleVersion(id, sha, true)
}

// PreviousConsole verifies and returns the kept rollback package (pkg.prev)
// for a console UI package, without mutating flash or registry state.
func (m *Manager) PreviousConsole(id string) (ConsolePage, string) {
	if !rpkg.ValidID(id) {
		return ConsolePage{}, "missing"
	}
	m.mu.Lock()
	p := m.plugins[id]
	if p == nil {
		m.mu.Unlock()
		return ConsolePage{}, "missing"
	}
	prevSHA := p.rec.PreviousSHA
	curSHA := p.rec.PackageSHA256
	m.mu.Unlock()
	if prevSHA == "" || prevSHA == curSHA {
		return ConsolePage{}, "no_backup"
	}
	page, why := m.ConfirmedConsole(id, prevSHA)
	if why == "" && !page.Previous() {
		return ConsolePage{}, "no_backup"
	}
	if why != "" {
		return ConsolePage{}, why
	}
	// A cached descriptor is insufficient for a destructive restore. Hash the
	// entire previous slot outside the manager lock, including manifest.json.
	root, err := page.open()
	if err != nil {
		return ConsolePage{}, "missing"
	}
	defer root.Close()
	digests, err := computeDirDigestsInRoot(root, rpkg.DefaultMaxFiles, rpkg.MaxExpanded)
	if err != nil || treeChecksum(digests) != page.tree {
		return ConsolePage{}, "damaged"
	}
	_, why = page.Read("index.html")
	return page, why
}
func (m *Manager) consoleVersion(id, sha string, confirmed bool) (ConsolePage, string) {
	m.mu.Lock()
	p := m.plugins[id]
	if !rpkg.ValidID(id) || p == nil {
		m.mu.Unlock()
		return ConsolePage{}, "missing"
	}
	r := p.rec
	slot := "pkg"
	cache := &p.consoleCache
	if confirmed && r.PackageSHA256 != sha {
		if sha == "" || r.PreviousSHA != sha {
			m.mu.Unlock()
			return ConsolePage{}, "not_confirmed"
		}
		prev := *r
		if r.PrevManifest != nil {
			prev.Manifest = *r.PrevManifest
		} else if p.previousConsole == nil {
			// Older flash registries only kept the previous source and tree checksum.
			// Read the descriptor through the same confined root, then verify its tree.
			if r.ConsoleDisabled || (r.StorageLocation != "" && r.StorageLocation != StorageInternal) {
				m.mu.Unlock()
				return ConsolePage{}, "disabled"
			}
			root, err := (ConsolePage{root: m.o.Root, ID: id, slot: "pkg.prev"}).open()
			if err != nil {
				m.mu.Unlock()
				return ConsolePage{}, "missing"
			}
			data, err := ReadStorageFile(root, "manifest.json", rpkg.MaxManifestSize)
			root.Close()
			if err != nil {
				m.mu.Unlock()
				return ConsolePage{}, "damaged"
			}
			prev.Manifest, err = rpkg.ParseManifest(data)
			if err != nil {
				m.mu.Unlock()
				return ConsolePage{}, "damaged"
			}
		}
		prev.packageSource = r.PreviousSource
		prev.PackageSHA256 = r.PreviousSHA
		r = &prev
		slot = "pkg.prev"
		cache = &p.previousConsole
	}
	v := r.Manifest
	if r.ConsoleDisabled || (r.StorageLocation != "" && r.StorageLocation != StorageInternal) || v.Kind != rpkg.KindPage || v.Console == nil || v.WebUI == nil {
		m.mu.Unlock()
		return ConsolePage{}, "disabled"
	}
	if c := *cache; c != nil && c.SHA256 == r.PackageSHA256 && c.tree == r.TreeSHA256 {
		page := *c
		m.mu.Unlock()
		return page, ""
	}
	page := ConsolePage{slot: slot, ID: id, Name: v.Name, Version: v.Version, Revision: v.Revision, Publisher: r.Publisher, Signature: r.SignatureStatus, SHA256: r.PackageSHA256, root: m.o.Root, static: v.WebUI.StaticDir, tree: r.TreeSHA256, Compatible: v.Console.ContractMajor == model.ContractMajor && v.Console.MinMinor <= model.ContractMinor}
	m.mu.Unlock()
	if !page.Compatible {
		page.Message = "界面需要更新的基座，请先升级基座"
	}
	if v.ID != id || !fs.ValidPath(page.static) || page.static == "." || strings.Contains(page.static, "\\") || len(page.SHA256) != 64 || len(page.tree) != 64 || (page.Signature != rpkg.SigVerified && page.Signature != rpkg.SigSignedUnverified && page.Signature != rpkg.SigUnsigned) {
		return ConsolePage{}, "damaged"
	}
	root, err := page.open()
	if err != nil {
		return ConsolePage{}, "missing"
	}
	defer root.Close()
	page.files, err = computeDirDigestsInRoot(root, rpkg.DefaultMaxFiles, rpkg.MaxExpanded)
	if err != nil || treeChecksum(page.files) != page.tree {
		return ConsolePage{}, "damaged"
	}
	page.stamps = make(map[string]fileStamp)
	if why := page.checkFiles(root, true); why != "" {
		return ConsolePage{}, why
	}
	page.Directory = filepath.Join(m.o.Root, id, slot, page.static)
	if _, reason := page.Read("index.html"); reason != "" {
		return ConsolePage{}, reason
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.plugins[id] != p || (slot == "pkg" && p.rec.PackageSHA256 != page.SHA256) || (slot == "pkg.prev" && p.rec.PreviousSHA != page.SHA256) || p.rec.ConsoleDisabled {
		return ConsolePage{}, "disabled"
	}
	*cache = &page
	return page, ""
}

// Read hashes the same bytes that will be sent, including on cache hits.
// "unknown" distinguishes SPA routes from missing installed files.
func (p ConsolePage) Read(name string) ([]byte, string) {
	if !fs.ValidPath(name) || strings.Contains(name, "\\") {
		return nil, "unknown"
	}
	rel := p.static + "/" + name
	digest, ok := p.files[rel]
	if !ok {
		if name == "index.html" {
			return nil, "missing"
		}
		return nil, "unknown"
	}
	if name == "index.html" {
		pkg, err := p.open()
		if err != nil {
			return nil, "missing"
		}
		why := p.checkFiles(pkg, false)
		pkg.Close()
		if why != "" {
			return nil, why
		}
	}
	parts := strings.Split(rel, "/")
	root, err := p.open(parts[:len(parts)-1]...)
	if err != nil {
		return nil, "missing"
	}
	defer root.Close()
	data, err := ReadStorageFile(root, parts[len(parts)-1], rpkg.MaxExpanded)
	if os.IsNotExist(err) {
		return nil, "missing"
	}
	if err != nil || rpkg.Digest(data) != digest {
		return nil, "damaged"
	}
	if name == "index.html" && !bytes.Contains(data, []byte(fmt.Sprintf(`name="console-ui" content="%s@%s+%d"`, p.ID, p.Version, p.Revision))) {
		return nil, "damaged"
	}
	return data, ""
}

// StartupConsole holds at most one verified page while the real host waits
// for boot confirmation. Its caller serializes access and drops it on activation.
type StartupConsole struct {
	page     ConsolePage
	registry os.FileInfo
}

func (s *StartupConsole) Load(dir, id, sha string) ConsolePage {
	if !rpkg.ValidID(id) || len(sha) != 64 {
		return ConsolePage{}
	}
	if st, e := os.Lstat(dir); e != nil || !st.IsDir() {
		return ConsolePage{}
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return ConsolePage{}
	}
	defer root.Close()
	info, err := root.Lstat("registry.json")
	if err != nil || !info.Mode().IsRegular() {
		return ConsolePage{}
	}
	if old := s.registry; old != nil && s.page.root == dir && s.page.ID == id && s.page.SHA256 == sha && os.SameFile(old, info) && old.Size() == info.Size() && old.ModTime() == info.ModTime() {
		return s.page
	}
	raw, err := ReadStorageFile(root, "registry.json", 16<<20)
	var doc registryDoc
	if err != nil || json.Unmarshal(raw, &doc) != nil || doc.SchemaVersion != registrySchemaVersion {
		return ConsolePage{}
	}
	var selected *pluginRecord
	for _, rec := range doc.Plugins {
		if rec == nil || rec.ID != id {
			continue
		}
		if selected != nil || (rec.PackageSHA256 != sha && (rec.PreviousSHA != sha || (rec.PrevManifest != nil && rec.PrevManifest.NormalizeAndValidate() != nil))) || rec.Manifest.NormalizeAndValidate() != nil {
			return ConsolePage{}
		}
		selected = rec
	}
	if selected == nil {
		return ConsolePage{}
	}
	// No New/load, goroutines, plugin hooks, registry writes or USB access.
	snapshot := Manager{o: Options{Root: dir}, plugins: map[string]*managedPlugin{id: {rec: selected}}}
	page, why := snapshot.ConfirmedConsole(id, sha)
	if why != "" || !page.Compatible {
		return ConsolePage{}
	}
	s.page, s.registry = page, info
	return page
}

// ETag returns only a digest from the verified tree, never a caller-supplied path.
func (p ConsolePage) ETag(name string) string {
	if !fs.ValidPath(name) || strings.Contains(name, "\\") {
		return ""
	}
	if digest := p.files[p.static+"/"+name]; digest != "" {
		return `"` + digest + `"`
	}
	return ""
}

// Previous reports whether this snapshot comes from the retained slot.
func (p ConsolePage) Previous() bool { return p.slot == "pkg.prev" }
