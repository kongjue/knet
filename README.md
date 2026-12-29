[English](README.en.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mark-dark.svg">
  <img src="docs/assets/mark.svg" width="56" alt="KNet">
</picture>

# KNet

KNet 是运行在路由器上的管理服务，负责读取网络状态、应用设置和加载控制台。

**KNet 0.8.0 · 尚未公开发布**

| 仓库 | 用途 |
| --- | --- |
| knet | 必需的路由器基座，内置救援页 |
| knet-console | 单独安装的日常管理界面，依赖 KNet 基座 |
| knet-proxy | 可选的代理插件，仅接管 IPv4 TCP |

## 能做什么

- 查看宽带和设备状态，排查连接或 DNS 故障。
- 在机型支持时管理双宽带、地址分配和端口转发。
- 安装插件、试用新界面，出问题时从救援页恢复设置快照。

<!-- TODO: ![rescue](docs/assets/rescue.png) -->
<!-- TODO: ![ui-trial](docs/assets/ui-trial.png) -->

只有星云 MAX（SR1010）做过较完整的真机验证。其他机型尚未充分验证，功能取决于硬件和固件。设备限速和定时断网仍待真机验证。

## 安装和更新

安装前请备份路由器配置，保留可用的旧包。KNet 暂无一键安装器。首次开通访问权限请参阅 [ZTEPlus](https://github.com/MiohalationM/zteplus) 上游文档。

1. 在上游工具箱中手动选择适配机型的 **KNet 基座包**。
2. 打开基座管理地址，在救援页设置密码或登录，上传 `knet-console-0.8.0.kpkg` 并开始试用。界面加载成功后自动确认，120 秒内未确认会退回原界面或救援页。
3. 需要代理时，在插件管理中本地导入 `zteclash-1.0.5-arm64.kpkg`，配置后再启用。

更新时先升级基座，再导入新版界面并试用，插件单独更新。界面和插件使用 `.kpkg`，也兼容 `.rpkg`。KNet 自有更新源和精选插件清单仍在计划中。

## 界面打不开怎么办

把管理地址的路径换成 `/ui/rescue`，只让当前浏览器进入救援页。登录后查看退回原因，重新安装界面或退回上一版。若刚装过插件，可先停用全部插件排查。访问 `/ui/default` 恢复默认界面。救援页也打不开时，先检查本地连接和基座是否运行。

## 从源码构建

在完整源码根目录使用 PowerShell 和 Go 1.26.12。脚本交叉编译 Linux ARM64，输出 `dist-sr1010/zteplus`，这是可执行文件，尚未压缩成安装包。

```powershell
./build-sr1010.ps1
```

## 源码目录

`src/zteplus/` 包含 Go 服务、救援页和打包工具。`companion/` 是上游工具箱源码，`hot/` 是开发部署脚本，`docs/console-contract/` 记录界面接口。

## 许可与来源

基于 [ZTEPlus](https://github.com/MiohalationM/zteplus) 2.3.7 · MiohalationM · GPL-3.0 · [LICENSE](LICENSE)

详见 [源码说明](SOURCE-OFFER.md) 和 [第三方声明](THIRD_PARTY_NOTICES.md)。

## 安全与免责

仅用于自己的设备。安装前备份，管理入口只对可信网络开放。错误配置可能造成断网或设置丢失，风险由使用者承担。本项目为非官方项目，与中兴、Ubiquiti 及各上游作者均无关联，也未获其授权或认可。
