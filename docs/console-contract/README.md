# 基座与界面的约定 1.1

基座（Go 后台 + 救援页）和控制台界面（`web-homelab`，装成 `kind:"page"` 插件包）只通过这里写的接口配合。改这个文件要先经主对话同意，两边不得各自扩展。

版本是 `主.次`。加字段或加能力：次版本加 1。删字段或改含义：主版本加 1。界面忽略不认识的字段和能力。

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

`proxy` 另有 `active` 和 `providers[]`。`process`：`running|starting|stopped|failed`；`traffic`：`active|paused|inactive|unknown`（后台采样，读接口时不调用插件）。`adapter` 是插件数据接口的格式，目前只有 `zteclash/1`；界面不认识时只显示名称、版本、启停和“打开插件页面”。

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

## 5. AI 工具权限（1.1 新增可选字段）

能力键仍为 `ai_mcp`。读取 `GET /api/v1/ai` 时，`allow_update` 表示用户是否单独授权 AI 检查基座更新，默认关闭。`update_tools` 是需要这项授权的工具数，`tools[].update` 标记需要该授权的工具，省略表示否。只读的 `update_status` 不需要这项授权。

- 界面继续兼容 1.0。仅在能力可用、接口已开启、密钥已配置、授权状态明确且存在对应工具时展示更新开关。不要按版本号推测授权。
- 缺少能力或不支持时隐藏入口。暂时读不到状态时显示提示并允许重试，不能用缓存确认授权。授权上下文变化时取消尚未提交的确认。
- 修改 `allow_update` 使用现有的会话和 CSRF 保护的 `PATCH /api/v1/ai`。仅开启这一项不授予安装或回退权限。安装和回退还需要 `allow_write`，单项禁用仍然生效。撤销密钥后清除更新授权。
