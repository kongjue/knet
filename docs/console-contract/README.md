# 基座与界面的约定 1.2

基座（Go 后台 + 救援页）和控制台界面（`web-homelab`，装成 `kind:"page"` 插件包）只通过这里写的接口配合。改这个文件要先经主对话同意，两边不得各自扩展。

版本是 `主.次`。加字段或加能力：次版本加 1。删字段或改含义：主版本加 1。界面忽略不认识的字段和能力。1.2 在 1.0/1.1 基础上向后兼容地新增版本渠道字段与统一系统更新辅助接口（界面包仍可声明 `min_minor: 0` 以兼容旧基座并在 404 时平滑降级）。

## 1. `GET /api/v1/capabilities`

登录后可读。只读内存里的状态：不登录原厂后台，不探测网络，不调用插件。完整例子见 [capabilities.example.json](capabilities.example.json)。

- `state`：`available` 能用；`disabled` 支持但没开、没装、没配置或暂时故障；`unsupported` 硬件、固件或基座做不到。
- 非 `available` 时必有 `reason`（给程序）和 `message`（中文，给人看）。
- 必须按**实际探测结果**报告。没读到时报 `disabled` + `not_checked`，不能报不支持。
- 缺少的能力键按 `unsupported` 处理；不认识的 `reason` 按 `state` 处理并显示 `message`。

| reason | state | 界面 |
|---|---|---|
| `not_enabled` `not_installed` `stopped` | disabled | 显示页面和开启 / 安装 / 启动入口 |
| `needs_password` `wrong_password` | disabled | 引导填写原厂后台密码 |
| `starting` `not_checked` | disabled | 显示“正在准备”，不说不支持 |
| `error` | disabled | 显示 message 和重试 |
| `hardware` `firmware` `host` | unsupported | 隐藏入口 |

能力键（1.0）：`dual_wan` `mesh` `wifi_radio` `device_schedule` `device_quota` `device_rate` `device_filter`（单台设备关过滤） `diagnose` `home_alerts` `dns_filter` `dns_optimizer` `firewall` `history` `speedtest` `wol` `usb_storage` `ai_mcp` `plugins` `console_ui` `proxy`。

`proxy` 另有 `active` 和 `providers[]`。`process`：`running|starting|stopped|failed`；`traffic`：`active|paused|inactive|unknown`（后台采样，读接口时不调用插件）。`adapter` 是插件数据接口的格式，目前支持 `knet-proxy/1`（并向下兼容 `zteclash/1`）；界面不认识时只显示名称、版本、启停和“打开插件页面”。

`device.ports[].role` 是当前实际用途：`wan|wan2|lan`。`device.chassis` 是机箱图编号，目前只有 `sr1010`，没有对应图时省略，界面用通用图。

`base.product_version` 是产品版本，给人看，从 0.8.0 开始。`base.version` 是兼容版本，沿用上游，插件的 `min_host_version` 和接口判断只看它；`base.upstream` 是它对应的上游版本。没有 `product_version` 的是更早的构建，界面改为显示 `version`。界面不要用版本号判断功能，也不要靠 `-homelab` 后缀认基座。

返回 404 表示基座太旧：界面进入兼容模式，照常显示能用的页面并提示。401 走登录；5xx 或断网显示重试，不能当成不支持。

## 2. 界面包

普通 `kind:"page"` 清单，再加：

```json
"console": { "contract_major": 1, "min_minor": 0 }
```

安装包文件名用 `.kpkg`；内部格式与 `.rpkg` 相同，基座两种都接受（大小写不限）。

有 `console` 才能设为默认界面。文件由基座在 `/` 提供，界面仍使用根路径（`/assets/…`、`/clients`）。包里的 `index.html` 含 `<meta name="console-ui" content="<id>@<version>+<revision>">`，界面用它判断页面是否已更新。

## 3. 默认界面

基座不含完整界面，只内置一个很小的**救援页**。平时给用户看的是已确认的界面包；没有可用的界面包时才给救援页。

基座保存已确认界面的编号和包校验值，并按校验值找文件：先看当前安装的包，再看保留的上一版（`pkg.prev`）。所以装了新版界面后，**在新版确认正常之前继续使用上一版**。

