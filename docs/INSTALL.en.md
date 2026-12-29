[简体中文](INSTALL.md)

# Installation

> **There is no public release yet.** There is no download and no one-click installer, and the source has not been uploaded. This guide is for people who have a test package, and describes the process for a future release.

KNet is developed and used only on the Nebula MAX (ZXSLC SR1010) with firmware V1.0.0.2B7.8000. For other models read [Compatibility](COMPATIBILITY.en.md) first. To have an AI assistant help, see [Install with AI](INSTALL-WITH-AI.en.md).

Install order: [base (knet)](https://github.com/kongjue/knet) → [console (knet-console)](https://github.com/kongjue/knet-console) → optional [proxy plugin (knet-proxy)](https://github.com/kongjue/knet-proxy).

The process has three parts: open access with the toolbox and install the KNet base, install the interface from the recovery page, and add the proxy plugin if you want it.

Button names are given in Chinese as they appear, with a translation. The recovery page and KNet Console also have English text.

**Use separate passwords.** The toolbox uses the router admin password for the stock management page. KNet on port 9099 and the rescue trial prompt use the panel password, labelled “Panel password”.

## 1. Before you start

- **Check model and firmware**: Nebula MAX (ZXSLC SR1010), firmware V1.0.0.2B7.8000 or later. See [Compatibility](COMPATIBILITY.en.md#finding-your-model-and-firmware).
- **Write down your broadband account and password**, and the router admin password (stock management page). You may need them after a restore.
- **Back up the stock config**: the toolbox exports and checks a copy of the stock `config.bin` when it connects. After installing, use the toolbox's "导出" (Export) to save a copy somewhere else.
- **Keep old packages**: if you ran ZTEPlus or an older KNet, keep the working packages so you can go back.
- **Use a computer and a cable**: the Nebula MAX has no Wi-Fi. Connect the computer to a LAN port. The toolbox runs on Windows, macOS and Linux.
- **Do not cut the power**: the router reboots once while access is opened, with about 1 to 2 minutes offline. Do not unplug power or cables during install or update.

## 2. Open access and back up with the toolbox

KNet has no installer of its own. Access is opened with the toolbox in the `companion/` folder of the KNet repository. The build command below names the program `knet-tool`. The toolbox has no download yet. Once the source is uploaded, build it yourself (needs Go):

```sh
cd companion
go build -trimpath -o knet-tool ./cmd/zteplus-tool
```

On Windows name the output `knet-tool.exe`. Run it without arguments to open the toolbox's local interface.

1. Start the toolbox, confirm the router address and type the router admin password (stock management page) into the toolbox.
2. The toolbox recognizes the model and firmware and exports and checks a copy of the stock config. It should show the Nebula MAX.
3. Backups are kept in the toolbox's data folder (by default a ZTEPlus folder under your Documents). Use "导出" (Export) to save a copy elsewhere at any time.

## 3. Choose the local KNet base package and install

1. On the "一键安装 ZTEPlus 全套" (one-click full install) card, click **选择本地安装包** (choose local package) and pick the KNet base package (an `.xz` file). Use the local file only.
2. Click **开始一键安装** (start one-click install). The toolbox checks the file, then asks for confirmation.
3. If the toolbox cannot verify a KNet signature, the dialog says "未签名包" or "安装未签名的本地包" (unsigned package) and warns that no KNet signature was found and you should continue only if you trust the source. Check the file name and size, then click **信任并开始（会重启）** (trust and start, reboots). If SSH is already set up the button is **信任并安装** (trust and install).
4. The toolbox backs up the stock config, sets up LAN key-based SSH and closes the temporary Telnet, turns off the stock silent-upgrade switches, then installs and starts the base on port 9099.

What the toolbox requires of a local package (from the source):

- The extension must be `.xz`, the content a valid XZ file, no larger than 32 MiB.
- You confirm the file's SHA-256 at that moment. If the file is replaced afterwards, the install stops and asks you to pick it again.
- The XZ stream must use the CRC32 check (`xz --check=crc32`). The toolbox preview only reads the XZ header and does not check this, but the start script and the base on the router accept CRC32 only. A package made with default options uses CRC64 and fails on the router.

An existing ZTEPlus configuration on the router is kept by default. Ticking "重置为默认配置" (reset to defaults) clears the panel password, filter rules and DNS settings.

## 4. Open the base and set a panel password

1. Open `http://<router address>:9099` in a browser.
2. At "Set panel password", create your KNet panel password (at least 8 characters). If an old config was kept you see "Sign in" with the old KNet panel password.
3. With no interface installed yet, the **recovery page** (路由器救援页) is shown.

## 5. Install the console from the recovery page and try it

1. Under "Interface", choose `knet-console-0.8.1.kpkg` from your computer and click **Upload and check**.
2. The list shows the interface name, publisher and signature state ("Verified" or "Warning: unverified source").
3. Click **Try and activate**. The dialog warns that the interface can read passwords and settings and that you should continue only if you trust it. Enter the KNet panel password (port 9099) if asked.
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

Check that you are on KNet (port 9099). If your computer already has working SSH access, connect in the toolbox, click “重置面板密码” (reset panel password), set a new panel password and sign in again on port 9099. This leaves the stock router admin password unchanged.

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

Both options are in the toolbox under "高级工具 → 卸载与恢复原厂" (Advanced tools → Uninstall and restore stock). KNet uses upstream's install location, but neither option has been tested with KNet.

- **Standard uninstall**: click **仅卸载面板（免重启）** (remove the panel only, no reboot). Upstream says this removes the panel's autostart entry, runtime rules and install folder, and keeps SSH, broadband dial-up and the stock plugins.
- **Full restore**: click **彻底恢复原厂（会重启）** (fully restore stock, reboots). Upstream says this removes the toolbox's add-ons and SSH, restores the silent-upgrade switches and closes the added Telnet. You can tick "同时导入原厂备份覆盖网络设置" to overwrite network settings with your saved `config.bin`.

Before upgrading the official ZTE firmware, upstream recommends a standard uninstall (keeping SSH), then the firmware upgrade, then a reinstall. Do not start with a full restore: if the new firmware tightens Telnet you may not get back in.
