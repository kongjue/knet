# 参与开发

> 使用 AI 编程助手参与开发？请先阅读 [AGENTS.md](AGENTS.md)。

基座与管理面板在 [kongjue/knet](https://github.com/kongjue/knet) 共同开发。面板位于 `src/console/`，基座与救援页位于 `src/zteplus/`。新增接口时在同一个 PR 更新[接口契约](../../docs/console-contract/README.md)、后端、面板和测试。代理插件本体问题请提交给 [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy)。

## 报告问题

报告问题时请写明机型、固件版本、基座和界面的版本、复现步骤、预期和实际结果。请用模拟数据，移除密码、密钥、订阅、网络地址、设备标识和日志里的个人信息。安全问题见 [SECURITY.md](SECURITY.md)。

## 提交代码前自检

- 在 `src/console/` 下运行 `pnpm test`、`pnpm run build` 和 `pnpm run check:privacy`。
- 界面或布局变化请附**模拟数据**截图（深浅色或手机端酌情提供），不得包含真实家庭网络数据。
- 涉及接口或能力字段变动，请确认与 [knet 的接口约定](https://github.com/kongjue/knet/tree/main/docs/console-contract) 一致。
- 保留 `LICENSE` 和 `NOTICE.md`，不得引入来源不明的第三方品牌图标或产品图。
- 请区分离线/模拟测试和真机验证；真机验证请注明机型和固件，并更新 [功能说明](docs/FEATURES.md) 里的状态。
