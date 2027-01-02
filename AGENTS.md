# AGENTS.md — KNet 基座、面板与工具箱（`kongjue/knet`）

本文件面向 AI 编程助手（Claude Code、Codex、Cursor、Windsurf、Antigravity 等）。修改代码或撰写文档前，请先确认仓库归属、目录边界与硬性红线。

## 1. 先核对仓库归属（别进错仓库）

KNet 按职责拆分为两个仓库，动手前先核对目标是否在当前仓库：

| 仓库 | 职责范围 | 常见目录 |
| --- | --- | --- |
| **`kongjue/knet`（当前仓库）** | 路由器基座、内置救援页（`/ui/rescue`）、安装工具箱（`KNet-Tool`）、接口契约、新机型适配 | `src/zteplus/`、`src/zteplus/web/rescue/`、`companion/`、`docs/console-contract/` |
| `kongjue/knet` | 管理面板 Web 界面（桌面与手机）、机身/网口图、中英文翻译、模拟演示数据 | `src/console/` |
| `kongjue/knet-proxy` | 可选分流代理插件（透明转发、订阅与规则更新、插件自带页） | `src/`、`geosite/`、`assets/` |

**跨仓库规则：**
- 接口或能力变更在同一 PR 更新 docs/console-contract/、后端、src/console/ 与对应测试。
- 拿不准归属时，优先建议在 `kongjue/knet` 开 Issue 分流。

## 2. 本仓库目录地图

- `src/zteplus/`：路由器 Go 控制面主程序，**纯 Go 标准库、零第三方依赖**（`src/zteplus/go.mod`）；内嵌救援页位于 `src/zteplus/web/rescue/`，发版/打包工具位于 `src/zteplus/cmd/`。
- `companion/`：KNet 安装工具箱（`knet-tool`，独立 `companion/go.mod`），含桌面三步向导、`assist`、`install-mcp` 与 CLI。
- `docs/console-contract/`：基座与控制台接口契约与示例 JSON（见 [README.md](docs/console-contract/README.md)）。
- `docs/`：核心文档，包括 [COMPATIBILITY.md](docs/COMPATIBILITY.md)、[ADAPT-WITH-AI.md](docs/ADAPT-WITH-AI.md)、[FEATURES.md](docs/FEATURES.md)、[INSTALL.md](docs/INSTALL.md)、[INSTALL-WITH-AI.md](docs/INSTALL-WITH-AI.md)、[RELEASE.md](docs/RELEASE.md)。
- `skills/`：面向 AI 的路由器运维技能文件。
- `hot/`：开发期热推送与运行辅助脚本。
- `build-sr1010.ps1`：SR1010（Linux ARM64）基座构建脚本；`release.pub`：自有发布 Ed25519 公钥。

## 3. 硬性红线（不可突破）

- **免刷机与存储边界**：不得修改原厂系统分区，完整保留原厂固件与硬件加速能力；严守 `/Plugin` 剩余空间 `>= 2.5 MiB` 的安全阈值。
- **基座零第三方依赖**：`src/zteplus/go.mod` 必须保持纯 Go 标准库、零第三方依赖；工具箱的外部依赖仅允许放在 `companion/go.mod`。
- **安全与回退机制不得放宽**：
  - 不得弱化或跳过原厂配置冷备及备份校验；
  - 不得放宽 Ed25519 清单/包验签与版本防降级校验；
  - 不得削弱或移除新界面 120 秒试用自动退回机制；
  - 保持安装 MCP 工具 `knet_open_installer` **零参数**，密码仅由用户在本机界面输入，不得经 AI、命令行参数、环境变量或日志传递。
- **能力接口如实探测**：`GET /api/v1/capabilities` 必须按真实探测结果上报；探测不到或读取失败时上报 `disabled` + 具体 `reason`（如 `not_checked` / `error`）与中文 `message`，**不得报 `unsupported`，不得假装 `available`**，不得按机型硬编码猜测能力。
- **不破坏已验证机型**：任何改动不得回归或破坏中兴星云 MAX（`ZXSLC SR1010`，固件 `V1.0.0.2B7.8000`）既有行为。
- **100% 离线测试**：所有单测必须 100% 离线可运行，不得连接真实路由器或依赖外部真实设备。
- **隐私与访问控制底线**：严禁将密码、私钥/签名种子、真实 `config.bin`、原始备份、MAC 地址、序列号、公网 IP 等信息写入代码、测试或文档；**禁止编写绕过设备访问控制或提权的步骤与代码**。

## 4. 新机型适配指引

1. 先完整阅读 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) 与 [docs/ADAPT-WITH-AI.md](docs/ADAPT-WITH-AI.md)，分清“未测试”与“硬件不支持”。
2. 以脱敏样例（fixture）与离线单测先行，覆盖型号识别、解析逻辑、能力上报与读取失败回退。
3. 在 PR 与文档中**严格区分“离线/模拟测试”与“真机验证”**；真机验证必须写明机型、后台型号和固件版本，并同步更新 [docs/FEATURES.md](docs/FEATURES.md)。

## 5. 提交前自检

在提交改动或给出完成结论前，按涉及目录运行对应自检命令：

```sh
# 基座（src/zteplus 目录）
go test ./...
```

Windows 环境补充交叉编译静态检查（PowerShell）：

```powershell
Push-Location src/zteplus
$env:GOOS='linux'; $env:GOARCH='arm64'; $env:CGO_ENABLED='0'
go vet ./...
Pop-Location
```

```sh
# 工具箱（companion 目录）
go vet ./...
go test ./...
node core/localui/testdata/knet_flow.js
```

检查清单：
- 涉及接口或能力字段变动：已同步更新 [`docs/console-contract/`](docs/console-contract/README.md) 文档与示例 JSON。
- 涉及发布、签名或更新逻辑：已对照 [docs/RELEASE.md](docs/RELEASE.md) 核验边界条件。
- 已确认改动中无真实隐私数据、私钥或未脱敏备份（安全提报见 [SECURITY.md](SECURITY.md)，通用规范见 [CONTRIBUTING.md](CONTRIBUTING.md)）。

## 6. 文档与发版说明规范

- **叙事与署名**：文档标题与简介讲 KNet 自身定位与功能；上游来源署名、改动对比与致谢统一放在文末“来源与改动”与“致谢”部分。
- **发版说明**：按 **新功能 / 体验优化 / 问题修复** 分组（仅保留有内容的组），使用面向用户的人话短句，不堆砌内部实现细节；清单内说明不超过 4000 字符。

面板开发先阅读 [src/console/AGENTS.md](src/console/AGENTS.md)。版本与离线构建见 [整合记录](docs/MONOREPO.md)。本地候选只执行无签名暂存检查。