都要登录；写操作带 `X-CSRF-Token`。

### `GET /api/v1/console-ui`

```json
{
  "active": { "id": "knet-console", "version": "1.0.0", "revision": 1 },
  "options": [{
    "id": "knet-console", "name": "KNet Console", "version": "1.0.1", "revision": 2,
    "publisher": "…", "signature": "signed_unverified",
    "compatible": true, "message": "", "confirmed": false, "needs_password": false
  }],
  "trial": { "id": "knet-console", "token": "…", "expires_at": 1798540000 },
  "last_fallback": { "id": "knet-console", "reason": "not_confirmed", "message": "新界面 2 分钟内没有确认正常", "at": 1798540000 }
}
```

`active` 是正在使用的已确认版本，没有时为 `null`。没有试用或退回记录时省略对应字段。`trial.token` 只返回给发起试用的浏览器。`confirmed` 表示当前安装的包就是已确认的那一份。

### 写操作

| 接口 | 请求 | 作用 |
|---|---|---|
| `POST /api/v1/console-ui/trial` | `{"id","password"}` | 开始试用 120 秒，只对本浏览器（Cookie）生效 |
| `POST /api/v1/console-ui/confirm` | `{"token"}` | 新界面确认正常，切换全局 |
| `POST /api/v1/console-ui/reset` | `{}` | 不再使用界面包，回到救援页 |

开始试用前基座会先备份设置。备份失败时返回 409 `pre_snapshot_failed`，不做任何改动；用户决定继续时，在原地址后加 `?snapshot=skip` 重发。升级基座、安装插件也是同样的规则。

`needs_password` 为 `false`（发布者与已确认的界面相同，且签名有效）时可以省略密码；第一次启用、换发布者或未签名时必须核对登录密码。

`reason`：`not_confirmed` `missing` `damaged` `incompatible` `safe_mode` `disabled`。

- 新界面在**页面画出来、登录状态和 capabilities 都读到之后**才发 confirm，且只在自己处于试用时发。
- 试用失败或超时：回到已确认的版本（当前包或上一版）；都没有时给救援页。
- 安全模式一律给救援页。
- 基座启动期间直接给已确认的界面；这时发起试用返回 409 `starting`，稍后可重试。
- `GET /ui/rescue`：给本浏览器设 Cookie 临时使用救援页，再跳到 `/`。`GET /ui/default` 清除它。两个地址不需要登录，不改全局设置。
- 缺失的 `/assets/*` 返回 404，不给 `index.html`。给救援页时 `/sw.js` 返回一个只注销自己并清理 `knet-shell-` 和旧的 `homelab-shell-` 缓存的脚本。

### 救援页

独立编写的单页，不依赖任何外部资源，能做：首次设置密码、登录；看版本、宽带和 DNS 是否正常、上次退回原因；上传并启用界面包；退回上一版界面或基座；停用全部插件、退出安全模式；恢复设置快照。不提供官方更新入口，不出现 ZTEPlus 的名称和标志；许可与来源说明放在页脚的二级入口里。

## 4. 更新

### 产品版本

下面这些字段都可以省略；省略表示官方版或产品版本出现之前的构建。`*_product_build` 是构建号，UTC 时间如 `202612291530`，只用来区分同一产品版本的不同构建。

| 接口 | 字段 |
|---|---|
| `GET /api/v1/status`、设置快照 | `product_version` |
| `GET /api/v1/system/update` | `product_version` `product_build`；`backup` 里同名 |
| 其中的 `state`（更新记录） | `previous_product_version` `previous_product_build` `target_product_version` `target_product_build` |
| 其中的 `last_check` | `current_product_version` `current_product_build` `latest_product_version` `latest_product_build` |
| 升级预检 | `product_version` `product_build`（安装包） `current_product_version` `current_product_build`（正在运行） |

新旧顺序由基座判断：先比产品版本，再比构建号，没有产品版本的旧构建最旧。界面直接用 `has_update` 和预检里的 `version` 检查，不要自己比较。

更新源的 `manifest.json` 要写 `product_version` 和 `product_build`，`version` 写兼容版本。两个新字段写了就计入 `manifest_signature`：在 `build=` 行后依次加 `product_version=` 和 `product_build=` 两行。安装包内嵌的版本必须和清单一致。

