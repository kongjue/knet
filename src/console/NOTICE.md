# 版权与第三方来源声明（NOTICE）

## 1. 上游来源项目与许可性质

- **来源项目**：HomeLab OS（<https://github.com/imetn/homelab-os>）
- **上游作者 / 版权方**：Ethan Zhao 及 HomeLab OS contributors（`Copyright (c) 2026 HomeLab OS contributors`）
- **原始导入点** `a8f47577803451fc0c06c89adb47c60551927747`。历史发行包仍以随包许可为准。
- **MIT 来源** 上游在 [`a04ca6f7acc3322e8d37de1e5ba1ee626d168542`](https://github.com/imetn/homelab-os/commit/a04ca6f7acc3322e8d37de1e5ba1ee626d168542) 切换为标准 MIT。本目录采用 [`e0ee0992efc6865684d2b0898bb89e41a5b47949`](https://github.com/imetn/homelab-os/tree/e0ee0992efc6865684d2b0898bb89e41a5b47949) 的 MIT 授权作为上游同步依据。两次提交的 [LICENSE](LICENSE) 内容完全一致，随包保留版权、许可和免责声明。
- 本次同步仅采纳适用于 KNet 的界面改动。上游 Agent 未引入。历史差异、第三方资源和商标不因上游换证而自动获得授权。基座继续遵循其各自的 GPL 许可。

## 2. 本项目（KNet Console，包编号 `knet-console`，源码位于 `src/console`）的主要修改

基于上述 HomeLab OS 提交，我们在 KNet Console（`src/console`）中完成了以下改动：

1. **后端接口适配**：新增 `src/engine/zteplusBridge.ts`、`src/engine/zteApi.ts` 及配套功能模块，将前端对接至 ZTEPlus 路由器基座接口（登录态与 CSRF、双 WAN 管理、设备策略与命名、按设备去广告与在线规则集、一键网络诊断、家庭历史时光机、防火墙/端口转发、DHCP 台账、测速、户型图持久化、内置工具与插件管理、以及 ZTEClash 透明代理面板）。
2. **硬件展示与页面调整**：新增面向 ZTE 星云 MAX（SR1010）端口布局的无字标 3D 机箱交互视图、通用无品牌子路由与外网地球图标展示及中英文界面文案调整。
3. **独立构建与插件包封装**：将 Vite 构建输出独立为 `src/console/dist`，按照 `console-contract` 1.0 约定新增 `kind:"page"` 插件清单模板、`<meta name="console-ui">` 注入与 `rpkg` 打包校验脚本，随包附带 `LICENSE` 与本 `NOTICE.md`。
4. **示例与模拟数据脱敏**：替换 `mock/`、`demo/` 及表单示例中的真实家庭网段、硬件 MAC、宽带与地址信息，统一使用文档保留地址与虚构示例。

## 3. 第三方内容与许可清单

> 以下仅记录经仓库源码、`package.json` 及 `node_modules` 实际核实的信息；无法从仓库核实原始出处或授权的文件一律标注为**待核实**，不做猜测。

### 3.1 npm 运行时依赖（会打包进入最终产物）

| 包名 | 声明版本 | 锁文件实际版本 | 来源 | 许可证 |
|---|---|---|---|---|
| `react` | `^19.0.0` | `19.3.1` | <https://github.com/facebook/react> | MIT |
| `react-dom` | `^19.0.0` | `19.3.1` | <https://github.com/facebook/react> | MIT |
| `scheduler`（`react-dom` 传递依赖） | `^0.28.0` | `0.28.0` | <https://github.com/facebook/react> | MIT |
| `kubai-icons-react` | `^0.24.2` | `0.24.2` | <https://github.com/kubai087/kubai-icons> | MIT |
| `kubai-icons`（`kubai-icons-react` 传递依赖） | `0.24.2` | `0.24.2` | <https://github.com/kubai087/kubai-icons> | MIT |

### 3.2 npm 开发与构建依赖（仅用于本地构建/检查，不随最终网页分发）

| 包名 | 声明版本 | 锁文件实际版本 | 来源 | 许可证 |
|---|---|---|---|---|
| `vite` | `^6.3.5` | `6.4.6` | <https://github.com/vitejs/vite> | MIT |
| `@vitejs/plugin-react` | `^4.7.0` | `4.7.0` | <https://github.com/vitejs/vite-plugin-react> | MIT |
| `tailwindcss` | `^4.1.4` | `4.3.5` | <https://github.com/tailwindlabs/tailwindcss> | MIT |
| `@tailwindcss/vite` | `^4.1.4` | `4.3.5` | <https://github.com/tailwindlabs/tailwindcss> | MIT |
| `typescript` | `~5.8.3` | `5.8.3` | <https://github.com/microsoft/TypeScript> | Apache-2.0 |
| `@types/react` | `^19.0.10` | `19.3.3` | DefinitelyTyped | MIT |
| `@types/react-dom` | `^19.0.4` | `19.3.0` | DefinitelyTyped | MIT |
| `eslint` | `^10.17.0` | `10.17.0` | <https://github.com/eslint/eslint> | MIT |
| `@eslint/js` | `^10.0.1` | `10.0.1` | <https://github.com/eslint/eslint> | MIT |
| `eslint-plugin-react-hooks` | `^7.1.1` | `7.1.1` | <https://github.com/facebook/react> | MIT |
| `typescript-eslint` | `^8.76.0` | `8.76.0` | <https://github.com/typescript-eslint/typescript-eslint> | MIT |
| `happy-dom` | `^21.0.4` | `21.0.4` | <https://github.com/capricorn86/happy-dom> | MIT |

注：`pnpm-lock.yaml` 中共包含 183 个开发/构建与运行时包；除上述直接依赖外，传递构建依赖主要为 MIT / ISC / BSD-2-Clause / BSD-3-Clause / Apache-2.0 / 0BSD / CC0-1.0 / BlueOak-1.0.0 / MPL-2.0，其中构建链间接依赖 `caniuse-lite` 为 `CC-BY-4.0`（仅作浏览器特性查询，不打包进运行时静态资源）。

### 3.3 `vendor/` 目录内嵌第三方代码

| 路径 | 项目与作者 | 来源与版本 | 许可证 | 修改说明 |
|---|---|---|---|---|
| `vendor/liquid-glass/` | Liquid Glass UI — Bilal Abdullah Gürşen（`Copyright (c) 2026 Bilal Abdullah Gürşen`） | <https://github.com/bilalgursen/liquid-glass>，v3.4，commit `eb79ea775ff7f099145a2731c4468dc756337fbf` | MIT（见 `vendor/liquid-glass/LICENSE`） | `engine.ts`、`dom-snapshot.ts`、`glass-layer.tsx` 未修改；`glass-lens.tsx` 含一处上游标记为 `HomeLab patch` 的修改。 |

### 3.4 地图数据

| 路径 | 内容 | 来源 | 许可证 |
|---|---|---|---|
| `src/features/proxy/trafficMap.ts` | 简化世界地图矢量轮廓（Natural Earth 1:50m admin 0） | Natural Earth（<https://www.naturalearthdata.com/>），继承自 HomeLab OS | Public Domain（公有领域） |

### 3.5 字体

- 本包**不包含**任何第三方字体文件（无 `.woff` / `.woff2` / `.ttf` / `.otf` 文件）。
- `src/index.css` 仅通过 CSS `font-family` 引用访问者设备本地的系统或已安装字体回退栈（`-apple-system`、`BlinkMacSystemFont`、`SF Pro Text`、`SF Pro Display`、`PingFang SC`、`Hiragino Sans GB`、`Helvetica Neue`、`JetBrains Mono`、`SF Mono`、`Cascadia Mono`、`Consolas`）。

### 3.6 图标

| 路径 / 模块 | 内容 | 来源 | 许可证 / 权属状态 |
|---|---|---|---|
| `src/components/v5/KubaiIcons.tsx` | 通用线性界面图标 | `kubai-icons-react` `0.24.2`（<https://github.com/kubai087/kubai-icons>） | MIT |
| `public/favicon.svg`、`public/apple-touch-icon.png`、`public/pwa-192.png`、`public/pwa-512.png`、`public/pwa-maskable-512.png`、`src/components/v5/KNetMark.tsx` | KNet Console 应用图标（网页标签页图标、PWA 图标及界面内联 K 标） | 本项目使用图像生成模型辅助设计后手工矢量化的原创图标（含浅色/深色与单色版本） | 本项目原创（随本包分发） |
| `src/components/v5/DomainBrandIcon.tsx` | 30 余个网站/服务品牌内联 SVG 简绘图标（Google、YouTube、GitHub、Apple、Microsoft、Telegram 等） | 继承自 HomeLab OS | 代码随上游 MIT；各品牌名称与商标归各自权利人所有，仅作识别用途；具体图形重绘来源与商标使用合规性：**待核实** |
| `src/features/proxy/PolicyGroupIcon.tsx` | 策略组/服务品牌内联 SVG 图标 | 仓库源码 | 同上，商标与图形授权状态：**待核实** |
| `src/components/HardwareGlyph.tsx`、`src/components/IspCarrierLogo.tsx`、`src/components/SR1010Chassis.tsx`、`src/features/speed/speedShareCanvas.ts` | 通用无品牌路由器、外网地球及无字标 3D 机箱矢量/Canvas 图标（已移除中国电信内联 SVG 原标与 ZTE 机箱字标，仅以中性配色区分线路与子路由类型） | 仓库源码 | 随本包分发，不含第三方运营商或厂商商标图形 |

### 3.7 品牌与运营商图片（已取消引用，发布时排除）

> 以下 5 个图片文件已从前端代码中移除全部引用，不打包进构建产物，公开前将随发布流程排除（本地工作区暂未删除原图）。

| 路径 | 体积 | 原用途 | 当前状态与来源 |
|---|---:|---|---|
| `src/assets/isp-mobile.webp` | 5,408 B | 中国移动运营商标识（提交 `d1bae1f` 新增） | 已停用并改为中性地球图标（发布时排除）；原图商标归中国移动所有，出处与授权：**待核实** |
| `src/assets/isp-telecom.webp` | 3,718 B | 中国电信运营商标识（提交 `d1bae1f` 新增） | 已停用并改为中性地球图标（发布时排除）；原图商标归中国电信所有，出处与授权：**待核实** |
| `src/assets/isp-unicom.webp` | 4,506 B | 中国联通运营商标识（提交 `d1bae1f` 新增） | 已停用并改为中性地球图标（发布时排除）；原图商标归中国联通所有，出处与授权：**待核实** |
| `src/assets/zte-sr7010.webp` | 6,996 B | 中兴 SR7010 子路由外观图（提交 `f13ac70` 新增） | 已停用并改为通用无品牌路由器 SVG（发布时排除）；原图品牌与外观归中兴通讯（ZTE）所有，出处与授权：**待核实** |
| `src/assets/zte-sr7310.webp` | 12,590 B | 中兴 SR7310 子路由外观图（提交 `f13ac70` 新增） | 已停用并改为通用无品牌路由器 SVG（发布时排除）；原图品牌与外观归中兴通讯（ZTE）所有，出处与授权：**待核实** |

### 3.8 其他待核实来源的设备配图（已取消引用，发布时排除）

| 路径 | 体积 | 说明 | 当前状态与来源 |
|---|---:|---|---|
| `src/assets/zte-sr7010.webp`、`src/assets/zte-sr7310.webp` | 6,996 B / 12,590 B | 子路由产品配图 | 前端已改用通用无品牌路由器 SVG，原图不进入构建且发布时排除；原图出处与生成方式：**待核实** |

## 4. 随面板分发的第三方许可全文

### React、React DOM、Scheduler

```text
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Kubai Icons、Kubai Icons React

```text
MIT License

Copyright (c) 2026 Kubai087 and the Kubai Icons contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Liquid Glass UI

```text
MIT License

Copyright (c) 2026 Bilal Abdullah Gürşen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
