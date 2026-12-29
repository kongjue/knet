# 参与开发

> 使用 AI 编程助手参与开发？请先阅读 [AGENTS.md](AGENTS.md)。

感谢你愿意一起改进 KNet！因为 KNet 把**底层基座、管理面板、代理插件**拆成了三个独立仓库，提交 Issue 或 PR 前请先用下面这张表确认目标仓库：

## 改哪里，提哪边？（仓库分流速查表）

| 你要做的改动 / 反馈的问题 | 提交到哪个仓库 | 常见目录 |
| --- | --- | --- |
| 路由器后台服务、能力接口（`/api/v1/capabilities`）、双宽带引擎、限速/断网执行、DNS/去广告、插件宿主、在线更新与验签 | **[kongjue/knet](https://github.com/kongjue/knet)**（当前仓库） | `src/zteplus/` |
| 内置救援页（`/ui/rescue`） | **[kongjue/knet](https://github.com/kongjue/knet)**（当前仓库） | `src/zteplus/web/rescue/` |
| 安装工具箱（`KNet-Tool`、三步向导、`assist` / `install-mcp`） | **[kongjue/knet](https://github.com/kongjue/knet)**（当前仓库） | `companion/` |
| **适配新的路由器型号/品牌**（探测、机型资料、脱敏测试样例） | **[kongjue/knet](https://github.com/kongjue/knet)**（当前仓库） | `src/zteplus/`、`companion/` |
| 管理面板页面样式、布局、手机端适配、机身图/网口图、中英文翻译、演示数据 | **[kongjue/knet-console](https://github.com/kongjue/knet-console)** | `src/`、`mock/`、`demo/` |
| 分流代理核心、订阅解析、节点测速、规则自动更新、转发性能 | **[kongjue/knet-proxy](https://github.com/kongjue/knet-proxy)** | `src/`、`geosite/` |
| **跨仓库改动**（既加了新接口，又要改面板页面） | 先在 **`kongjue/knet`** 更新 `docs/console-contract/` 与后端实现，再到 **`kongjue/knet-console`** 提配套前端 PR 并互相贴上链接 | — |
| **拿不准该提哪边** | 直接在 **[kongjue/knet](https://github.com/kongjue/knet/issues)** 开 Issue 即可，维护者会帮你分流 | — |

---

## 报告问题与适配新机型

- 报告问题时请写明机型、后台型号、固件版本、KNet 基座和控制台版本、复现步骤、预期和实际结果。请用模拟数据，移除密码、密钥、订阅、网络地址、设备标识和日志里的个人信息。安全问题见 [SECURITY.md](SECURITY.md)。
- 欢迎一起适配更多型号和品牌。可以先看 [AI 适配指引](docs/ADAPT-WITH-AI.md)，从核对机型资料、整理脱敏样例或补离线测试开始。反馈其他机型的结果，请按 [适配说明](docs/COMPATIBILITY.md#反馈其他机型的结果) 的清单写。

## 提交代码前自检

- 在 `src/zteplus` 下运行 `go test ./...`（Windows 可用 `GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go vet ./...` 检查交叉编译）；工具箱改动在 `companion` 下运行 `go test ./...`。
- 接口或能力字段变化，请同步更新 `docs/console-contract/` 的约定文档与示例 JSON。
- 请在 PR 描述里明确区分**离线/模拟测试**和**真机验证**；真机验证请注明机型和固件，并更新 [功能说明](docs/FEATURES.md) 里的状态。
