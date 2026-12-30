# KNet Console 版本渠道、统一系统更新与 Mac 开发/测试/回滚指南

本文档面向参与 `kongjue/knet-console` 与 `kongjue/knet` 联动开发的维护者，说明版本渠道策略、统一系统更新交互、插件管理职责划分，以及在 macOS 上的开发、离线测试、构建与回滚验证步骤。

## 1. 功能与职责边界

### 统一「系统更新」页（设置 → 系统更新）
- **管理范围**：仅管理**系统基座**与**控制台界面**；代理插件已彻底移至「插件管理」页独立管理，避免强行绑版本或扩大升级范围。
- **版本渠道**：
  - 默认「稳定版（`stable`）」，可选「测试版（`beta`）」。
  - 切换渠道立即重新执行只读版本检查，**绝不触发重启、绝不自动降级、绝不自动安装**。
  - 测试版渠道可看到官方正式版与 Beta 预发布版；若用户已安装 Beta 后切回稳定版，页面明确提示当前运行测试版高于稳定版、不会自动降级。
  - 若测试渠道接口暂时不可用，后端安全回退检查稳定版并在页面展示明确提醒。
- **统一入口**：
  - 主界面以小字分别展示 `基座 vX.Y.Z · 界面 vA.B.C`（不强制同一版本号）。
  - 只有一个主更新入口（检查更新 / 立即更新）、一个统一「选择安装包」入口与一个可信「恢复上一版」入口。
  - 详细组件版本、变更日志与高级单组件恢复入口收起在「查看更新详情与高级选项」中；救援页（`/ui/rescue`）继续完整保留单组件恢复能力。
- **服务端可信包识别**：
  - 上传文件经 `POST /api/v1/system/update/inspect-package?scope=system` 由后端按文件头魔数（XZ / Gzip / Tar）、ELF 架构、Ed25519 签名与 `manifest.json` 校验识别，不依赖文件名扩展名或前端猜测。
  - 若误选代理插件或普通插件包，直接拒绝并提示前往「插件管理」页安装；伪包、篡改包或契约不兼容包直接阻断。
- **多组件更新与技术边界**：
  - 仅基座或仅界面有更新时只更新对应组件。
  - 基座和界面都有更新时，本次仅更新基座。基座手动或自动确认后回收旧包。请重新检查，再独立选择界面更新并完成 120 秒试用确认。界面失败不会触发基座回退。
  - 旧双组件批次停在原有记录，不自动续跑。核对当前版本、试用状态与可用备份后，可仅清除记录。清除不会安装、回退或恢复已回收的备份。日志损坏时停止统一更新，必要时从救援页单独恢复。

### 「插件管理」页
- **语义隐藏系统界面包**：通过 `src/features/plugins/pluginFilter.ts` 按语义识别系统界面包（`knet-console`、`homelab-ui`、当前活动/试用系统界面以及声明 `kind:"page"` + `manifest.console` 的包），从已安装列表、运行计数与普通插件市场结果中隐藏（不卸载、不破坏救援管理），同时完整保留普通第三方 `page` 插件。
- **真实代理插件独立管理**：`ZTEClash`（`zteclash` / `provides: proxy`）在已安装插件列表中清晰展示，支持独立检查更新、一键更新、查看日志、进入独立代理配置页与安全退回上一版（不暴露危险卸载入口）；代理插件默认跟踪稳定版，不因切换系统更新渠道而自动升级。
- **通用「选择安装包」本地安装/更新**：复用后端 `inspect-package?scope=plugin` + `installRpkgFile` + `PluginPackagePreviewModal`，按包内 ID 自动识别新装或更新、支持闪存/外接 U 盘选择与预检阻断，并拒绝误选的系统基座/界面包。

## 2. 跨仓接口契约对照

详见基座仓库 [`docs/console-contract/README.md`](../knet/docs/console-contract/README.md)（契约 1.2）：
- `GET / PATCH /api/v1/system/update`、`POST /api/v1/system/update/check`
- `GET /api/v1/system/update/plan`、`POST /api/v1/system/update/tx`
- `POST /api/v1/system/update/inspect-package?scope=system|plugin`
- `GET /api/v1/rpkg`、`POST /api/v1/rpkg/check-updates`、`POST /api/v1/rpkg/market`
- 旧基座（契约 1.0 / 1.1）兼容：界面包仍声明 `console: { contract_major: 1, min_minor: 0 }`；新接口返回 404 时前端自动回退本地兼容视图与既有预检接口。

## 3. macOS 本地开发、测试与构建验证

在独立工作树中操作，避免全局污染与触碰签名密钥：

```sh
# 1. 准备依赖（使用 Corepack 管理的 pnpm，按 pnpm-lock.yaml 严格锁定）
corepack pnpm --config.strict-dep-builds=false install --frozen-lockfile

# 2. 离线单元测试 + 生产构建 + 隐私扫描 + 演示站构建
corepack pnpm test
corepack pnpm run build
corepack pnpm run check:privacy
corepack pnpm run demo:build

# 3. 验证 .kpkg 打包与校验（仅使用临时开发密钥，严禁读取生产私钥）
# 先从 knet 仓库编译 rpkg 工具：go build -o /tmp/rpkg ./cmd/rpkg
node scripts/check-package.mjs --skip-build --rpkg /tmp/rpkg --out /tmp/knet-console-candidate.kpkg
```

## 4. 回滚验证清单

1. **仅界面更新后回退**：验证「恢复上一版」仅调用 `rollbackRpkg("knet-console")` 并重新进入 120 秒试用（刷新不会误落救援页），不触发基座重启。
2. **基座确认** 验证手动或自动确认后不再提供已回收的旧包。
3. **旧批次中断** 验证不提供继续更新界面或组合回退，清除记录不触发组件写入。
4. **高级/救援回退**：展开「查看更新详情与高级选项」可单独恢复基座或界面；极端异常时可通过 `/ui/rescue` 完成独立恢复或设置快照还原。
