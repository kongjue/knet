<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mark-dark.svg">
  <img src="docs/assets/mark.svg" width="80" alt="KNet">
</picture>

<h1>KNet</h1>

<h3>免刷机，给路由器换个更好用的管理面板</h3>

<p>
  <img src="https://img.shields.io/badge/%E7%89%88%E6%9C%AC-0.9.0--beta.2-2563eb?style=flat-square" alt="版本 0.9.0-beta.2">
  <img src="https://img.shields.io/badge/%E5%AE%89%E8%A3%85%E6%96%B9%E5%BC%8F-%E5%85%8D%E5%88%B7%E6%9C%BA_%C2%B7_%E5%8D%95%E5%8C%85%E5%86%85%E7%BD%AE%E9%9D%A2%E6%9D%BF-059669?style=flat-square" alt="免刷机 单包内置面板">
  <img src="https://img.shields.io/badge/%E6%9E%B6%E6%9E%84-ARM64_%C2%B7_%E4%BB%8E%E4%B8%AD%E5%85%B4%E8%B5%B7%E6%AD%A5-475569?style=flat-square" alt="ARM64 从中兴起步">
  <a href="LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF-GPL--3.0_%2F_MIT-0f172a?style=flat-square" alt="GPL-3.0 / MIT"></a>
</p>

<p>
  <strong><a href="https://knet-console-demo.kongjue.chatgpt.site">在线演示</a></strong><br>
  全部数据均为模拟数据，不连接或修改任何真实设备。演示版本以站内显示为准。
</p>

<p>
  <strong>简体中文</strong> · <a href="README.en.md">English</a>
</p>

<p>
  <a href="src/console">内置面板源码（src/console）</a> ·
  <a href="docs/FEATURES.md">功能一览</a> ·
  <a href="docs/COMPATIBILITY.md">适配机型</a> ·
  <a href="docs/INSTALL.md">安装教程</a> ·
  <a href="docs/INSTALL-WITH-AI.md">AI 安装</a> ·
  <a href="docs/ADAPT-WITH-AI.md">AI 适配指引</a> ·
  <a href="CONTRIBUTING.md">参与开发</a>
</p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/overview-dark.png">
  <img src="docs/assets/overview-light.png" width="880" alt="KNet 内置管理面板网络概览、网口状态、实时吞吐与 DNS 过滤">
</picture>
<br>
<sub>内置管理面板（<a href="src/console">KNet Console</a>）一览网络概览、网口状态、实时吞吐与 DNS 过滤（自动跟随深浅主题，演示数据）</sub>

</div>

<br>

**保留原厂固件，把家里的网络看清楚、管起来。**

网速突然变慢，打开面板就能看到哪台设备在占带宽。家里有两条宽带，可以让工作电脑走一条，电视和游戏机走另一条。想让孩子的平板晚上十点断网、早上七点恢复，设一次时间就行。

KNet 装在路由器的扩展分区，可以卸载。安装前，工具箱会备份配置，列出要改动的原厂设置，等你确认。自 **v0.9.0** 起，管理面板已合并至本仓并预压缩内置进单一系统安装包，装完打开 `:9099` 即可直接使用；日常升级与回退原子同步，同时保留独立的 `/ui/rescue` 救援页兜底。

**我们从中兴路由器开始。** 目前已在中兴星云 MAX（SR1010）上实测。欢迎开发者一起适配更多型号和品牌，可以从补充一份机型资料、核对一张网口图开始，详见 [AI 适配指引](docs/ADAPT-WITH-AI.md)。