### 更新顺序

先基座，后界面。界面需要的次版本高于基座时，基座报 `compatible:false` 和“界面需要更新的基座，请先升级基座”。

### 版本渠道（1.2 新增）

- 渠道值固定为 `stable`（稳定版，默认）与 `beta`（测试版）。旧配置为空或未知值时自动按 `stable` 处理。
- 通过 `PATCH /api/v1/system/update` 传入 `{"channel":"stable"|"beta"}` 切换渠道；非法值返回 400。**切换渠道本身绝不触发重启、绝不自动降级、绝不自动安装**。
- 响应新增向后兼容字段：
  - `GET /api/v1/system/update`：`channel`、`available_channels`、`is_prerelease`、`channel_fallback`、`channel_message`。
  - `POST /api/v1/system/update/check`：`channel`、`latest_is_prerelease`、`channel_fallback`、`channel_message`。
  - `GET /api/v1/rpkg` 与 `POST /api/v1/rpkg/check-updates`：`update_channel`、`update_comparison`、`latest_is_prerelease`、`channel_fallback`；即使状态为 `current`，也会保留 `latest_version` 以便前端在运行测试版切回稳定版时（`comparison < 0`）展示真实版本提示而不降级。
  - `POST /api/v1/rpkg/market`：请求可带 `channel`，响应可带 `channel`、`prerelease`、`channel_fallback`。仅官方固定仓库允许 `beta`，且系统渠道切换仅作用于基座（`kongjue/knet`）与系统界面（`kongjue/knet`）；代理插件（`kongjue/knet-proxy`）默认保持 `stable` 独立管理，第三方插件始终为 `stable`。测试版与预发布版本永不自动后台安装。
- 缓存按渠道独立隔离（基座内存按 `channel` 分桶，市场按 `repo@channel` 分桶）。当 `beta` 渠道列表接口暂时不可用时，回退检查官方稳定版并上报 `channel_fallback: true` 与中文 `channel_message`。

### 统一系统更新与服务端安装包识别（1.2 新增）

- `POST /api/v1/system/update/inspect-package?scope=system|plugin&storage=internal|usb`：
  - 需登录与 `X-CSRF-Token`。**严禁仅靠文件名扩展名判断类型**，服务端直接校验文件头魔数（XZ `\xfd7zXZ\x00`、Gzip `\x1f\x8b` / Tar `ustar`）、解压 ELF 架构与内嵌标记、RPKG 签名与 `manifest.json` 元数据。
  - `scope=system`（默认）：仅接受系统基座（`kind: "base"`）与系统界面包（`kind: "console_ui"`，含合约兼容阻塞校验）；若上传代理插件或普通插件返回 409 `wrong_target` 并引导前往插件管理页；伪包、损坏包或格式不明返回 400 `invalid_package`。
  - `scope=plugin`：接受代理插件（`kind: "proxy_plugin"`）与普通插件（`kind: "plugin"`，含普通第三方 `page` 插件）；若上传基座或系统界面包返回 409 `wrong_target` 并引导前往系统更新页。
- `GET /api/v1/system/update/plan` & `POST /api/v1/system/update/tx`：
  - 每次仅允许一个组件。两项均有更新时保留各自版本信息，更新计划只返回基座，`staged=false`。基座确认后会回收旧包，界面须重新检查并单独发起，不能承诺联合回退。
  - `start` 拒绝多项或重复组件（409）。旧双组件记录保留原阶段及目标供核对，禁止继续、覆盖或组合恢复。确认没有待确认的基座或界面试用后，可用 `clear` 仅清除记录，再独立检查。记录损坏时禁止写入。高级选项和救援页保留独立恢复能力。


## 5. AI 工具权限（1.1 新增可选字段）

能力键仍为 `ai_mcp`。读取 `GET /api/v1/ai` 时，`allow_update` 表示用户是否单独授权 AI 执行受控更新/试用相关工具（默认关闭）。`update_tools` 是需要这项授权的工具数，`tools[].update` 标记需要该授权的工具，省略表示否。只读的 `update_status` 与 `console_status` 不需要这项授权。

