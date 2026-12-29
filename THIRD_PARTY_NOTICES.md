# KNet 0.8.0 第三方声明

基座衍生自 MiohalationM 的 [ZTEPlus](https://github.com/MiohalationM/zteplus) 2.3.7，遵循 [GPL-3.0](LICENSE)。路由器端 Go 模块未声明外部模块依赖，嵌入救援页。设备自带的 BusyBox 由运行环境提供。

## 上游工具箱

以下组件属于工具箱或其嵌入资源，不打入 SR1010 基座可执行文件。分发工具箱前请随附 `docs/licenses/` 下对应许可全文，并核对实际分发版本。

| 组件 | 来源和许可 | 对应文件 |
| --- | --- | --- |
| Dropbear，Matt Johnston 等 | [Dropbear](https://github.com/mkj/dropbear)，MIT 风格 | `dropbear-LICENSE.txt` |
| ARM64 和 ARM5 辅助程序链接的 musl libc | [musl](https://musl.libc.org/)，MIT | `LICENSE-musl-MIT.txt` |
| Go 扩展库 | `golang.org/x/crypto` v0.31.0、`golang.org/x/sys` v0.28.0，BSD-3-Clause | `golang-x-BSD-3-Clause.txt` |
| Mozilla CA 根证书集合 | [curl CA Extract](https://curl.se/docs/caextract.html)，MPL-2.0 | `mozilla-ca-MPL-2.0.txt` |

控制台与代理插件单独提供。控制台的 MITNC-1.0 和素材声明见其仓库的 NOTICE.md。