> [!IMPORTANT]
> **合仓单二进制架构（v0.9.0 起）：** 原独立面板仓库 `kongjue/knet-console` 已归档并完整并入本仓 `src/console/`。系统基座与管理面板统一打包为单一 `zteplus.xz` 安装与更新；可选代理插件继续在 [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy) 独立维护。
>
> 请核对[已发布版本](https://github.com/kongjue/knet/releases)与[兼容性](docs/COMPATIBILITY.md)。

---

## 亮点

### 🧰 免刷机三步安装工具箱（KNet-Tool）与 AI 引导

- **保留原厂固件与硬件加速：** 不动原厂系统分区，完整保留原厂 Wi-Fi 与硬件转发；所有改动落在可逆的扩展分区与配置表中，随时可卸载或还原原厂。
- **强制冷备校验与安全加固：** 必须完成原厂配置冷备与校验后才会继续；一键固化持久公钥 SSH，同步关闭明文 Telnet 与静默升级。
- **AI 引导本机向导：** 支持 AI 助手通过无参数 `knet_open_installer` 打开本机向导，密码输入与写入确认留在本机窗口完成，不向 AI 泄露凭据。

### 🛡️ 不怕改坏：单包原子升级、自动快照与内置救援页

- **单包内置、失败自动退回：** 基座与预 gzip 压缩后的管理面板打包在同一 `zteplus.xz` 中，首次安装一步到位，升级前自动留存上一版备份并自检，异常自动退回上一版，支持一键「恢复上一版」与安全重启服务/路由器。
- **改动前自动快照：** 系统升级、插件安装或配置变更前自动备份当前设置，保存不成会先提示确认。
- **内置独立 `/ui/rescue` 救援页：** 主界面异常或进入安全模式时，仍可访问 28 KiB 独立救援页查看状态、退回上一版系统、恢复设置快照或停用全部插件。

### 🌐 全景可视化面板（桌面 & 手机，深浅双主题）

- **全网状态一屏看清：** 提供桌面与手机专属布局及深浅双主题；涵盖无品牌机身网口映射、双宽带 → 主路由 → 子路由 → 终端实时拓扑、家庭户型无线覆盖图与时光机历史回溯，首页只显示未恢复告警。
- **不假装能用：** 根据基座上报的能力动态渲染功能，硬件或固件做不到的自动隐藏，暂时用不了的说明原因。
- **纯局域网零遥测：** 界面与数据全在路由器本地运行，无云端依赖与遥测上报，断外网也能打开管理。

### 🎛️ 精细设备管控与内置双宽带引擎

- **单台设备精细管控：** 支持单台设备上传/下载限速、定时断网、每日流量配额与一键放行 30 分钟；同时支持改名、写备注，查看实时速率与访问记录。
- **内置双宽带引擎：** 支持按设备、网口或权重分流，IPv4 与 IPv6 分开设，主线断网自动故障切换。

### 🔒 加密 DNS、16 槽去广告与全套家庭网络工具

- **加密 DNS 与 16 槽去广告：** DoT/DoH 加密 DNS 多上游并发测速优选；16 槽规则去广告内置 IPv6 防逃逸与闪存预算保护，支持单台设备临时关闭去广告与自定义 Hosts。
- **诊断与常用工具一应俱全：** 一键全链路网络诊断与分线路测速；内置防火墙与端口转发、DHCP 静态分配、远程唤醒（WOL）、SideStore 局域网续签与时钟同步。

### 🧩 热加载 `.kpkg` 插件、统一系统更新与原生 AI (MCP)

- **免重启 `.kpkg` 插件与独立代理管理：** 网页热加载装/停插件，无需重启路由器；可选分流代理插件 [KNet Proxy](https://github.com/kongjue/knet-proxy) 在「插件管理」页独立安装、更新与回退，在面板里管理节点、出口与规则。
- **统一系统更新与稳定/测试双渠道：** 系统（基座 + 内置面板）在「设置 → 更新」统一检查与升级，默认稳定版、可选测试版（切回稳定版不自动降级），全程 Ed25519 签名校验、防降级与国内镜像回退；支持外接 USB 存储备份与日志归档。
- **原生局域网 AI (MCP)：** 内置局域网 MCP 接口，支持 AI 进行只读诊断与分级调优。

每项的用法和限制见 [功能说明](docs/FEATURES.md)。内置界面与可选代理的介绍见 [KNet Console](src/console#能做什么) 和 [KNet Proxy](https://github.com/kongjue/knet-proxy#能做什么)。

---

## 界面预览

### 手机端视图

<table>
  <tr>
    <td align="center" width="25%">
      <a href="docs/assets/mobile-overview.png"><img src="docs/assets/mobile-overview.png" alt="手机端网络概览"></a><br>
      <sub>网络概览</sub>
    </td>
    <td align="center" width="25%">
      <a href="docs/assets/mobile-policy.png"><img src="docs/assets/mobile-policy.png" alt="手机端设备限速与定时断网"></a><br>
      <sub>设备管控</sub>
    </td>
    <td align="center" width="25%">
      <a href="docs/assets/mobile-dns.png"><img src="docs/assets/mobile-dns.png" alt="手机端加密 DNS 与去广告"></a><br>
      <sub>DNS 与去广告</sub>
    </td>
    <td align="center" width="25%">
      <a href="docs/assets/mobile-topology.png"><img src="docs/assets/mobile-topology.png" alt="手机端全网拓扑图"></a><br>
      <sub>网络拓扑</sub>
    </td>
  </tr>
</table>

### 桌面端核心页面

<table>
  <tr>
    <td align="center" width="50%">
      <a href="docs/assets/topology.png"><img src="docs/assets/topology.png" alt="双宽带、子路由与终端实时拓扑图"></a><br>
      <sub>双宽带、主路由、子路由与终端实时拓扑</sub>
    </td>
    <td align="center" width="50%">
      <a href="docs/assets/device-policy.png"><img src="docs/assets/device-policy.png" alt="单台设备限速、定时断网与每日流量配额"></a><br>
      <sub>单台设备限速、定时断网与每日流量配额</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <a href="docs/assets/dns.png"><img src="docs/assets/dns.png" alt="加密 DNS 与 16 槽去广告总览"></a><br>
      <sub>加密 DNS、16 槽去广告与单设备临时放行</sub>
    </td>
    <td align="center" width="50%">
      <a href="docs/assets/diagnostics.png"><img src="docs/assets/diagnostics.png" alt="一键全链路网络诊断与检查明细"></a><br>
      <sub>一键全链路网络诊断与分线路测速</sub>
    </td>
  </tr>
</table>

<details>
<summary><b>更多桌面端截图（机身网口 / 软件更新 / 插件管理 / 时光机）</b></summary>

<table>
  <tr>
    <td align="center" width="50%">
      <a href="docs/assets/ports.png"><img src="docs/assets/ports.png" alt="机身网口状态映射"></a><br>
      <sub>无品牌机身网口映射</sub>
    </td>
    <td align="center" width="50%">
      <a href="docs/assets/update.png"><img src="docs/assets/update.png" alt="统一系统更新与稳定/测试渠道切换"></a><br>
      <sub>统一系统更新与稳定/测试渠道</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <a href="docs/assets/plugins.png"><img src="docs/assets/plugins.png" alt="热加载 .kpkg 插件管理"></a><br>
      <sub>热加载 .kpkg 插件管理</sub>
    </td>
    <td align="center" width="50%">
      <a href="docs/assets/timeline.png"><img src="docs/assets/timeline.png" alt="时光机历史事件回溯"></a><br>
      <sub>时光机历史回溯</sub>
    </td>
  </tr>
</table>

</details>

<p align="center"><sub>以上截图里的设备和数据均为演示数据，点击图片可查看大图</sub></p>

---

## 整体架构：单二进制主系统与独立插件

基座、预压缩内置管理面板与安装工具箱统一在本仓库维护，可选代理插件独立维护。

```text
路由器原厂固件（保留）
  └── KNet 主系统（本仓库单一 zteplus.xz：Go 控制面 + 预压缩内置 KNet Console + /ui/rescue 救援页）
        └── KNet Proxy 及其他 .kpkg 插件（独立仓库：在「插件管理」页按需选装与更新）
```

| 部分 | 仓库 | 定位与必要性 | 依赖与配套版本 | 许可 |
| --- | --- | --- | --- | --- |
| **KNet 系统（基座 + 内置控制台）** | [kongjue/knet](https://github.com/kongjue/knet)（**当前仓库**） | **必需**：底层服务、预压缩内置管理面板与 `/ui/rescue` 救援页，用 `companion/` 工具箱安装 | 星云 MAX；当前测试版 **0.9.0-beta.2**（稳定版 `0.8.3`） | GPL-3.0 / MIT（`src/console`） |
| **控制台源码目录** | [src/console](src/console) | 已随 `v0.9.0` 合并入本仓并预压缩内嵌进单一 `zteplus.xz`，安装即用 | 与基座同仓同版；版本 **0.9.0-beta.2** | MIT |
| **代理插件** | [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy) | **可选**：在「插件管理」页独立安装与更新 | 搭配 **KNet 基座**（ARM64）；版本 **1.1.1**（包内编号 `zteclash`） | GPL-3.0-only |

安装与单二进制构建详见[发布说明](docs/RELEASE.md)与[整合记录](docs/MONOREPO.md)。

---

## 参与开发：改哪里，提哪边？

提交 Issue 或 Pull Request 前，请按改动范围选择对应仓库：

| 改动内容 / 问题类型 | 目标仓库 |
| --- | --- |
| 页面样式、布局、手机适配、机身/网口图、翻译、模拟数据 | [src/console](src/console) |
| 路由器后端服务、能力接口、双宽带、限速/断网执行、DNS/去广告、插件宿主、在线更新验签、内置救援页（`/ui/rescue`）、安装工具箱（`KNet-Tool`）、新机型适配 | [kongjue/knet](https://github.com/kongjue/knet)（**当前仓库**） |
| 分流代理核心与规则自动更新 | [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy) |

- 接口契约、后端与面板变更在同一 PR 提交。
- **不确定提哪边：** 统一先在 [kongjue/knet](https://github.com/kongjue/knet/issues) 开 Issue，由维护者协助分流。完整开发约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。

---

## 适配

| 机型 | KNet 状态 |
| --- | --- |
| 星云 MAX（ZXSLC SR1010），固件 `V1.0.0.2B7.8000` | 开发和试用机型 |
| 星云 MAX PoE 版（ZXSLC SR1010_P） | 未测试，据称主板相同 |
| 其他完整版机型 | 未测试，不代表可用 |
| Lite 机型（SR6110、SR6211、E2631） | 不支持 |
| 仅工具箱机型（SR6001_T、E2631_T） | 不支持 |

完整机型表、各功能的硬件要求、已知限制见 [适配说明](docs/COMPATIBILITY.md)。控制台和代理插件的适配跟着基座走。想帮助适配其他机型，见 [AI 适配指引](docs/ADAPT-WITH-AI.md)。

---

## 安装

### 🤖 用 AI 安装

准备一个能在你电脑上读文件、执行命令的 AI 助手，把 `<路由器地址>` 换成你的路由器地址，然后把这段话发给它：

```text
请帮我在自己的中兴星云 MAX（SR1010）路由器上安装 KNet，路由器地址是 <路由器地址>。
先完整阅读 https://github.com/kongjue/knet 里的 docs/INSTALL.md、docs/COMPATIBILITY.md
和 docs/INSTALL-WITH-AI.md，并遵守其中的“安装提示词”。
只处理这一台路由器，不要扫描网络。先做只读检查，型号、固件或安装包有一项不符就停下。
不要索取或记录密码。任何改动都要先说明影响，等我确认。
如果有 knet_open_installer 工具，请用它打开本机向导。密码和写入确认由我在本机完成。
原厂配置备份没有成功，不要往下走。
```

新版工具箱支持 AI 打开本机安装向导。密码由你在本机输入，安装计划也由你确认。具体用法和排查步骤见 [AI 安装](docs/INSTALL-WITH-AI.md)。

### 🛠️ 手动安装

完整步骤见 [安装说明](docs/INSTALL.md)。大致流程：

1. 核对型号和固件，记下宽带账号，用网线连电脑。
2. 用本仓库 `companion/` 构建的工具箱（`KNet-Tool`，可从本仓库 Release 获取或本地构建）开通访问，工具箱会先备份原厂配置。
3. 在“安装 KNet”这一步选择本仓库发布的 `zteplus.xz`（或开启在线安装），核对签名、版本和 SHA-256，再确认安装。
4. 打开 `http://<路由器地址>:9099`，直接进入内置 KNet 管理面板，首次使用设置面板密码（与原厂管理页面的路由器后台密码不同）即可使用；如遇异常，可随时访问 `/ui/rescue` 进入独立救援页。
5. 需要分流代理时，在「插件管理」页安装或在线更新 [代理插件（KNet Proxy）](https://github.com/kongjue/knet-proxy)（`zteclash-1.1.1-arm64.kpkg`）。

---

## 验证情况

维护者在星云 MAX（`ZXSLC SR1010`，固件 `V1.0.0.2B7.8000`）上完成了多轮真机实测：

| 日期 | 功能 | 结果 |
| --- | --- | --- |
| 2027-01-02 | 单二进制 `v0.9.0-beta.1` → `v0.9.0-beta.2` 面板内测试渠道在线升级 | 通过，13 秒重启自动确认，内置预 gzip 面板直开、代理进程自动拉起、普通上网不断 |
| 2027-01-02 | 内置面板 gzip 零拷贝响应、`/ui/rescue` 与 `/ui/default` 切换、未登录 401 保护 | 通过（Chrome 无头渲染零报错，`/Plugin` 剩余约 21.3 MiB） |
| 2026-12-29 | 双宽带同时在线（IPv4/IPv6）、单设备下载限速、定时断网与到点恢复 | 通过 |
| — | 上传限速、每日配额、双宽带自动故障切换、代理 `1.1.1` 真机分流 | 已有离线测试，待进一步真机覆盖 |

其余功能均有离线单元测试或模拟数据验证。

---

## 救援

界面打不开时，把地址路径换成 `/ui/rescue`，只有当前浏览器会进入救援页。用面板密码登录后可以查看退回原因、重装或退回界面、恢复设置、停用全部插件。处理完访问 `/ui/default`。救援页也打不开时，用工具箱的“网络与插件救援”。详见 [安装说明第 9 节](docs/INSTALL.md#9-出问题怎么办)。

<div align="center">
  <img src="docs/assets/rescue.png" width="820" alt="登录后的路由器救援页">
  <br>
  <sub>基座内置的路由器救援页：可单独重装或退回管理面板、恢复配置快照、停用全部插件（演示数据）</sub>
</div>

---

## 常见问题

**还需要单独下载和安装面板包吗？**　自 **v0.9.0** 起不需要。管理面板已经预 gzip 压缩内嵌进单一的 `zteplus.xz` 中，装完打开 `:9099` 即可使用，同时仍保留 `/ui/rescue` 救援页兜底（若从 0.8.x 升级，新版内置界面会自动接管）。

**能装在别的型号上吗？**　Lite 机型和仅工具箱机型不能。其他完整版机型没有测过，见 [适配说明](docs/COMPATIBILITY.md)。

**和 ZTEPlus 能同时装吗？**　不能。KNet 基座装在上游 ZTEPlus 的位置，装上 KNet 就替换了 ZTEPlus。

**代理能处理 UDP 和 IPv6 吗？**　不能，代理插件只接管 IPv4 TCP，见 [knet-proxy](https://github.com/kongjue/knet-proxy#能做什么)。

**工具箱为什么说是未签名包？**　工具箱没有验证到 KNet 签名。先向提供安装包的人核实来源和 SHA-256，无法核实就停止。

**会改原厂系统吗？**　不刷机。工具箱的改动落在可逆的扩展分区和配置表里，可以用工具箱卸载或还原原厂，见 [安装说明第 10 节](docs/INSTALL.md#10-卸载)。

---

## 从源码构建

在仓库根目录使用 Node 22+（含 Corepack/pnpm）、Go 1.26.12（`src/zteplus/go.mod` 指定）与 `xz` 一键构建单二进制候选包（自动编译前端、预 gzip 嵌入 `-tags embed_console` 并交叉编译 Linux ARM64）：

```sh
node scripts/candidate.mjs all
```

Windows 环境也可以在 PowerShell 中运行：

```powershell
./build-sr1010.ps1
xz -T0 -9e --check=crc32 -k dist-sr1010/zteplus
```

源码目录：`src/zteplus/` 是纯 Go 标准库后端服务、救援页与打包签名工具，`src/console/` 是 React 管理面板源码，`companion/` 是桌面与移动端安装工具箱，`scripts/` 是内嵌构建脚本，`docs/console-contract/` 是接口约定。

---

## 来源与改动

KNet 基座源自 ZTEPlus 2.3.7（作者 MiohalationM，GPL-3.0）并择优移植了部分上游底层修复（如 `PluginInfo` 启动防阻塞、测速采样消锯齿、动态插件内存水位、安全重启及移动端备份导出等）。KNet 替换了上游原界面，整合了基于 HomeLab OS（标准 MIT）定制并预压缩内置的 KNet Console，新增能力接口、改动前快照、统一稳定/测试更新渠道、内置双宽带引擎、设备管控、网络历史与诊断，并采用自有 Ed25519 签名与包校验。详细清单见 [功能说明](docs/FEATURES.md#和上游相比knet-新增或改了什么) 与 [整合记录](docs/MONOREPO.md)。

## 致谢

KNet 站在这些项目的肩上：

- **ZTEPlus**，作者 MiohalationM 及贡献者，GPL-3.0。KNet 的基座、工具箱和机型适配都来自 ZTEPlus 2.3.7，没有它在各机型上的摸底和真机验收就没有 KNet。
- [双WAN管理](https://github.com/kongjue/zteplus-plugin-dualwan-ipv6)（kongjue/zteplus-plugin-dualwan-ipv6），GPL-3.0。基座里的双宽带引擎来自这个插件。
- [HomeLab OS](https://github.com/imetn/homelab-os)，Ethan Zhao 及贡献者，MIT。[控制台](src/console) 的界面来自它。
- [ZTEClash](https://github.com/longwudf/zteplus-plugin-zteclash)，longwudf，GPL-3.0。[代理插件](https://github.com/kongjue/knet-proxy) 来自它。
- 工具箱用到的 [Dropbear](https://github.com/mkj/dropbear)（Matt Johnston 等，MIT 风格）、[musl](https://musl.libc.org/)（MIT）和 [Go](https://go.dev/) 扩展库（BSD-3-Clause）。

界面和代理各自的致谢见对应仓库。完整的第三方声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 许可

KNet 基座按 [GPL-3.0](LICENSE) 发布，是 ZTEPlus 2.3.7 的修改版，保留原有的版权声明。对应源码的说明见 [SOURCE-OFFER.md](SOURCE-OFFER.md)。面板许可见 [NOTICE](src/console/NOTICE.md)，代理许可见插件仓库。

## 免责

只在自己的设备上使用。安装前备份，管理入口只对可信网络开放。配置错误可能造成断网或设置丢失，风险由使用者承担。本项目是非官方项目，与中兴、Ubiquiti 及各上游作者都没有关联，也没有得到他们的授权或认可。
