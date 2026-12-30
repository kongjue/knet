<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mark-dark.svg">
  <img src="docs/assets/mark.svg" width="80" alt="KNet">
</picture>

<h1>KNet</h1>

<h3>免刷机，给路由器换个更好用的管理面板</h3>

<p>
  <img src="https://img.shields.io/badge/%E7%89%88%E6%9C%AC-0.8.2-2563eb?style=flat-square" alt="版本 0.8.2">
  <img src="https://img.shields.io/badge/%E5%AE%89%E8%A3%85%E6%96%B9%E5%BC%8F-%E5%85%8D%E5%88%B7%E6%9C%BA_%C2%B7_%E4%BF%9D%E7%95%99%E5%8E%9F%E5%8E%82%E5%9B%BA%E4%BB%B6-059669?style=flat-square" alt="免刷机 保留原厂固件">
  <img src="https://img.shields.io/badge/%E6%9E%B6%E6%9E%84-ARM64_%C2%B7_%E4%BB%8E%E4%B8%AD%E5%85%B4%E8%B5%B7%E6%AD%A5-475569?style=flat-square" alt="ARM64 从中兴起步">
  <a href="LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF-GPL--3.0-0f172a?style=flat-square" alt="GPL-3.0"></a>
</p>

<p>
  <strong><a href="https://knet-console-demo.kongjue.chatgpt.site">在线演示</a></strong><br>
  全部数据均为模拟数据，不连接或修改任何真实设备。演示版本以站内显示为准。
</p>

<p>
  <strong>简体中文</strong> · <a href="README.en.md">English</a>
</p>

<p>
  <a href="https://github.com/kongjue/knet-console">配套面板 KNet Console</a> ·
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
  <img src="docs/assets/overview-light.png" width="880" alt="KNet Console 网络概览、网口状态、实时吞吐与 DNS 过滤">
</picture>
<br>
<sub>配合配套面板 <a href="https://github.com/kongjue/knet-console">KNet Console</a> 一览网络概览、网口状态、实时吞吐与 DNS 过滤（自动跟随深浅主题，演示数据）</sub>

</div>

<br>

**保留原厂固件，把家里的网络看清楚、管起来。**

网速突然变慢，打开面板就能看到哪台设备在占带宽。家里有两条宽带，可以让工作电脑走一条，电视和游戏机走另一条。想让孩子的平板晚上十点断网、早上七点恢复，设一次时间就行。

KNet 装在路由器的扩展分区，可以卸载。安装前，工具箱会备份配置，列出要改动的原厂设置，等你确认。以后可以单独更新面板，新界面打不开，还能从内置救援页恢复。

**我们从中兴路由器开始。** 目前已在中兴星云 MAX（SR1010）上实测。欢迎开发者一起适配更多型号和品牌，可以从补充一份机型资料、核对一张网口图开始，详见 [AI 适配指引](docs/ADAPT-WITH-AI.md)。

