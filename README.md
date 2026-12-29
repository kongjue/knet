[English](README.en.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mark-dark.svg">
  <img src="docs/assets/mark.svg" width="56" alt="KNet">
</picture>

# KNet Console

KNet Console 是 KNet 基座的网页控制台，不能安装在官方 ZTEPlus 上。

**KNet 0.8.0 · 尚未公开发布**

| 仓库 | 用途 |
| --- | --- |
| knet | 必需的路由器基座，内置救援页 |
| knet-console | 单独安装的日常管理界面，依赖 KNet 基座 |
| knet-proxy | 可选的代理插件，仅接管 IPv4 TCP |

## 能做什么

- 从网络总览查看端口和宽带状态，在拓扑图中找到设备、修改备注。
- 做网络诊断、测速，查看历史记录，排查断网时间。
- 管理双宽带、去广告和端口转发。装好代理插件后可查看出口和流量。

<!-- TODO: ![overview](docs/assets/overview.png) -->
<!-- TODO: ![topology](docs/assets/topology.png) -->
<!-- TODO: ![diagnostics](docs/assets/diagnostics.png) -->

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

使用 Node.js 和 pnpm。独立打包时，先在基座的 `src/zteplus` 下运行 `go build ./cmd/rpkg`，将环境变量 `RPKG_BIN` 设为生成的工具的绝对路径。开发密钥保存在 `.keys/`，包输出到 `release/`。

```powershell
pnpm install --frozen-lockfile
pnpm run build
pnpm run pack
```

## 源码目录

`src/features/` 放各功能页面，`src/engine/` 对接基座，`mock/` 和 `demo/` 用于演示，`package/` 和 `scripts/` 用于打包。

## 许可与来源

基于 [HomeLab OS](https://github.com/imetn/homelab-os) · Ethan Zhao 及贡献者 · MITNC-1.0 · [LICENSE](LICENSE)

本项目为源码可见软件，受许可证第 2 节限制。详见 [NOTICE](NOTICE.md)。界面布局风格受 UniFi OS 启发。

## 安全与免责

仅用于自己的设备。安装前备份，管理入口只对可信网络开放。错误配置可能造成断网或设置丢失，风险由使用者承担。本项目为非官方项目，与中兴、Ubiquiti 及各上游作者均无关联，也未获其授权或认可。
