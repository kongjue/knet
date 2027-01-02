# KNet 在线发布与回退

基座与面板共用 kongjue/knet 的发行页，代理插件独立发布，未变更的组件无需重发。下文设为 Latest 的操作只适用于正式版。测试版须标为 prerelease 并保持原稳定版 Latest，先执行 [MCP 面板候选发布门槛与恢复演练](console-contract/MCP-TRIAL-ACCEPTANCE.md#发布者最小演练)。公开发行资源须允许客户端匿名读取。插件市场还依赖 GitHub API，单独给它一个静态下载地址无效。不要把令牌放进清单或镜像 URL。

## 本地候选与版本

依赖与验收见 [整合记录](MONOREPO.md)。暂存归档不可直接安装。

同一标签 v<product> 下只发布改动的组件，发布组件版本必须与标签一致。基座提供 manifest.json、knet-arm64.xz，面板已内置进单一二进制（不再需要独立界面包）。稳定渠道最新发行缺少目标组件时回查最近 20 条，测试渠道也在最近 20 条内选择。连续单组件发行应留意此窗口。代理不进入系统发行。旧面板源不做自动迁移，首次切换使用手动验签安装。

## 基座 · kongjue/knet

1. 在仓库根目录核对 `versions.json` 的组件版本和兼容版本。发布公钥取自 `HOMELAB_RELEASE_PUBKEY` 或根目录 `release.pub`，内容是 32 字节 Ed25519 公钥的标准 Base64。旧设备也必须已内置同一把自有公钥。缺失、无效或与上游公钥相同都会禁用在线更新。先在离线环境保留上一版包、配置和救援入口。
2. 用独立 PowerShell 进程构建，避免把交叉编译环境带到签名命令。构建只输出 ELF，另用 xz 压缩。先把以前的产物移入独立归档目录，确保本次输出路径空闲。每次构建记录控制台打印的 UTC 分钟构建号，同一分钟不要重复发布同一产品版本。

```powershell
pwsh -NoProfile -File ./build-sr1010.ps1
xz -9e --check=crc32 -k dist-sr1010/knet-arm64
xz -t dist-sr1010/knet-arm64.xz
```

3. 核对每条命令成功后再继续。下例数字仅演示格式，按实际构建输出替换。签名种子文件置于仓库外，格式与 `cmd/rpkg` 一致，32 字节种子的 64 位十六进制文本，可带 `rpkg-v1-seed ` 前缀。若构建使用了环境变量，给 `-pub` 指定与它相同的公钥文件。

```powershell
Push-Location src/zteplus
go run ./cmd/knet-release -package ../../dist-sr1010/knet-arm64.xz `
  -product-version 0.9.0 -product-build 202701021700 -version 2.3.7 `
  -url https://github.com/kongjue/knet/releases/download/v0.9.0/knet-arm64.xz `
  -notes "修复更新后界面偶尔无法加载的问题。" `
  -key D:/offline/knet.seed -pub ../../release.pub -out ../../dist-sr1010/manifest.json
Pop-Location
Get-FileHash dist-sr1010/knet-arm64.xz -Algorithm SHA256
```

工具检查 XZ 流头、大小及版本格式，计算压缩包 SHA-256、字节数和 UTC 时间，按 V1 签名，重新解析 JSON 后用独立公钥复验。只有成功才创建文件，已有文件不会覆盖。工具不解压检查 ELF 内标记，须按构建输出填值。对照清单核查哈希。说明限 4000 字符，按新功能、体验优化、问题修复分组，只写有内容的组。

4. 在 `kongjue/knet` 准备与 URL 一致的标签（例 `v0.9.0`），同一版本重发用新标签和更高构建号。上传且只需上传 `manifest.json` 和 `knet-arm64.xz`。两件齐备后发布并设为 Latest。清单 URL 固定为 `https://github.com/kongjue/knet/releases/latest/download/manifest.json`，包 URL 固定到具体标签，避免切换 Latest 时新旧混用。用未登录客户端跟随重定向检查两件资源并复核哈希。
5. 自有构建默认使用上述稳定清单。留空或遗留上游地址会使用默认值。要改源或关闭在线更新，通过已认证管理会话调用 `PATCH /api/v1/system/update`，例如 `{"online_enabled":false}`。恢复默认并启用定期检查用 `{"online_enabled":true,"auto_check":true,"manifest_url":""}`。在更新页点击检查（`POST /api/v1/system/update/check`），核对目标版本、构建号、快照、空间和回退能力后再应用。自动检查只提示新版。自有 GitHub 清单直连返回 404 时不再尝试镜像，返回 `no_release: true`，状态为 `check_state: "no_release"`，提示“还没有发布可用更新”。相同来源的结果在内存缓存 15 分钟。自定义站点 404、限流和验签失败仍报错。
6. 重启检查服务、版本与界面。待确认状态下服务做健康检查，进入安全模式或健康检查持续失败会尝试恢复。有有效备份时可从更新页退回（`POST /api/v1/system/update/rollback`）。若预览提示空间紧张、直接替换，便没有旧版备份和试用期，无法自动退回。应先释放空间并保持 /Plugin 至少剩 2.5 MiB。无备份时通过仍可访问的救援页手动上传已留存的正常包。发布端撤下故障 Latest、改指已验证版本，已升级设备仍需单独恢复。

### 校验和版本边界

- `internal/app/selfupdate.go` 的清单上限 64 KiB，压缩包 8 MiB（含预 gzip 内置管理面板），解压 ELF 24 MiB，要求 CRC32 XZ 和符合目标架构的 ELF。非零 size 必须匹配，SHA-256 必须匹配。在线预览重新获取清单，自有版本拒绝直接给包 URL。
- `canonicalManifestPayload` 签入兼容 version、build（工具留空）、product_version、product_build、published_at、url、sha256、size 以及可选的排序文件项（工具不生成）。notes、core_version、包 signature 不在载荷中。篡改已签字段会失败，改说明、JSON 空白不一定失败。自有版本经 `homelab_update.go` 额外强制 manifest_signature，拒绝上游源及包地址。无需单独的包签名或校验文件，若另外携带包签名或 ELF 内嵌签名，按代码相应路径校验，错误不能靠清单补救。
- `release.go` 和 `preflight.go` 先比较自有产品版本，再按无符号整数比较构建号，任一构建号解析失败则同版本视为相等。有产品版本者高于早期无产品版本的自有构建。兼容版本用于插件门槛及旧版比较。只在目标更高时报告新版。在线预览下载前核对签名清单，应用前再按暂存包内产品版本和构建号比较。相同或较旧版本均拒绝。线上包必须有产品标记并匹配清单产品版本，清单构建号非空时也必须匹配。手动上传旧包仍显示版本警告，可明确选择安装。退回上一版使用独立备份校验流程。

## 界面和代理插件

| 仓库 | 正式标签示例 | Release 资产示例 |
| --- | --- | --- |
| kongjue/knet | v0.8.2 | knet-console-0.8.2-any.kpkg |
| kongjue/knet-proxy | v1.2.3 | knet-proxy-1.2.3-arm64.kpkg |

版本仅示例。按实际架构填名，纯界面可用 any。仓库名不要求上游前缀。包内 ID 保持不变，标签与包内 manifest.version 对齐。用递增 SemVer，可带 v，单改 +build 不算升级。无法比较的标签可能提示可用，但不会自动安装。单个 Release 最好只放一个匹配目标的包。市场按扩展名识别 .kpkg 或 .rpkg，按点、横线、下划线分词识别架构与 shared 等变体。资产须已上传、ID 为正、大小非零、名称不超过 200 字节。内置存储上限 32 MiB，USB 128 MiB，另受空间预算和解包限制。

- 按组件构建脚本准备目录，从 `src/zteplus` 使用 `go run ./cmd/rpkg pack -dir <目录> -key <种子路径> -out <包路径>` 签包，再用 `go run ./cmd/rpkg verify -in <包路径> -pub <rpkg公钥路径>` 离线验包。发布包应带文件摘要、发布者指纹和包内 signature.sig。使用与基座内置公钥对应的种子，`app/own_packages.go` 在未指定公钥且识别出自家发布者时自动选用内置公钥。选钥探测支持 USB 上限，实际安装仍按存储位置限制。
- **无需随 Release 附带 .pub、.sha256 或独立 .sig**。更新页传 key=0，不会下载旁边的公钥。市场可显式选择不超过 256 字节的 .pub，格式为 64 位十六进制公钥，可带 `rpkg-v1-public ` 前缀，与基座 Base64 文件不同。镜像所需摘要来自 GitHub 资产 digest，不读取旁挂校验文件。
- 系统更新使用统一预览和分阶段执行，代理仅在插件页操作。面板试用保留 120 秒确认期限。
- `internal/server/market_updates.go` 经 `/repos/{owner}/{repo}/releases/latest` 比较标签与已装版本，已装资产 ID 相同不更新。服务启动约两分钟后开始后台检查，每轮结束后再等 24 小时。自动安装还要求开启 AutoUpdate、可信市场记录、匹配架构和依赖变体、空间充足、选包无歧义、快照成功。用已保存发布者公钥验包，要求 ID、发布者、已装状态匹配、有文件摘要、包内版本严格升高。自有构建的手动市场升级也要求包内版本严格升高，无法比较或相同均拒绝。手动上传旧包仍可恢复。
- **存量包迁移**。基座固定 `knet-console → kongjue/knet` 和 `knet-proxy`（含历史兼容 ID `zteclash`）`→ kongjue/knet-proxy`。已安装包的验签状态、保存的发布者公钥及指纹均匹配内置公钥后，更新页的 market_repo 和后台检查目标才会提供对应来源。此时资产 ID 仍为 0，自动安装不可用。首次点击在线升级时，市场下载真实资产，核对仓库、正数资产 ID、包内 ID、主机支持的架构、与已装包相同的架构、内置公钥签名、文件摘要和更高版本。安装成功才持久化来源。之后可开启自动更新。不能靠上传同名包、指定其他仓库或随包更换公钥取得绑定。
- 尚未发布更高版本时无需重新安装，等待新版即可。旧包未验签或缺失可信公钥记录时，先手动上传由同一内置密钥签名的正常包。手动重装会清除市场资产 ID。固定仓库 Latest API 返回 404 时更新检查记录 `update_status: "no_release"`，不计为失败，内存缓存 15 分钟。后台检查与基座自动检查独立。
- 源码入口为 `internal/rpkghost/own_plugins.go`、`manager.go`、`internal/app/own_packages.go`、`internal/server/market.go` 和 `market_updates.go`。

## 国内镜像与重定向

- 自有构建不使用 dl.zteplus.org 的 CDN 或 market-api。基座对 `https://github.com/kongjue/knet/releases/` 下不含查询参数的清单先直连，再错峰尝试 gh-proxy.org、edgeone.gh-proxy.org、gh-proxy.com。每个候选都要求自有签名和允许的包地址。安装包优先使用成功的清单镜像，再试直连及其余镜像，逐次验证 SHA-256。候选全部失败则停止。自定义分发站不自动套 GitHub 镜像。镜像仍可看到公开的请求路径。
- 基座 `remoteCheckRedirect` 与 `adfeeds.go` 允许最多三次重定向，每跳校验公网 HTTPS、443、无用户信息和片段、URL 最长 4096 字节，跨主机清理 Authorization 和 Cookie。release-assets.githubusercontent.com 和 objects.githubusercontent.com 可通过公网策略，仍取决于 DNS、证书和网络可达性。
- 插件市场元数据直接请求 api.github.com，保留市场缓存。合法的 GitHub browser_download_url 与 SHA-256 digest 齐备时，可按 edgeone.gh-proxy.org、gh-proxy.org、gh-proxy.com 顺序尝试并验摘要，再回退 GitHub 资产 API。直接 API 仅二进制请求可重定向，最多三次，只允许上述两个 githubusercontent 下载域。镜像最多五次，还允许镜像自身和 github.com。均需 HTTPS。

以上为源码行为和离线验证范围，未对真实 GitHub Release 或路由器做联网验收。

## 版本渠道（稳定版 / 测试版）

- **默认渠道**：所有新老设备默认使用 `stable`（稳定版），旧配置缺省或包含未知渠道值时自动迁移为 `stable`。
- **渠道范围**：
  - `stable`：基座读取 `https://github.com/kongjue/knet/releases/latest/download/manifest.json`（并拒绝 `product_version` 带预发布后缀的清单）；界面读取 `kongjue/knet` 的 `/releases/latest`（拒绝 draft 与 prerelease）。
  - `beta`：基座通过官方 `https://api.github.com/repos/kongjue/knet/releases?per_page=20` 筛选非草稿、合法 SemVer 且包含已上传 `manifest.json` 资产的正式版与测试版，按 SemVer 2.0.0 选取最高版本后，从规范地址 `https://github.com/kongjue/knet/releases/download/<tag>/manifest.json` 下载并执行相同的 Ed25519 验签、哈希、架构与包内标记校验；界面对 `kongjue/knet` 同理拉取 `/releases?per_page=20` 筛选匹配本机架构的最高 SemVer（含正式版与 Beta）。
  - **独立代理插件**：`kongjue/knet-proxy` 在插件管理页独立管理，默认保持 `stable` 渠道，不随系统更新渠道切换而自动升级。
  - **安全约束**：切换渠道不触发重启、不自动降级、不自动安装；处于 `beta` 渠道或遇到预发布包时禁用后台自动安装；用户从测试版切回稳定版时若本地版本高于最新稳定版，只展示真实版本提示而不降级；测试渠道列表不可用时回退检查稳定版并展示明确提醒。
- **Mac 开发与离线构建验证**（不读取私钥、不推送发布）：
  - 基座检查与交叉编译：在 `src/zteplus` 执行 `GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go vet ./...`、`go test ./...`，以及 `GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -trimpath ...` + `xz -9e --check=crc32 -k`。
  - 工具箱检查：在 `companion` 执行 `go vet ./... && go test ./... && node core/localui/testdata/knet_flow.js`。
  - 签名与正式 Release 仅由负责人在验收候选后使用独立父目录的离线签名密钥完成。

## 单二进制内置面板构建（`-tags embed_console`）

- 前端仍在 `src/console/dist/` 构建，随后运行 `node scripts/stage-embedded-console.mjs` 将全部静态资源按 gzip level 9 预压缩到 `src/zteplus/web/console_dist/`（已列入 `.gitignore`）并写入 `console-meta.json`。
- 运行 `node scripts/candidate.mjs all` 或 `build-sr1010.ps1` 时自动传入 `-tags embed_console`，将预压缩面板与 28 KiB 救援页一并打入单一 `knet-arm64` ARM64 ELF，再经 `xz -9e --check=crc32` 压缩为唯一的 `knet-arm64.xz`（上限 8 MiB）。
- 首次通过工具箱安装该 `knet-arm64.xz` 后，访问 `:9099` 即可直接进入完整管理面板，日常升级与「恢复上一版」均原子覆盖基座与界面，同时保留 `/ui/rescue` 兜底；已装旧版 `/Plugin/zteplus` 的路由器在线升级时仍自动兼容落盘。
