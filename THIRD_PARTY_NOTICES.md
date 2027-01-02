# KNet 0.8.1 第三方声明

基座衍生自 MiohalationM 的 ZTEPlus 2.3.7，遵循 [GPL-3.0](LICENSE)。KNet 是它的修改版，修改内容见 [功能说明](docs/FEATURES.md#和上游相比knet-新增或改了什么) 和 [更新日志](CHANGELOG.md)。路由器端 Go 模块未声明外部模块依赖，嵌入救援页。设备自带的 BusyBox 由运行环境提供。

双宽带引擎（`src/zteplus/internal/dualwan/`）源自 [双WAN管理](https://github.com/kongjue/zteplus-plugin-dualwan-ipv6) 插件，GPL-3.0。

## 上游工具箱

以下组件属于工具箱或其嵌入资源，不打入 SR1010 基座可执行文件。分发工具箱前请随附 `docs/licenses/` 下对应许可全文，并核对实际分发版本。

| 组件 | 来源和许可 | 对应文件 |
| --- | --- | --- |
| Dropbear，Matt Johnston 等 | [Dropbear](https://github.com/mkj/dropbear)，MIT 风格 | `dropbear-LICENSE.txt` |
| ARM64 和 ARM5 辅助程序链接的 musl libc | [musl](https://musl.libc.org/)，MIT | `LICENSE-musl-MIT.txt` |
| Go 扩展库 | `golang.org/x/crypto` v0.31.0、`golang.org/x/sys` v0.28.0，BSD-3-Clause | `golang-x-BSD-3-Clause.txt` |
| Mozilla CA 根证书集合 | [curl CA Extract](https://curl.se/docs/caextract.html)，MPL-2.0 | `mozilla-ca-MPL-2.0.txt` |

上游说明：Mozilla CA 根证书集合嵌在工具箱里，安装时由工具箱写到路由器的配置目录，不在基座可执行文件里。

控制台与代理插件单独提供。控制台的 MIT 和素材声明见[面板声明](src/console/NOTICE.md)。
