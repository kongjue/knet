# 参与开发

> 使用 AI 编程助手参与开发？请先阅读 [AGENTS.md](AGENTS.md)。

感谢你愿意一起改进 KNet Console！KNet 把底层基座、管理面板和代理插件拆成了三个仓库，提交 Issue 或 PR 前请先核对目标仓库：

## 改哪里，提哪边？（仓库分流速查表）

| 你要做的改动 / 反馈的问题 | 提交到哪个仓库 | 常见目录 |
| --- | --- | --- |
| 管理面板页面样式、组件交互、手机端布局、深浅主题、机身/网口图、中英文翻译、模拟演示数据 | **[kongjue/knet-console](https://github.com/kongjue/knet-console)**（当前仓库） | `src/`、`mock/`、`demo/` |
| 路由器后台逻辑、能力探测接口、双宽带引擎、限速/断网执行、DNS/去广告、插件宿主、在线更新验签、内置救援页（`/ui/rescue`）、安装工具箱（`KNet-Tool`）或新机型底层适配 | **[kongjue/knet](https://github.com/kongjue/knet)** | `src/zteplus/`、`companion/` |
| 分流代理核心、订阅解析、规则自动更新、转发性能 | **[kongjue/knet-proxy](https://github.com/kongjue/knet-proxy)** | `src/`、`geosite/` |
| **跨仓库改动**（既要新接口又要改面板） | 先在 **[kongjue/knet](https://github.com/kongjue/knet)** 更新 `docs/console-contract/` 与后端 PR，再在本仓库提配套前端 PR 并互贴链接 | — |
| **拿不准该提哪边** | 统一先在 **[kongjue/knet](https://github.com/kongjue/knet/issues)** 开 Issue，维护者会协助分流 | — |

---

## 报告问题

报告问题时请写明机型、固件版本、基座和界面的版本、复现步骤、预期和实际结果。请用模拟数据，移除密码、密钥、订阅、网络地址、设备标识和日志里的个人信息。安全问题见 [SECURITY.md](SECURITY.md)。

## 提交代码前自检

- 请运行 `pnpm test`、`pnpm run build` 和 `pnpm run check:privacy`。
- 界面或布局变化请附**模拟数据**截图（深浅色或手机端酌情提供），不得包含真实家庭网络数据。
- 涉及接口或能力字段变动，请确认与 [knet 的接口约定](https://github.com/kongjue/knet/tree/main/docs/console-contract) 一致。
- 保留 `LICENSE` 和 `NOTICE.md`，不得引入来源不明的第三方品牌图标或产品图。
- 请区分离线/模拟测试和真机验证；真机验证请注明机型和固件，并更新 [功能说明](docs/FEATURES.md) 里的状态。
