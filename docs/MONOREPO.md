# KNet 0.9 本地整合候选

基座、内置救援页、工具箱与面板共用提交和发行页，面板保留独立包、试用和回退。代理仍由独立仓库提供。此 Alpha 不用于真机。

## 离线构建

使用 Go（见各 go.mod）、Node 24、Corepack、pnpm 12.31.0 与 xz。在准备好依赖缓存的 Mac 上运行以下命令。

```sh
(cd src/console && corepack pnpm install --offline --frozen-lockfile --ignore-scripts --config.strictDepBuilds=false)
(cd src/console && corepack pnpm run lint && node --test tests/*.test.mjs && corepack pnpm run demo:build)
(cd src/zteplus && GOPROXY=off go test ./... && GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go vet ./...)
(cd companion && GOPROXY=off go vet ./... && GOPROXY=off go test ./... && node core/localui/testdata/knet_flow.js)
node scripts/candidate.mjs all
```

[版本配置](../versions.json) 中 product 为候选标签，base、console 为组件版本，host 为插件兼容版本。同步更新面板的 package.json 和 package/manifest.json。单独构建用 base 或 console，所选组件必须与产品标签匹配。每次输出到 dist-sr1010 下的新目录。build.json 记录提交和工作树状态。source-HEAD.tar.gz 只含已提交源码。若 dirty 为 true，必须从干净提交重建。checksums 仅供本地核对。console-stage.tar.gz 是暂存目录归档。签名与发布另见 [发布说明](RELEASE.md)。

## 安装与恢复

当前首次安装先用工具箱安装基座，设置面板密码后在救援页选择在线安装或手动上传已签名面板。工具箱的面板文件选择功能仅核对摘要。进入试用须用户授权，120 秒内未确认自动退回。已安装系统使用系统更新，旧来源首次切换可手动上传。仅本地撤销整合时切回原工作树，保留本分支历史。

后续可在工具箱中提供一次完整安装。先校验两份签名、兼容契约、架构及总空间预算，冷备和校验通过后安装基座，检查服务并由用户在本机完成首次设置，再经已授权的接口安装面板和试用。各阶段单独记录结果。面板失败保留救援页，重试前重新读取状态。不得把仅基座可访问标为整套成功。此流程尚未实现。

## 来源与改动

- 基座 37d477c、面板 a6c5808 对应各自 v0.8.4-beta.2。保留面板原提交历史，合入 MCP 试用与中断恢复 2a513e7、移动安装器 fca1520。固定 24h 逻辑已在面板基线中。
- [HomeLab OS 增量](https://github.com/imetn/homelab-os/compare/a8f47577803451fc0c06c89adb47c60551927747...e0ee0992efc6865684d2b0898bb89e41a5b47949) 的许可与素材见 [NOTICE](../src/console/NOTICE.md)。后续同步从 e0ee0992 开始记录提交范围、采用项、跳过项和验收结果。
- 采用最新速率保护、端口趋势前台刷新和窄屏末点展示。当前五分钟窗口由 KNet 的 [metrics 接口](console-contract/README.md) 提供。WAN 固定 24h 仍取已结算点。
- 局域网上传使用三路 2 MiB 分片、取消和限时清理。未在设备上测量吞吐。终端历史继续使用 KNet 自有窗口查询。
- 上游端口范围、温度、GeoIP、OpenClash、Deco 和交换机依赖不同采集或配置实现，未移植上游 Agent。日语、越南语、语言选择器及演示站自动发布暂缓。

## 致谢

感谢 ZTEPlus、HomeLab OS 及贡献者。第三方声明随各组件保留。