- 受 `allow_update` 保护的工具包括基座更新工具（`update_check`、`update_apply`、`update_rollback`）以及界面包受控试用与回退工具（`console_trial_start`、`console_trial_confirm`、`console_rollback`）。写操作同时需要 `allow_write`，单项禁用仍然生效，且默认 `dry_run: true` 预览。
- `console_rollback` 默认模式可取消正在进行的 MCP 试用。回退安装包必须显式指定 `mode="package_rollback"` 和 `dry_run=false`，避免重复取消时误回退。确认令牌仅在原 120 秒窗口内允许幂等重放。
- 界面包 MCP 试用严格复用既有 120 秒试用窗、签名校验、兼容性与 `index.html` 元数据核验、变更前快照以及 `needs_password` 规则：仅允许已验证签名且与当前已确认界面同发布者的界面包由 MCP 启动试用；首次启用、更换发布者或未验证签名必须由用户在面板/救援页输入面板密码完成，MCP 绝不接收密码或外部下载地址。
- 界面继续兼容 1.0。仅在能力可用、接口已开启、密钥已配置、授权状态明确且存在对应工具时展示更新开关。不要按版本号推测授权。
- 缺少能力或不支持时隐藏入口。暂时读不到状态时显示提示并允许重试，不能用缓存确认授权。授权上下文变化时取消尚未提交的确认。
- 修改 `allow_update` 使用现有的会话和 CSRF 保护的 `PATCH /api/v1/ai`。仅开启这一项不授予安装、试用或回退权限。安装、试用和回退还需要 `allow_write`，单项禁用仍然生效。撤销密钥后清除更新授权。

## 端口趋势的当前采样

`GET /api/v1/metrics?history=1&open_bucket=1` 在每个端口的 history 末尾附加当前五分钟窗口的临时平均速率，示例见 [metrics.example.json](metrics.example.json)。时间为窗口首次采样时间，速率按累计字节和实际采样时长计算。没有有效增量或时长不足时省略。每次刷新替换序列，避免重复累加。仅传 history=1 仍只返回已结算点。旧基座可忽略新参数，WAN 历史不变。

## 单二进制内置面板（`embed_console`）

- 当基座以 `-tags embed_console` 构建时，管理面板经预 gzip 压缩（`src/zteplus/web/console_dist/*.gz`）直接随基座二进制内置；客户端支持 `Accept-Encoding: gzip` 时零拷贝直出压缩流，不支持时自动解压返回。
- 首次启动访问 `/` 即直接进入完整 KNet 管理面板，无需再单独安装 `knet-console.kpkg`；访问 `/ui/rescue` 或进入安全模式时仍回退至内置 28 KiB 救援页，访问 `/ui/default` 返回完整面板。
- `GET /api/v1/console-ui` 返回 `embedded: true` 与 `active.embedded: true`；`GET /api/v1/system/update/plan` 返回 `ui.embedded: true`，在线更新与「恢复上一版」均按单包 `knet-arm64.xz`（压缩上限 8 MiB，同时兼容旧版 `zteplus.xz` 落盘路径）原子同步基座与内置界面。
- `POST /api/v1/system/update/inspect-package?scope=system` 在内置模式下拒绝单独上传旧版 `knet-console.kpkg` 并提示直接上传 `knet-arm64.xz`；后台插件市场检查自动跳过遗留的 `knet-console` / `homelab-ui`，代理插件 `knet-proxy`（兼容旧 ID `zteclash`）仍在插件页独立管理。

## 系统电源与服务重启

- `GET /api/v1/system/info` 在 `features` 中通过 `service_restart` 和 `system_reboot` 两个布尔字段宣告当前运行环境是否支持安全重启；未宣告或为 `false` 时前端隐藏对应入口。
- `POST /api/v1/system/restart` 与 `POST /api/v1/system/reboot` 需要管理员会话与 CSRF 校验，请求体须显式传 `{"confirm": true}`（绝不暴露给 MCP）。当处于更新试运行、系统更新事务、备份恢复或插件安装中时返回 `409` 拒绝；成功返回 `202 Accepted` 并在响应刷出后先安全保存数据再执行服务重载或系统重启。
