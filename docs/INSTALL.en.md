[简体中文](INSTALL.md)

# Installation

> **KNet 0.8.1 is still a private, unreleased preview.** There is no public download and the source is not public yet. The new three-step toolbox wizard and the recovery-page online console installer described below are in development for the next version, verified offline locally and not yet tested on hardware.

KNet is developed and used only on the Nebula MAX (ZXSLC SR1010) with firmware V1.0.0.2B7.8000. For other models read [Compatibility](COMPATIBILITY.en.md) first; to adapt a new model with AI, see [AI adaptation guide](ADAPT-WITH-AI.en.md). To have an AI assistant help with installation, see [Install with AI](INSTALL-WITH-AI.en.md).

Install order: [base (knet)](https://github.com/kongjue/knet) → [console (knet-console)](https://github.com/kongjue/knet-console) → optional [proxy plugin (knet-proxy)](https://github.com/kongjue/knet-proxy).

The process has three parts: open access and install the KNet base through the toolbox's three-step wizard (Connect, Back up, Install KNet), install the interface from the recovery page, and add the proxy plugin if you want it.

**No flashing does not mean zero changes.** KNet does not flash third-party firmware or modify the stock system partitions; it installs the base on the extension partition (`/Plugin`) and can be uninstalled. However, installation still changes some stock settings (enabling LAN key-based SSH, closing temporary Telnet, and turning off four stock silent-upgrade switches), and the toolbox lists those changes before you confirm.

Button names are given in Chinese as they appear, with a translation. The recovery page and KNet Console also have English text.

**Use separate passwords.** The toolbox uses the router admin password for the stock management page. KNet on port 9099 (setting the panel password and confirming a trial on the recovery page) uses the panel password, labelled “Panel password”.

## 1. Before you start

- **Check model and firmware**: Nebula MAX (ZXSLC SR1010), firmware V1.0.0.2B7.8000 or later. See [Compatibility](COMPATIBILITY.en.md#finding-your-model-and-firmware).
- **Write down your broadband account and password**, and the router admin password (stock management page). You may need them after a restore.
- **Back up the stock config**: the toolbox ticks automatic backup by default when connecting and exports and verifies a copy of the stock `config.bin`. Installation cannot continue until a verified backup exists. Use "另存一份" (Save a copy) or "导出" (Export) in Advanced to keep a copy elsewhere.
- **Keep old packages**: if you ran ZTEPlus or an older KNet, keep the working packages so you can go back.
- **Use a computer and a cable**: the Nebula MAX has no Wi-Fi. Connect the computer to a LAN port. The toolbox runs on Windows, macOS and Linux.
- **Do not cut the power**: the router reboots once while access is opened, with about 1 to 2 minutes offline. Do not unplug power or cables during install or update.

## 2. Open access and back up with the toolbox

Access and base installation use the toolbox in the `companion/` folder of the KNet repository (titled "KNet 工具箱"), named `knet-tool` below. The toolbox has no public download yet. Once the source is public, build it yourself (needs Go):

```sh
cd companion
go build -trimpath -o knet-tool ./cmd/zteplus-tool
```

On Windows name the output `knet-tool.exe` (or use `companion/build-knet-tool.ps1` on Windows to build desktop binaries with the release public key embedded). Run it without arguments to open the three-step local wizard: **1 连接 (Connect) → 2 备份 (Back up) → 3 安装 KNet (Install KNet)**. For AI-assisted startup, use `knet-tool assist` or `knet-tool install-mcp` (see [Install with AI](INSTALL-WITH-AI.en.md)).

1. **Step 1 (Connect)**: Start the toolbox, confirm the router address, type the router admin password (stock management page) and click **连接路由器** (Connect). "首次连接自动保存一份配置备份" (auto-backup on first connect) is checked by default. The toolbox detects the model, firmware, free `/Plugin` space and KNet base state; it should show the Nebula MAX. Other full-tier models display "KNet 未在此机型验证" (unverified model) and require explicit acknowledgement; Lite and toolbox-only models are blocked from installing (you can still open **高级功能** / Advanced for backup and restore).
2. **Step 2 (Back up)**: Check the backup status; if this router has no verified backup yet, click **立即备份** (Back up now). **You can continue only after a backup passes verification**; otherwise "下一步：安装" (Next: Install) stays disabled.
3. Backups are kept in the toolbox's data folder (by default a ZTEPlus folder under Documents or app data). Click **另存一份** (Save a copy) or **打开备份目录** (Open backup folder) to keep a copy elsewhere.

When opened in guided mode via `knet-tool assist` (or the installer MCP), the wizard never auto-connects with a saved password. After you enter the router admin password, automatic backup runs by default, and **only a fresh install with no warnings and a verified backup** jumps straight to the Step 3 install plan; otherwise it stays on Step 1 or Step 2 for you to review.

## 3. Choose the local KNet base package and install

Online updates are disabled by default ("在线更新尚未开放，请使用本地安装包"), so the toolbox defaults to local base package installation.

1. In Step 3 (**安装 KNet 基座**, or **更新 KNet 基座** when updating), click **选择安装包** (Choose package) and pick the local KNet base package `zteplus.xz`.
2. **Check the signature, version and SHA-256**: Place `zteplus.xz` and its signed `manifest.json` in the same folder. The toolbox verifies the KNet Ed25519 signature, size, SHA-256 and CRC32 XZ header, showing "已通过 KNet 数字签名校验" (KNet signature verified) and the version.
3. If no valid `manifest.json` is alongside it (or the file name is not `zteplus.xz`, or the signature/digest does not match), the toolbox labels it **自制包：没有 KNet 签名** (Custom package: no KNet signature) and requires ticking "这是自制包（没有 KNet 签名）。我确认它来自我信任的地方，仍要安装。". **If a package you expect to be an official KNet release shows up as a custom package ("自制包"), stop and verify** (check that `manifest.json` is in the same folder, the file is named `zteplus.xz`, and the SHA-256 matches) instead of ticking through.
4. Review the "安装会做这些事" (What this install changes) list (re-backup and verify, enable LAN key-based SSH and close temporary Telnet, turn off 4 stock silent-upgrade switches, install/update KNet base on `/Plugin` without modifying stock system partitions, and start `:9099`), tick the reboot/power acknowledgement, and click **开始安装** (Start install) or **开始更新** (Start update).

What the toolbox requires of a local package (from the source):

- The extension must be `.xz`, the content a valid XZ file, no larger than 32 MiB.
- You confirm the file's SHA-256 (and manifest state) at review time. If the file or manifest changes afterwards, the install stops and asks you to pick and review it again.
- The XZ stream must use the CRC32 check (`xz --check=crc32`). Verification with a KNet signed manifest checks the CRC32 header bytes; preview of a custom package without a manifest only reads the XZ header, but the start script and the base on the router accept CRC32 only. A package made with default options uses CRC64 and fails on the router.

When updating an existing install in the three-step wizard, **existing configuration is always preserved** (panel password, filter rules and DNS settings). An optional "重置为默认配置" (reset to defaults) checkbox is only in **高级功能** (Advanced).

When installation finishes, the completion screen shows the `:9099` URL and an optional `knet-console-*.kpkg` SHA-256 checker.

## 4. Open the base and set a panel password

1. Open `http://<router address>:9099` in a browser (or click **打开 KNet 基座页面** on the toolbox completion screen).
2. At "Set panel password", set your KNet panel password yourself (at least 8 characters, separate from the stock router admin password). If an existing config was kept you see "Sign in" with your existing KNet panel password.
3. With no interface installed yet, the **recovery page** (路由器救援页) is shown.

## 5. Install the console from the recovery page and try it

The newer development recovery page adds an **Install KNet Console online** (在线安装 KNet Console) button that fetches and verifies a release from `kongjue/knet-console`. However, **online installation works only once a public release exists**. Because KNet 0.8.1 has no public release yet, **manual upload is still required for now**, and **activating a trial still requires your explicit authorization**.

1. Under "Interface", choose `knet-console-0.8.1.kpkg` from your computer, click **Upload and check**, and confirm writing it to internal storage.
2. The list shows the interface name, publisher and signature state ("Verified" or "Warning: unverified source").
3. Click **Try and activate** (also prompted right after manual upload). The dialog warns that the interface can read passwords and settings and that you should continue only if you trust it. First activation, a publisher change, or an unverified signature requires entering the KNet panel password (port 9099).
4. Before the trial the base takes a settings snapshot. If that fails it asks whether to continue without a backup.
5. The console's features are described in [knet-console features](https://github.com/kongjue/knet-console/blob/main/docs/FEATURES.en.md). Once the new interface has loaded it confirms itself. If it is not confirmed within 120 seconds the router returns to the previous interface or the recovery page, with the reason "新界面 2 分钟内没有确认正常" (new interface not confirmed within 2 minutes).

## 6. Optional: add the proxy plugin

1. In KNet Console open **Panel settings → Updates** and find the **Proxy plugin** row under "Software updates".
2. Click **Install from package** and pick `zteclash-1.0.5-arm64.kpkg` (`.rpkg` is accepted too).
3. Check the dialog and confirm. Settings are backed up before the install.
4. Open the proxy page, import a subscription and choose an exit. The proxy takes over IPv4 TCP only; see [knet-proxy features](https://github.com/kongjue/knet-proxy/blob/main/docs/FEATURES.en.md).

## 7. Checklist after install

- [ ] The computer and other devices can reach the internet.
- [ ] `http://<router address>:9099` opens KNet Console, and Panel settings → About shows the right model and firmware.
- [ ] The KNet panel password is written down.
- [ ] The stock admin page still opens.
- [ ] The stock config backup from the toolbox is saved somewhere else.
- [ ] The toolbox shows Telnet as closed.
- [ ] With dual WAN, both lines show the right state.
- [ ] With the proxy, browsing works while the proxy is paused.

## 8. Update order

Update the base first, then the interface, then the proxy plugin. Each has a row in **Panel settings → Updates**; upload with **Update from package**.

- Settings are backed up before every update. If the backup fails nothing has changed yet; retry or choose to continue without a backup.
- The base package is `.xz` with the CRC32 check and may be at most 5 MiB when uploaded through the console. Interface and plugin packages are `.kpkg`, and `.rpkg` is accepted.
- A new interface must be tried and confirmed again. The base, interface and plugin can each be rolled back to the previous version.
- Online updates accept only KNet's own update source and signature, never upstream's source. KNet's source is not live yet, so upload by hand.
- A base package uploaded by hand passes the signature check with either KNet's or upstream's official signature. Uploading an upstream package replaces the base with upstream ZTEPlus, so check the file.

## 9. When something goes wrong

**Forgot the panel password**

Check that you are on KNet (port 9099). If your computer already has working SSH access, connect in the toolbox, switch to **高级功能** (Advanced), click “重置面板密码” (reset panel password), set a new panel password and sign in again on port 9099. This leaves the stock router admin password unchanged.

**The interface does not open or looks broken**

Change the path to `/ui/rescue`, for example `http://<router address>:9099/ui/rescue`. Only this browser enters the recovery page; other devices are not affected. After signing in with the panel password you can:

- read the "Last fallback" reason;
- upload the interface package again, or use "Restore interface" to go back to the old one;
- click **Use recovery only** so that every browser gets the recovery page (the interface package is kept).

When done, open `/ui/default` to return this browser to the normal interface.

**The network broke after installing a plugin**

Click **Disable all plugins** on the recovery page. Plugin services such as the proxy stop and the recovery page replaces the interface. Then click **Enable plugins again**: the interface comes back, and other plugins, including the proxy, stay off until you start them one by one.

**Settings went wrong**

Under "Restore settings" pick a snapshot from before the problem and click **Restore snapshot**. Later changes are lost and the network may drop briefly.

**The new base misbehaves**

**Roll back** on the recovery page swaps in the previous base and restarts. It works only when an older version was kept.

**Port 9099 does not open but SSH works**

In the toolbox open "网络与插件救援" (network and plugin rescue), click **查询状态** (check status), then follow the hints: **恢复原厂直连** (restore stock direct path), **重新启动主程序** (restart the main program) or **停用全部插件** (disable all plugins).

**Mind the toolbox's default source**

Select the local KNet base package when reinstalling. Online updates are not available yet.

**Nothing works**

Check the cable and the address your computer got, and that the stock admin page opens. A factory reset is the last resort: upstream warns that it may clear broadband and wireless settings and does not guarantee removing files from the extension partition.

## 10. Uninstall

Both options are in the toolbox under "高级功能 → 高级工具 → 卸载与恢复原厂" (Advanced → Advanced tools → Uninstall and restore stock; clicking **还原原厂** on the connect screen or three-step footer jumps there after connecting). KNet uses upstream's install location, but neither option has been tested with KNet.

- **Standard uninstall**: click **仅卸载面板（免重启）** (remove the panel only, no reboot). Upstream says this removes the panel's autostart entry, runtime rules and install folder, and keeps SSH, broadband dial-up and the stock plugins.
- **Full restore**: click **彻底恢复原厂（会重启）** (fully restore stock, reboots). Upstream says this removes the toolbox's add-ons and SSH, restores the silent-upgrade switches and closes the added Telnet. You can tick "同时导入原厂备份覆盖网络设置" to overwrite network settings with your saved `config.bin`.

Before upgrading the official ZTE firmware, upstream recommends a standard uninstall (keeping SSH), then the firmware upgrade, then a reinstall. Do not start with a full restore: if the new firmware tightens Telnet you may not get back in.
