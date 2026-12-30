# KNet 移动安装工具交付说明

本轮从基座 v0.8.4-beta.2 的 37d477c 独立开发。移动端使用现有工具箱协议。先确认设备归属、型号及固件，只允许机主在设备本机的受信界面输入认证信息。连接、预览、校验冷备、复核包摘要、用户确认和安装须依序进行。换机、包变化或认证失败时回到预检。手机应用升级、路由器基座安装是两个独立操作。

## Android 版本与覆盖升级

在 companion 目录用 JDK 17 执行。下列命令不需要 Android SDK、签名材料或网络。

```sh
bash android/offline/test-version.sh
bash scripts/build-android.sh --print-version-code 0.8.4-beta.2
ANDROID_PREVIOUS_VERSION_CODE=904302 bash scripts/build-android.sh --print-version-code 0.8.4-beta.3
```

脚本和 Gradle 共用 `android/buildSrc/src/main/java/knet/AndroidVersion.java`。自动编码为 `100000 + ((major × 100 + minor) × 100 + patch) × 1000 + rank`。minor 和 patch 取 0 至 99。每个阶段的序号 n 取 1 至 300。alpha.n、beta.n、rc.n、正式版依次用 n、300+n、600+n、999。阶段不重叠，主版本三元组每前进一步至少增加 1000，大于同一组内最大差值 998。计算用 long，越界拒绝。遵守 [Android 版本规则](https://developer.android.com/studio/publish/versioning) 的 2,100,000,000 上限。

| 名称 | 自动 versionCode |
| --- | ---: |
| 0.8.4-beta.2 | 904302 |
| 0.8.4-beta.3 | 904303 |
| 0.8.4-rc.1 | 904601 |
| 0.8.4 | 904999 |
| 0.8.5-alpha.1 | 905001 |

- 映射高于旧脚本的 804 和原工程默认的 10102。新映射不改动已安装的旧包。发布前核对实际最高分发值并通过 `ANDROID_PREVIOUS_VERSION_CODE` 传入，自动值和显式值小于或等于它都会停止。未提供此值时只能保证映射顺序，无法推断其他历史分发记录。
- 每次交付显式传入版本名。构建元数据不参与排序，同版本重构应优先递增预发布序号。保留 `ANDROID_VERSION_CODE` 和 Gradle 的 `-PzteplusVersionCode` 显式覆盖，覆盖时须核对前一版本及未来升级空间。旧 CI 的 `0.0.0-preview-<SHA>` 只用于独立调试，固定为 1，不参与发布序列。
- 保持应用 ID `io.zteplus.companion` 和历史私有目录。升级还须满足 [Android 应用签名兼容要求](https://developer.android.com/studio/publish/app-signing)。不得删除已有应用、备份或密钥来规避签名不匹配。

### 构建与验收

工程使用 [AGP 8.7](https://developer.android.com/build/releases/agp-8-7-0-release-notes)、JDK 17、Gradle 8.9 或项目构建脚本推荐的 8.11.1、SDK Platform 35、NDK、Go 及脚本固定的 gomobile/gobind。最低 API 26，目标 arm64-v8a。本轮 Mac 只有 SDK 34、Build Tools 34、JDK 17 和 Gradle 8.9 缓存。未找到 NDK、SDK 35、gomobile/gobind 或现成 AAR。没有 APK。未下载依赖或降低 SDK 要求。

在准备好工具链、可解析依赖且未配置正式签名材料的隔离环境执行。构建脚本可能安装 Go 工具并解析依赖，离线预检请只运行上面的版本命令。

```sh
ANDROID_BUILD_TYPE=debug bash scripts/build-android.sh ../dist/knet-android-debug.apk 0.8.4-beta.3
(cd ../dist && shasum -a 256 -c knet-android-debug.apk.sha256)
apkanalyzer manifest application-id ../dist/knet-android-debug.apk
apkanalyzer manifest version-code ../dist/knet-android-debug.apk
apksigner verify --verbose ../dist/knet-android-debug.apk
```

检查 APK 仅含目标 ABI，核对实际清单和签名。在获准测试设备上用相同调试签名依次安装 Beta.2、Beta.3，验证覆盖后原配置和冷备仍在，取消系统安装器不报成功。继续按 [文件导出检查](android/offline/README.md) 验证回读与取消。版本脚本、Gradle 离线探针和 Kotlin 内存测试通过不代表 APK 已构建或安装。

## iOS 推荐方案与可运行原型

沿用 SwiftUI 外壳、WKWebView 和 Go 本地服务。SwiftUI 管理生命周期与文件交互，复用工具箱页面的安装确认和 Go 工作流。浏览器网页无法直接复用本机 C 桥接、应用沙盒及已有的设备管理会话。无需为 iOS 另设远程认证服务。

在具备 Swift 命令行工具和已缓存 Go 依赖的 Mac 上执行以下命令。

```sh
bash ios/offline/check-bridge.sh
node core/localui/testdata/knet_flow.js
```

原型将真实 `cmd/zteplus-ios-core` 编译为 macOS 静态库，链接应用的 CoreBridge 与 NavigationPolicy。使用临时目录和动态回环端口。两轮启动验证工具箱 HTML、iOS 能力、无凭据及上一轮凭据返回 401、当前会话成功和停止。只访问本机，不记录令牌。此测试不运行 SwiftUI、WKWebView 或 iOS 系统权限弹窗。

### 进入 iOS 设备测试前

1. 使用完整 Xcode、iOS SDK 和 XcodeGen。现有 `ios/project.yml` 对应 iOS 16+，`scripts/build-ios.sh` 生成 Go XCFramework 和未签名构建。先运行 `swift test --package-path ios/Packages/ZTEPlusToolCore`。当前 Mac 的 Command Line Tools 缺 XCTest，未完成此步骤。
2. 确认团队有权使用已有 Bundle ID 和签名配置，使用授权开发签名及描述文件。未签名 IPA 不能直接安装。构建脚本会剥离预发布后缀，须单独指定递增且符合 Apple 规则的 `IOS_BUILD_NUMBER`。不要把 Android 编码直接当作 iOS 构建号。
3. 查看 [Apple 本地网络隐私说明](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)。保留 Info.plist 的 `NSLocalNetworkUsageDescription` 和范围受限的 `NSAllowsLocalNetworking`。网络传输策略不授予本地网络权限。首次访问由用户在前台触发，拒绝后停止并引导至系统设置，不能把拒绝误报为密码错误。不得放宽全局 ATS 或跳过主机校验。
4. WKWebView 只信任本次启动的回环地址与端口。导出文件须经过用户选择和授权，凭据、冷备与工作目录保留在应用沙盒。验证锁屏、切换 Wi-Fi、系统挂起和恢复后重新识别设备。后台任务时间有限，中断后先核对已完成阶段和恢复条件，禁止自动重放安装请求。

本轮没有真机安装、路由器操作、生产签名或发布。真实联网、权限拒绝、安装中断、冷备恢复以及跨版本保留数据仍需在独立获准环境验收。

## 2026-12-31 本地验收记录

- Android 版本测试按顺序检查 8,109 个受支持版本及非法输入。独立 Gradle 8.9 离线工程加载相同 buildSrc 和应用版本配置片段，给定前值 904302，Beta.3 得到 904303。实际构建脚本在 NDK 检查处退出。Kotlin 文件导出和回读测试通过。
- Swift 主机原型两轮通过，Info.plist 语法检查通过。未在 iOS 模拟器或设备上运行。
- 工具箱 `go vet ./...`、`go test ./...`（12 个有测试的包）与 `node core/localui/testdata/knet_flow.js` 均通过。模拟覆盖缺少管理员认证、冷备失败、闪存不足、用户取消、包摘要变化和安装失败恢复。
