# KNet 0.8.4-beta.2 对应源码

KNet 基座是 ZTEPlus 2.3.7（作者 MiohalationM 及贡献者，GPL-3.0）的修改版。修改内容见 [功能说明](docs/FEATURES.md#和上游相比knet-新增或改了什么) 和 [更新日志](CHANGELOG.md)，源码中原有的版权声明予以保留。

本测试版的[完整对应源码](https://github.com/kongjue/knet/archive/refs/tags/v0.8.4-beta.2.tar.gz)与发布标签一致，包含许可、构建脚本及安装说明。使用 Go 1.27.5，目标为 Linux ARM64，构建号见同版 manifest.json。压缩使用 `xz -9e --check=crc32`。

- `src/zteplus/` 包含服务和嵌入的 `web/rescue/`。根目录 `build-sr1010.ps1` 写入版本和 UTC 构建号，交叉编译 Linux ARM64。构建号随时间变化，Go 工具链版本以 `src/zteplus/go.mod` 为准。
- 构建脚本只输出未压缩的可执行文件。安装包要用 CRC32 校验压缩，例如 `xz -T0 -9e --check=crc32 -k dist-sr1010/zteplus`。请记录实际使用的压缩参数。
- 双宽带引擎 `src/zteplus/internal/dualwan/` 源自 [双WAN管理](https://github.com/kongjue/zteplus-plugin-dualwan-ipv6) 插件（GPL-3.0）。
- 构建和安装见 [README](README.md) 和 [安装说明](docs/INSTALL.md)。
- 若分发工具箱，需同时核对 `companion/`、嵌入资源和 [第三方声明](THIRD_PARTY_NOTICES.md)。面板源码及许可位于 src/console，代理插件独立维护。

完整许可见 [LICENSE](LICENSE)。