> [!IMPORTANT]
> **基座与面板配套使用：** 本仓库是 **KNet 基座**（运行在路由器上的底层服务、能力接口与内置救援页），日常图形管理界面由配套仓库 **[KNet Console（管理面板）](https://github.com/kongjue/knet-console)** 提供。只装基座时只有救援页，日常使用请成套安装：**先装基座，再在救援页装面板**；升级也按先基座、后面板的顺序。
>
> **已公开发布 [v0.8.2](https://github.com/kongjue/knet/releases/latest)。** 安装前请先核对 [机型和固件版本](docs/COMPATIBILITY.md)。

---

## 亮点

### 🧰 免刷机三步安装工具箱（KNet-Tool）与 AI 引导

- **保留原厂固件与硬件加速：** 不动原厂系统分区，完整保留原厂 Wi-Fi 与硬件转发；所有改动落在可逆的扩展分区与配置表中，随时可卸载或还原原厂。
- **强制冷备校验与安全加固：** 必须完成原厂配置冷备与校验后才会继续；一键固化持久公钥 SSH，同步关闭明文 Telnet 与静默升级。
- **AI 引导本机向导：** 支持 AI 助手通过无参数 `knet_open_installer` 打开本机向导，密码输入与写入确认留在本机窗口完成，不向 AI 泄露凭据。

### 🛡️ 不怕改坏：界面试用、自动快照与内置救援页

- **120 秒界面试用保护：** 基座与面板分离，新界面先试用，加载成功才算数，120 秒未确认自动退回，换界面不会把自己锁在外面。
- **改动前自动快照：** 升级基座、装插件、换界面前自动备份当前设置，保存不成会先提示确认。
- **内置独立 `/ui/rescue` 救援页：** 面板打不开时也能登录救援页查看退回原因、重装界面、退回上一版、恢复设置或停用全部插件。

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

### 🧩 热加载 `.kpkg` 插件、三段独立在线更新与原生 AI (MCP)

- **免重启 `.kpkg` 插件与可选代理：** 网页热加载装/停插件，无需重启路由器；按需选装分流代理插件 [KNet Proxy](https://github.com/kongjue/knet-proxy)，在面板里管理节点、出口与规则。
- **三段独立在线更新与 USB 归档：** 基座、面板、代理分开在线更新，支持 Ed25519 签名校验、防降级与国内镜像回退；支持外接 USB 存储备份与日志归档。
- **原生局域网 AI (MCP)：** 内置局域网 MCP 接口，支持 AI 进行只读诊断与分级调优。

每项的用法和限制见 [功能说明](docs/FEATURES.md)。配套界面与可选代理的介绍见 [KNet Console](https://github.com/kongjue/knet-console#能做什么) 和 [KNet Proxy](https://github.com/kongjue/knet-proxy#能做什么)。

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
      <a href="docs/assets/update.png"><img src="docs/assets/update.png" alt="基座、面板与代理三段独立在线更新"></a><br>
      <sub>基座、面板与代理三段独立更新</sub>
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

## 基座、面板与插件的关系

KNet 把底层服务、日常面板和代理能力拆成三个独立仓库，但 **基座和面板紧密配合、建议成套安装**：

```text
路由器原厂固件（保留）
  └── KNet 基座（本仓库：底层服务、设备管控、双宽带、DNS、能力接口与救援页）
        ├── KNet Console（配套管理面板：手机与电脑浏览器日常界面，必需搭配基座）
        └── KNet Proxy  （可选代理插件：按域名/IP 分流，按需选装）
```

| 部分 | 仓库 | 定位与必要性 | 依赖与配套版本 | 许可 |
| --- | --- | --- | --- | --- |
| **基座** | [kongjue/knet](https://github.com/kongjue/knet)（**当前仓库**） | **必需**：底层服务与救援页，用 `companion/` 工具箱安装 | 星云 MAX；版本 **0.8.2** | GPL-3.0 |
| **控制台（面板）** | [kongjue/knet-console](https://github.com/kongjue/knet-console) | **配套必需（日常使用）**：不装则只有救援页，不能脱离基座单独安装 | 搭配 **KNet 基座 0.8.x**；版本 **0.8.2** | MITNC-1.0（源码可见） |
| **代理插件** | [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy) | **可选**：在控制台里管理规则与出口 | 搭配 **KNet 基座 0.8.x**（ARM64）；版本 **1.0.5**（包内编号 `zteclash`） | GPL-3.0-only |

安装和更新都按 **基座 → 控制台 → 代理插件** 的顺序进行，日常只需按产品版本成套搭配：基座 `0.8.2`、控制台 `0.8.2`、代理插件 `1.0.5`。（安装包清单里的内部兼容协议版本由基座自动提供，无需用户关心。）

---

## 参与开发：改哪里，提哪边？

提交 Issue 或 Pull Request 前，请按改动范围选择对应仓库：

| 改动内容 / 问题类型 | 目标仓库 |
| --- | --- |
| 页面样式、布局、手机适配、机身/网口图、翻译、模拟数据 | [kongjue/knet-console](https://github.com/kongjue/knet-console) |
| 路由器后端服务、能力接口、双宽带、限速/断网执行、DNS/去广告、插件宿主、在线更新验签、内置救援页（`/ui/rescue`）、安装工具箱（`KNet-Tool`）、新机型适配 | [kongjue/knet](https://github.com/kongjue/knet)（**当前仓库**） |
| 分流代理核心与规则自动更新 | [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy) |

- **跨仓库改动：** 请先在 [kongjue/knet](https://github.com/kongjue/knet) 更新 `docs/console-contract/` 与后端实现，再到 [kongjue/knet-console](https://github.com/kongjue/knet-console) 提交配套前端 PR 并互贴链接。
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
3. 在“安装 KNet”这一步选择本地基座包，核对签名、版本和 SHA-256，再确认安装。
4. 打开 `http://<路由器地址>:9099`，设置面板密码（与原厂管理页面的路由器后台密码不同）。在救援页上传配套 [控制台（KNet Console）](https://github.com/kongjue/knet-console) 的 `knet-console-0.8.2-any.kpkg`，点“试用并启用”。
5. 需要代理时，在控制台“面板设置 → 更新”里装 [代理插件（KNet Proxy）](https://github.com/kongjue/knet-proxy) 的 `zteclash-1.0.5-arm64.kpkg`。

---

## 验证情况

2026-12-29，维护者在一台星云 MAX（SR1010）上做了真机测试：

| 功能 | 结果 |
| --- | --- |
| 安装基座、在救援页安装控制台、试用后自动确认 | 通过 |
| 在网页里上传新版更新（0.8.0 → 0.8.1） | 通过，基座约 10 秒恢复，期间没有断网 |
| 双宽带同时在线，IPv4 和 IPv6 状态显示 | 通过 |
| 单台设备下载限速、取消限速 | 通过，用手机测速确认 |
| 单台设备定时断网、到点恢复 | 通过，IPv4 和 IPv6 都生效 |
| 上传限速、每日配额、双宽带自动故障切换、试用超时退回 | 未在真机上测 |

其余功能有单元测试或用模拟数据试过，没有逐项做真机测试。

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

**只装基座不装面板能用吗？**　能访问内置救援页，但没有日常管理界面。日常使用需要配套安装 [KNet Console](https://github.com/kongjue/knet-console)。

**能装在别的型号上吗？**　Lite 机型和仅工具箱机型不能。其他完整版机型没有测过，见 [适配说明](docs/COMPATIBILITY.md)。

**和 ZTEPlus 能同时装吗？**　不能。KNet 基座装在上游 ZTEPlus 的位置，装上 KNet 就替换了 ZTEPlus。

**代理能处理 UDP 和 IPv6 吗？**　不能，代理插件只接管 IPv4 TCP，见 [knet-proxy](https://github.com/kongjue/knet-proxy#能做什么)。

**工具箱为什么说是未签名包？**　工具箱没有验证到 KNet 签名。先向提供安装包的人核实来源和 SHA-256，无法核实就停止。

**会改原厂系统吗？**　不刷机。工具箱的改动落在可逆的扩展分区和配置表里，可以用工具箱卸载或还原原厂，见 [安装说明第 10 节](docs/INSTALL.md#10-卸载)。

---

## 从源码构建

在仓库根目录用 PowerShell 和 Go 1.26.12（`src/zteplus/go.mod` 指定的工具链）运行：

```powershell
./build-sr1010.ps1
```

脚本交叉编译 Linux ARM64，输出 `dist-sr1010/zteplus`。这是未压缩的可执行文件，还要压缩成安装包，必须用 CRC32 校验：

```sh
xz -T0 -9e --check=crc32 -k dist-sr1010/zteplus
```

源码目录：`src/zteplus/` 是 Go 服务、救援页和打包工具，`companion/` 是工具箱，`hot/` 是开发部署脚本，`docs/console-contract/` 是基座和界面的接口约定。

---

## 来源与改动

KNet 基座是 ZTEPlus 2.3.7（作者 MiohalationM，GPL-3.0）的修改版。KNet 去掉了上游内置的网页面板，新增了上面列出的界面试用与救援页、能力接口、改动前快照、内置双宽带引擎、设备管控、网络历史与诊断，并改了更新签名和包格式。加密 DNS、域名过滤、插件平台、安全模式、配置快照等是上游原有的功能，不算在内。清单见 [功能说明](docs/FEATURES.md#和上游相比knet-新增或改了什么)。

## 致谢

KNet 站在这些项目的肩上：

- **ZTEPlus**，作者 MiohalationM 及贡献者，GPL-3.0。KNet 的基座、工具箱和机型适配都来自 ZTEPlus 2.3.7，没有它在各机型上的摸底和真机验收就没有 KNet。
- [双WAN管理](https://github.com/kongjue/zteplus-plugin-dualwan-ipv6)（kongjue/zteplus-plugin-dualwan-ipv6），GPL-3.0。基座里的双宽带引擎来自这个插件。
- [HomeLab OS](https://github.com/imetn/homelab-os)，Ethan Zhao 及贡献者，MITNC-1.0。[控制台](https://github.com/kongjue/knet-console) 的界面来自它。
- [ZTEClash](https://github.com/longwudf/zteplus-plugin-zteclash)，longwudf，GPL-3.0。[代理插件](https://github.com/kongjue/knet-proxy) 来自它。
- 工具箱用到的 [Dropbear](https://github.com/mkj/dropbear)（Matt Johnston 等，MIT 风格）、[musl](https://musl.libc.org/)（MIT）和 [Go](https://go.dev/) 扩展库（BSD-3-Clause）。

界面和代理各自的致谢见对应仓库。完整的第三方声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 许可

KNet 基座按 [GPL-3.0](LICENSE) 发布，是 ZTEPlus 2.3.7 的修改版，保留原有的版权声明。对应源码的说明见 [SOURCE-OFFER.md](SOURCE-OFFER.md)。控制台和代理插件是独立的包，许可见各自仓库。

## 免责

只在自己的设备上使用。安装前备份，管理入口只对可信网络开放。配置错误可能造成断网或设置丢失，风险由使用者承担。本项目是非官方项目，与中兴、Ubiquiti 及各上游作者都没有关联，也没有得到他们的授权或认可。
