package app

import (
	"fmt"
	"os"
	"slices"
	"strings"

	"zteplus/internal/model"
	"zteplus/internal/rpkg"
	"zteplus/internal/server"
)

// RPKGPreflight reports how an install would go on this router.
func (a *App) RPKGPreflight(rep *rpkg.Report, size int64, storage string) []rpkg.Check {
	if m := a.pluginHost.signed.Load(); m != nil {
		return m.Preflight(rep, size, storage)
	}
	reason := "插件宿主尚未就绪，暂时不能安装"
	if err := a.pluginMutationError(); err != nil {
		reason = err.Error()
	}
	return []rpkg.Check{{ID: "host", Status: "blocked", Message: reason}}
}

func readPackageInfo(path string) *model.PackageInfo {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	info, err := model.ReadPackageInfo(f)
	if err != nil {
		return nil
	}
	return info
}

// updateChecks explains a package that already passed every check that can
// refuse it: integrity, signature, architecture and space.
func (a *App) updateChecks(p server.UpdatePreview, info *model.PackageInfo, direct, inPlace, hasOld bool) []rpkg.Check {
	out := []rpkg.Check{{ID: "arch", Status: "ok", Message: "arm64 程序，与本机一致"}}
	add := func(id, status, message string) {
		out = append(out, rpkg.Check{ID: id, Status: status, Message: message})
	}

	board := strings.ToUpper(strings.TrimSpace(a.Hardware().BoardType))
	switch {
	case info == nil || len(info.Boards) == 0:
		add("model", "unknown", "安装包没有写明适用机型")
	case board == "":
		add("model", "unknown", "没有读到本机型号，安装包适用于 "+strings.Join(info.Boards, "、"))
	case slices.Contains(info.Boards, board):
		add("model", "ok", "适用于本机 "+board)
	default:
		add("model", "warn", "安装包适用于 "+strings.Join(info.Boards, "、")+"，本机是 "+board)
	}

	space := rpkg.Check{ID: "space", Status: "ok", Message: "空间足够",
		HaveBytes: max(p.PluginFreeBytes-p.PluginFloorBytes, 0), NeedBytes: max(p.PluginFreeBytes-p.PluginFreeAfter, 0)}
	if inPlace {
		space.Status, space.Message = "warn", "空间紧张，会直接替换当前版本：没有旧版备份，也没有试用期，升级失败不能自动退回"
	} else if !direct && p.PluginFreeAfter-p.PluginFloorBytes < 128<<10 {
		// The backup taken just before the install may use up the difference.
		space.Status, space.Message = "warn", "空间刚好够，安装时可能改为直接替换当前版本，那样升级失败不能自动退回"
	} else if !direct && !hasOld {
		space.Status, space.Message = "warn", "没有找到当前版本的安装包，升级失败不能自动退回"
	}
	out = append(out, space)

	var consoles map[string]rpkg.ConsoleSpec
	var hosts map[string]string
	if m := a.pluginHost.signed.Load(); m != nil {
		consoles, hosts = m.ConsoleContracts(), m.HostRequirements()
	}
	if info == nil {
		if homelabBuild() {
			add("contract", "warn", "这个安装包不带界面约定，可能是官方版或很早的版本：装上后现在的界面不能使用")
		} else {
			add("contract", "unknown", "安装包没有写明界面约定版本")
		}
	} else {
		var bad []string
		for name, c := range consoles {
			if c.ContractMajor != info.ContractMajor || c.MinMinor > info.ContractMinor {
				bad = append(bad, name)
			}
		}
		slices.Sort(bad)
		have := fmt.Sprintf("%d.%d", info.ContractMajor, info.ContractMinor)
		if len(bad) > 0 {
			add("contract", "warn", "新基座的界面约定是 "+have+"，与已安装的界面不兼容："+strings.Join(bad, "、")+"。升级后只能先用救援页")
		} else {
			add("contract", "ok", "界面约定 "+have+"，与已安装的界面兼容")
		}
	}

	cur, next := currentRelease(), packageRelease(p.Version, info)
	_, known := parseSemver(p.Version)
	switch order := next.compare(cur); {
	case !known && !next.own:
		add("version", "unknown", "没有读到安装包的版本，当前是 "+cur.String())
	case order < 0:
		add("version", "warn", "安装包（"+next.String()+"）比当前的 "+cur.String()+" 旧")
	case order == 0 && next.own == cur.own:
		add("version", "ok", "与当前版本相同（"+cur.String()+"）")
	default:
		add("version", "ok", cur.String()+" → "+next.String())
	}
	if known {
		var bad []string
		for name, min := range hosts {
			if !rpkg.HostVersionSatisfies(p.Version, min) {
				bad = append(bad, name+"（>= "+min+"）")
			}
		}
		if len(bad) > 0 {
			slices.Sort(bad)
			add("plugins", "warn", "这些插件要求更新的基座："+strings.Join(bad, "、"))
		}
	}
	return out
}
