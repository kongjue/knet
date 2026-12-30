package rpkghost

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"syscall"
)

// The registry rename commits a rollback. Until then the selected digest is
// still valid in pkg.prev. Tag each displaced entry with the target digest so
// startup can distinguish an unfinished move from post-commit cleanup.
func consoleOld(name, target string) string { return name + ".rollback-" + target + ".old" }

func syncConsoleDir(dir string) error {
	if runtime.GOOS == "windows" {
		return nil
	}
	f, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer f.Close()
	err = f.Sync()
	if errors.Is(err, syscall.EINVAL) || errors.Is(err, syscall.ENOTSUP) {
		return nil
	}
	return err
}

func (m *Manager) recoverConsole(rec *pluginRecord) error {
	dir := m.pluginRoot(rec.ID)
	info, err := os.Lstat(dir)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return errors.New("invalid console directory")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	exists := func(name string) (bool, error) {
		st, err := root.Lstat(name)
		if os.IsNotExist(err) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		if st.Mode()&os.ModeSymlink != 0 {
			return false, fmt.Errorf("invalid console recovery entry %s", name)
		}
		return true, nil
	}
	changed := false
	for _, target := range []string{rec.PreviousSHA, rec.PackageSHA256} {
		if !isHexSHA256(target) {
			continue
		}
		for _, name := range []string{"values.json", "config", "pkg"} {
			old := consoleOld(name, target)
			found, err := exists(old)
			if err != nil {
				return err
			}
			if !found {
				continue
			}
			live, err := exists(name)
			if err != nil {
				return err
			}
			prev, err := exists(name + ".prev")
			if err != nil {
				return err
			}
			if target == rec.PackageSHA256 {
				if !live || prev {
					return errors.New("ambiguous committed console slots")
				}
				if err := root.RemoveAll(old); err != nil {
					return err
				}
			} else {
				if live == prev {
					return errors.New("ambiguous interrupted console slots")
				}
				// Each step is restartable even if recovery itself is interrupted.
				if live {
					if err := root.Rename(name, name+".prev"); err != nil {
						return err
					}
				}
				if err := root.Rename(old, name); err != nil {
					return err
				}
			}
			changed = true
		}
	}
	if changed {
		return syncConsoleDir(dir)
	}
	return nil
}
