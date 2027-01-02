# AGENTS.md — KNet Console 管理面板（`kongjue/knet/src/console`）

## 1. 工作范围

先阅读[根目录指引](../../AGENTS.md)。面板、模拟数据和演示站位于本目录。基座与救援页在 `../zteplus/`，工具箱在 `../../companion/`。代理插件本体单独维护于 `kongjue/knet-proxy`。

接口或能力字段变化时先更新[接口契约](../../docs/console-contract/README.md)与后端，再在同一 PR 中提交面板改动与测试。

## 2. 本目录结构

- `src/features/`：各业务功能页面与面板模块（网络、设备、双宽带、DNS、代理、设置与更新等）。
- `src/engine/`：与 KNet 基座通信的 API 层、桥接逻辑、能力解析与状态适配。
- `src/components/`：通用 UI 组件、无品牌硬件图形与机身/网口视图组件。
- `mock/`：本地离线模拟数据（纯虚构脱敏数据）。
- `demo/`：独立演示站点入口与构建配置（`pnpm run demo` / `pnpm run demo:build`）。
- `package/`：`.kpkg` 界面插件包清单模板与发布元信息。
- `scripts/`：隐私扫描（`check:privacy`）、打包（`pack`）与包校验（`check:package`）脚本。
- `tests/`：离线单元测试（`node --test`）。
- `vendor/`：内嵌第三方源码（如 `vendor/liquid-glass/`，须保留其原有许可）。
- 文档与合规文件：[docs/FEATURES.md](docs/FEATURES.md)、[CONTRIBUTING.md](CONTRIBUTING.md)、[LICENSE](LICENSE)、[NOTICE.md](NOTICE.md)、[SECURITY.md](SECURITY.md)。

## 3. 硬性红线（不可突破）

- **严格按能力接口三态渲染**：所有功能显隐与引导必须以 `GET /api/v1/capabilities` 返回为准（契约见 [knet `docs/console-contract`](https://github.com/kongjue/knet/blob/main/docs/console-contract/README.md)），禁止按版本号或机型名硬编码猜测功能：
  - `available`：正常展示入口与操作；
  - `disabled`：保留入口，展示中文 `message` 与引导；遇到未知 `reason` 时仍按 `state` 处理并展示 `message`；
  - `unsupported`：隐藏功能入口；
  - 缺失能力键按隐藏处理，未知字段或未知能力直接忽略；
  - 接口 5xx 或断网时提示错误与重试，**不得当作 `unsupported`**；
  - 设备未提供专属机身图（省略 `device.chassis`）时，自动回退到通用机身图，**不得套用 SR1010 机身图**。
- **界面试用与契约兼容**：
  - 仅在页面渲染完成且登录态与 `capabilities` 均已获取后，且当前处于试用态时，才调用 `POST /api/v1/console-ui/confirm`；
  - 保留 `package/` 契约版本声明与构建产物 `<meta name="console-ui">` 标记，不破坏基座 120 秒试用与版本比较逻辑（版本新旧判断以基座返回为准）。
- **版权、商标与许可合规**：
  - **严禁引入来源不明的第三方品牌 Logo、运营商标志或设备产品照片**；硬件与线路展示使用项目原创或无品牌中性图形；
  - 完整保留 [`LICENSE`](LICENSE)（MIT）与 [`NOTICE.md`](NOTICE.md)，不得删改上游版权与许可条款；新增依赖或内嵌资源须同步核实并更新 `NOTICE.md`。
- **零外链与零遥测**：禁止引入任何外部 CDN 脚本、外部字体链接、第三方统计或遥测上报；运行期静态资源必须完全自包含、离线可用。
- **纯模拟数据与隐私底线**：所有测试、`mock/`、`demo/` 及 PR 截图必须使用脱敏模拟数据；**严禁真实家庭网络数据**（公网 IP、宽带账号、密码、MAC 地址、设备序列号、个人设备备注、订阅链接等）入库或出现在截图中。

## 4. 提交前自检与 PR 要求

在 `src/console/` 下执行以下本地命令：

```sh
pnpm test
pnpm run build
pnpm run check:privacy
```

涉及插件打包、演示站点或代码规范改动时，补充检查：

```sh
node scripts/check-package.mjs --stage-only --skip-build
pnpm run lint
pnpm run demo:build
```

PR 检查清单：
- **界面/布局/主题改动**：附上使用**脱敏模拟数据**生成的截图（桌面端、手机端或深浅色按需补充）。
- **契约一致性**：涉及接口或能力字段变动，确认已与 `kongjue/knet` 的 `docs/console-contract/` 保持一致并纳入同一 PR。
- **验证分级**：在 PR 说明中严格区分**离线/模拟测试**与**真机验证**；真机验证须写明机型、后台型号和固件版本，并同步更新 [docs/FEATURES.md](docs/FEATURES.md)。
- 其余贡献与安全说明见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [SECURITY.md](SECURITY.md)。
