package rpkghost

import (
	"fmt"
	"path/filepath"
	"strings"

	"zteplus/internal/model"
	"zteplus/internal/rpkg"
	"zteplus/internal/util"
)

// installBytes is the space an install needs on its target: the unpacked files
// plus, for a compressed entry, the archive copy that exists beside it.
func installBytes(rep *rpkg.Report, isUSB bool, blockSize int64) int64 {
	peak := rep.EstimatedDiskBytes
	if peak <= 0 {
		peak = rep.ExpandedBytes
	}
	if isUSB && blockSize != 32768 && len(rep.Files) > 0 {
		var aligned int64
		for _, f := range rep.Files {
			sz := f.Size
			if rem := sz % 32768; rem != 0 {
				sz += 32768 - rem
			}
			aligned += sz
		}
		peak = max(peak, aligned)
	}
	var xzSize int64
	if rep.Manifest.EntryMode != rpkg.EntryModeXZRuntime {
		for _, f := range rep.Files {
			if f.Path == rep.Manifest.Entry {
				return peak
			}
			if f.Path == rep.Manifest.Entry+".xz" {
				xzSize = f.Size
			}
		}
	}
	return peak + xzSize
}

// Preflight reports how an install of rep would go, without changing anything.
// Install repeats every check that can refuse a package.
func (m *Manager) Preflight(rep *rpkg.Report, size int64, storage string) []rpkg.Check {
	var out []rpkg.Check
	add := func(id string, status, message string) {
		out = append(out, rpkg.Check{ID: id, Status: status, Message: message})
	}
	man := rep.Manifest
	if err := m.guardErr(); err != nil {
		add("host", "blocked", err.Error())
	}
	switch man.Arch {
	case rpkg.ArchARMv5:
		add("arch", "blocked", "该安装包仅适用于 Lite (ARMv5) 机型")
	case "", "any":
		add("arch", "ok", "不限处理器类型")
	default:
		add("arch", "ok", "处理器类型 "+man.Arch+" 与本机一致")
	}
	switch {
	case man.MinHostVersion == "":
		add("host_version", "ok", "没有要求基座版本")
	case m.o.HostVersion == "":
		add("host_version", "unknown", "没有读到基座版本，插件要求 >= "+man.MinHostVersion)
	case !rpkg.HostVersionSatisfies(m.o.HostVersion, man.MinHostVersion):
		add("host_version", "blocked", fmt.Sprintf("插件要求基座 >= %s，当前 %s", man.MinHostVersion, m.o.HostVersion))
	default:
		add("host_version", "ok", fmt.Sprintf("基座 %s 满足要求（>= %s）", m.o.HostVersion, man.MinHostVersion))
	}
	if c := man.Console; c != nil {
		have := fmt.Sprintf("%d.%d", model.ContractMajor, model.ContractMinor)
		want := fmt.Sprintf("%d.%d", c.ContractMajor, c.MinMinor)
		switch {
		case c.ContractMajor < model.ContractMajor:
			add("contract", "warn", "界面包太旧（约定 "+want+"，基座 "+have+"），可以安装，但不能设为默认界面")
		case c.ContractMajor > model.ContractMajor || c.MinMinor > model.ContractMinor:
			add("contract", "warn", "界面需要约定 "+want+"，基座只有 "+have+"，请先升级基座，否则不能设为默认界面")
		default:
			add("contract", "ok", "界面约定 "+want+" 与基座兼容")
		}
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.checkRequirementsLocked(man.Requires); err != nil {
		add("model", "blocked", err.Error())
	} else if man.Requires != nil && (man.Requires.MinRAMMB > 0 && m.o.HostRAMMB <= 0 || len(man.Requires.Capabilities) > 0 && !m.o.HostCapabilitiesSet) {
		add("model", "unknown", "没有读到本机硬件信息，无法核对插件的硬件要求")
	} else {
		add("model", "ok", "本机硬件满足插件要求")
	}
	existing := m.plugins[man.ID]
	if existing != nil {
		old := existing.rec.Manifest.Version
		order, comparable := ComparePluginVersions(man.Version, old)
		switch {
		case comparable && order < 0:
			add("version", "warn", fmt.Sprintf("安装包 %s 比已安装的 %s 旧", man.Version, old))
		case comparable && order == 0:
			add("version", "ok", "与已安装的版本相同（"+old+"）")
		default:
			add("version", "ok", old+" → "+man.Version)
		}
	}
	if _, depErr := m.checkDependencyErrLocked(man); depErr != nil {
		add("dependency", "blocked", depErr.Error())
	}
	out = append(out, m.spaceCheckLocked(rep, size, storage, existing))
	return out
}

func (m *Manager) spaceCheckLocked(rep *rpkg.Report, size int64, storage string, existing *managedPlugin) rpkg.Check {
	c := rpkg.Check{ID: "space", Status: "blocked"}
	target := strings.ToLower(strings.TrimSpace(storage))
	if target == "" {
		target = StorageInternal
		if existing != nil {
			target = normalizeStorageLocation(existing.rec.StorageLocation)
		}
	}
	if existing != nil && normalizeStorageLocation(existing.rec.StorageLocation) != target {
		c.Message = "插件已安装在另一个存储位置，请先迁移"
		return c
	}
	isUSB := target == StorageUSB
	if !isUSB && rep.Manifest.Requires != nil && rep.Manifest.Requires.Storage == rpkg.StorageUSBRequired {
		c.Message = "这个插件必须安装到 USB 存储"
		return c
	}
	if !isUSB && (size > rpkg.MaxPackage || rep.ExpandedBytes > rpkg.MaxExpanded || rep.EstimatedDiskBytes > rpkg.MaxExpanded) {
		c.Message = rpkg.ErrTooLarge.Error()
		return c
	}
	freeFn, path, floor := m.o.Free, m.o.Root, m.o.Floor
	if isUSB {
		mount, volume, _, ok := m.usbActiveForLocked(nil)
		if !ok || volume == "" {
			c.Message = ErrUSBUnavailable.Error()
			return c
		}
		freeFn, path, floor = m.o.USBFree, mount, USBFloorBytes
	}
	free, err := freeFn(path)
	if err != nil {
		c.Status, c.Message = "unknown", "读不到剩余空间"
		return c
	}
	need := installBytes(rep, isUSB, 0)
	have := free - floor - 64*1024
	c.HaveBytes, c.NeedBytes = max(have, 0), need
	if have >= need {
		c.Status, c.Message = "ok", "空间足够"
		return c
	}
	if existing != nil {
		var live int64
		_, prev, internalPrev := m.storageBytesLocked(existing.rec)
		if isUSB {
			prev -= internalPrev // these copies are not on the USB volume
		} else {
			live = util.DirSizeBytes(filepath.Join(m.pluginRoot(existing.rec.ID), "pkg"))
		}
		if have+prev >= need {
			c.Status, c.Message = "warn", "空间紧张，会先删除这个插件的旧版备份，安装后不能退回更早的版本"
			return c
		}
		if !isUSB && have+prev+live >= need {
			c.Status, c.Message = "warn", "空间紧张，会停止插件后直接替换，安装期间插件不可用"
			if rep.Manifest.Console != nil {
				c.Message = "空间不足以保留当前界面，直接替换后只能先用救援页，直到新界面确认正常"
			}
			return c
		}
	}
	c.Message = "空间不足"
	return c
}

// ConsoleContracts lists the contract each installed console page asks for.
func (m *Manager) ConsoleContracts() map[string]rpkg.ConsoleSpec {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := map[string]rpkg.ConsoleSpec{}
	for _, p := range m.plugins {
		if c := p.rec.Manifest.Console; c != nil {
			out[p.rec.Manifest.Name] = *c
		}
	}
	return out
}

// HostRequirements lists the lowest base version each plugin accepts.
func (m *Manager) HostRequirements() map[string]string {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := map[string]string{}
	for _, p := range m.plugins {
		if v := p.rec.Manifest.MinHostVersion; v != "" {
			out[p.rec.Manifest.Name] = v
		}
	}
	return out
}
