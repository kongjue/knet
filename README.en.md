<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mark-dark.svg">
  <img src="docs/assets/mark.svg" width="80" alt="KNet">
</picture>

<h1>KNet</h1>

<h3>A better router dashboard without reflashing</h3>

<p>
  <img src="https://img.shields.io/badge/version-0.8.2-2563eb?style=flat-square" alt="Version 0.8.2">
  <img src="https://img.shields.io/badge/install-no_reflash_%C2%B7_stock_firmware_kept-059669?style=flat-square" alt="No reflash, stock firmware kept">
  <img src="https://img.shields.io/badge/arch-ARM64_%C2%B7_starting_with_ZTE-475569?style=flat-square" alt="ARM64, starting with ZTE">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-0f172a?style=flat-square" alt="GPL-3.0"></a>
</p>

<p>
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p>
  <a href="https://github.com/kongjue/knet-console/blob/main/README.en.md">Companion Dashboard (KNet Console)</a> ·
  <a href="docs/FEATURES.en.md">Features</a> ·
  <a href="docs/COMPATIBILITY.en.md">Supported models</a> ·
  <a href="docs/INSTALL.en.md">Installation</a> ·
  <a href="docs/INSTALL-WITH-AI.en.md">Install with AI</a> ·
  <a href="docs/ADAPT-WITH-AI.en.md">AI adaptation guide</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<br>

<img src="docs/assets/device-policy.png" width="880" alt="Speed limits, scheduled cut-off and daily quota for one device in KNet Console">
<br>
<sub>Per-device speed limits, schedules and daily quotas via companion dashboard <a href="https://github.com/kongjue/knet-console/blob/main/README.en.md">KNet Console</a> (demo data)</sub>

</div>

<br>

**Keep your router’s original firmware and manage your home network from one place.**

Which device is using all the bandwidth? Which internet connection is your computer on? Can the kids’ tablet go offline at 10 every night? KNet lets you see live traffic, choose a WAN and set device schedules from the same dashboard.

KNet runs on the router’s extension partition. You can uninstall it or update the dashboard separately. The installer backs up your configuration and explains which settings will change. Try a new interface before switching, with a built-in recovery page if it fails to load.

**We’re starting with ZTE routers.** We’ve tested the ZTE Nebula MAX (ZXSLC SR1010). Developers are welcome to bring KNet to more models and brands—starting with a hardware profile or a verified port map in the [AI adaptation guide](docs/ADAPT-WITH-AI.en.md).

> [!IMPORTANT]
> **Base + Console work together as a pair:** This repository is the **KNet base** (the core router service, capabilities API and built-in rescue page). The everyday web dashboard lives in its companion repository, **[KNet Console](https://github.com/kongjue/knet-console/blob/main/README.en.md)**. Without the console you only have the rescue page—install and update them as a matching pair (**base first, then console**).
>
> **Release candidate (0.8.2).** Hardware testing is currently limited to [one model and firmware version](docs/COMPATIBILITY.en.md).

---

## Highlights

### 🛡️ Hard to break

- **Changing the interface cannot lock you out.** A new interface starts as a trial. It is kept once it loads and rolled back if it is not confirmed within 120 seconds.
- **A built-in rescue page.** It works even when the interface is broken. Reinstall the interface, restore settings, disable all plugins or go back to the previous base.
- **Backups before changes.** Settings are saved before a base update, a plugin install or an interface change. If saving fails, KNet asks you first.
- **Update from the web page.** Upload the new version, with no reflashing. The base, interface and plugins update separately.

### 🎛️ Finer control

- **Per-device speed limits, scheduled cut-off and daily data quotas.** For example, take a child's tablet offline at 10:30 pm and bring it back at 7 am.
- **Dual WAN routing.** Choose a line by device or port, set IPv4 and IPv6 separately, and switch over when the main line drops.
- **Pause ad blocking for one device.** If something is blocked by mistake, turn filtering off for that device for an hour. Other devices are not affected.

### 🔍 Easier troubleshooting

- **One-click diagnosis.** Checks broadband, DNS and the proxy in one go and gives a conclusion.
- **A record of what happened.** Devices joining and leaving, line changes and your own actions are logged. You can also run speed tests per line.
- **Honest about what works.** Features the hardware or firmware cannot do are hidden, and unavailable ones explain why.

See [Features](docs/FEATURES.en.md) for usage and limits, and [KNet Console](https://github.com/kongjue/knet-console/blob/main/README.en.md#what-it-does) and [KNet Proxy](https://github.com/kongjue/knet-proxy/blob/main/README.en.md#what-it-does) for the companion dashboard and optional proxy.

---

## How the base, console and proxy fit together

KNet splits the router service, web dashboard and proxy into three repositories, with **the base and console tightly paired for everyday use**:

```text
Router stock firmware (kept intact)
  └── KNet base (this repo: core service, device controls, dual WAN, DNS, API & rescue page)
        ├── KNet Console (companion dashboard: desktop & mobile web UI, requires KNet base)
        └── KNet Proxy   (optional proxy plugin: domain/IP traffic rules)
```

| Part | Repository | Role & requirement | Depends on & version | License |
| --- | --- | --- | --- | --- |
| **Base** | [kongjue/knet](https://github.com/kongjue/knet) (**this repository**) | **Required**: core service & rescue page; installed via `companion/` toolbox | Nebula MAX; version **0.8.2** | GPL-3.0 |
| **Console** | [kongjue/knet-console](https://github.com/kongjue/knet-console/blob/main/README.en.md) | **Required for daily UI**: without it you only have the rescue page; cannot run standalone | Pairs with **KNet base 0.8.x**; version **0.8.2** | MITNC-1.0 (source-available) |
| **Proxy plugin** | [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy/blob/main/README.en.md) | **Optional**: managed inside KNet Console | Pairs with **KNet base 0.8.x** (ARM64); version **1.0.5** (package ID `zteclash`) | GPL-3.0-only |

Install and update in the order **base → console → proxy plugin**. Match product versions as a batch: base `0.8.2`, console `0.8.2`, proxy plugin `1.0.5`. (Internal plugin compatibility versions inside package manifests are satisfied automatically by the base.)

---

## Compatibility

| Model | KNet status |
| --- | --- |
| Nebula MAX (ZXSLC SR1010), firmware `V1.0.0.2B7.8000` | Development and trial model |
| Nebula MAX PoE (ZXSLC SR1010_P) | Untested; reported to use the same board |
| Other full models | Untested; this does not mean they work |
| Lite models (SR6110, SR6211, E2631) | Not supported |
| Toolbox-only models (SR6001_T, E2631_T) | Not supported |

See [Compatibility](docs/COMPATIBILITY.en.md) for the full model list, hardware requirements and known limits. The console and proxy plugin follow the base. To help adapt another model, see the [AI adaptation guide](docs/ADAPT-WITH-AI.en.md).

---

## Install

### 🤖 Install with AI

Use an AI assistant that can read files and run commands on your computer. Replace `<router address>` with yours and send it this:

```text
Help me install KNet on my own ZTE Nebula MAX (SR1010) router at <router address>.
First read docs/INSTALL.en.md, docs/COMPATIBILITY.en.md and docs/INSTALL-WITH-AI.en.md
in https://github.com/kongjue/knet, and follow the install prompt there.
Work on this one router only and do not scan the network. Start with read-only checks, and
stop if the model, firmware or package does not match.
If knet_open_installer is available, use it to open the local wizard. I enter passwords myself.
Do not ask for passwords or record them.
Before each change to the router, tell me what will change and what it affects, then wait
for me to reply "confirm". Do not go on unless the stock configuration backup succeeded.
```

With the new toolbox, AI can open the local installer. You enter passwords and approve the installation plan yourself. See [Install with AI](docs/INSTALL-WITH-AI.en.md) for setup and troubleshooting.

### 🛠️ Install by hand

Full steps are in [Install](docs/INSTALL.en.md). Overview:

1. Check the model and firmware, write down your broadband account, and connect the computer with a cable.
2. Use the toolbox built from this repository's `companion/` (`KNet-Tool`, from Releases or built from `companion/`) to enable access. The toolbox backs up the stock configuration first.
3. In the “安装 KNet” step, select the local base package and check the signature, version and SHA-256 before you confirm.
4. Open `http://<router address>:9099` and set a KNet panel password, separate from the stock router admin password. On the rescue page, upload `knet-console-0.8.2-any.kpkg` from the companion [KNet Console](https://github.com/kongjue/knet-console/blob/main/README.en.md) and click "试用并启用".
5. If you need the proxy, install `zteclash-1.0.5-arm64.kpkg` from [KNet Proxy](https://github.com/kongjue/knet-proxy/blob/main/README.en.md) in the console under "面板设置 → 更新".

---

## What has been tested

On 2026-12-29 the maintainer tested these on one Nebula MAX (ZXSLC SR1010):

| Feature | Result |
| --- | --- |
| Installing the base, installing the console from the rescue page, automatic confirmation after the trial | Passed |
| Updating by upload in the web page (0.8.0 → 0.8.1) | Passed; the base was back in about 10 seconds and the internet stayed up |
| Two broadband lines online together, IPv4 and IPv6 status | Passed |
| Download limit for one device, and removing it | Passed, confirmed with a speed test on a phone |
| Scheduled cut-off for one device, and recovery on time | Passed for IPv4 and IPv6 |
| Upload limits, daily quotas, automatic WAN failover, trial timeout rollback | Not tested on hardware |

Other features have unit tests or were tried with demo data, and were not tested one by one on hardware.

---

## Rescue

When the interface will not open, change the address path to `/ui/rescue`. Only the current browser switches to the rescue page. After logging in you can see why the interface was rolled back, reinstall or roll back the interface, restore settings, and disable all plugins. When you are done, visit `/ui/default`. If even the rescue page will not open, use the toolbox's "网络与插件救援". See [Install, section 9](docs/INSTALL.en.md#9-when-something-goes-wrong).

<div align="center">
  <img src="docs/assets/rescue.png" width="820" alt="Router rescue page after login">
  <br>
  <sub>Built-in rescue page: reinstall or roll back the dashboard, restore snapshots, or disable all plugins (demo data)</sub>
</div>

---

## FAQ

**Can I use the base without the console?**　You will only have the built-in rescue page. For everyday network management, pair it with [KNet Console](https://github.com/kongjue/knet-console/blob/main/README.en.md).

**Can I install it on other models?**　Not on Lite models or toolbox-only models. Other full models have not been tested. See [Compatibility](docs/COMPATIBILITY.en.md).

**Can it run alongside ZTEPlus?**　No. The KNet base installs in the place of upstream ZTEPlus, so installing KNet replaces ZTEPlus.

**Does the proxy handle UDP and IPv6?**　No. The proxy plugin only takes over IPv4 TCP. See [knet-proxy](https://github.com/kongjue/knet-proxy/blob/main/README.en.md#what-it-does).

**Why does the toolbox call it an unsigned package?**　The toolbox could not verify a KNet signature. Verify the source and SHA-256 with the package provider. Stop if you cannot verify them.

**Does it change the stock system?**　It does not reflash the firmware. The toolbox's changes go into the extension partition and configuration tables, which can be reverted. You can uninstall or restore stock with the toolbox. See [Install, section 10](docs/INSTALL.en.md#10-uninstall).

---

## Build from source

In the repository root, run this with PowerShell and Go 1.26.12 (the toolchain set in `src/zteplus/go.mod`):

```powershell
./build-sr1010.ps1
```

The script cross-compiles for Linux ARM64 and writes `dist-sr1010/zteplus`. That is an uncompressed executable. It still has to be compressed into an install package, and the compression must use a CRC32 check:

```sh
xz -T0 -9e --check=crc32 -k dist-sr1010/zteplus
```

Source layout: `src/zteplus/` holds the Go service, the rescue page and the packaging tools. `companion/` is the toolbox. `hot/` holds development deploy scripts. `docs/console-contract/` is the contract between the base and the interface.

---

## Origins and changes

The KNet base is a modified version of ZTEPlus 2.3.7 (by MiohalationM, GPL-3.0). KNet removed the web panel built into upstream. It added the interface trial and rescue page listed above, the capabilities API, pre-change snapshots, a built-in dual WAN engine, device controls, network history and diagnostics, and it changed the update signature and the package format. Encrypted DNS, domain filtering, the plugin platform, safe mode and configuration snapshots came from upstream and are not counted here. See the list in [Features](docs/FEATURES.en.md#what-knet-added-or-changed-compared-with-upstream).

## Acknowledgements

KNet stands on these projects:

- **ZTEPlus**, by MiohalationM and contributors, GPL-3.0. The KNet base, toolbox and model support all come from ZTEPlus 2.3.7. Without its groundwork and hardware acceptance tests on each model there would be no KNet.
- [Dual WAN manager](https://github.com/kongjue/zteplus-plugin-dualwan-ipv6) (kongjue/zteplus-plugin-dualwan-ipv6), GPL-3.0. The dual WAN engine in the base comes from this plugin.
- [HomeLab OS](https://github.com/imetn/homelab-os), by Ethan Zhao and contributors, MITNC-1.0. The [console](https://github.com/kongjue/knet-console) interface comes from it.
- [ZTEClash](https://github.com/longwudf/zteplus-plugin-zteclash), by longwudf, GPL-3.0. The [proxy plugin](https://github.com/kongjue/knet-proxy) comes from it.
- [Dropbear](https://github.com/mkj/dropbear) (Matt Johnston and others, MIT-style), [musl](https://musl.libc.org/) (MIT) and the [Go](https://go.dev/) extension libraries (BSD-3-Clause), used by the toolbox.

The acknowledgements for the interface and the proxy are in their own repositories. The full third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

The KNet base is released under [GPL-3.0](LICENSE). It is a modified version of ZTEPlus 2.3.7 and keeps the original copyright notices. See [SOURCE-OFFER.md](SOURCE-OFFER.md) for corresponding source. The console and the proxy plugin are separate packages; see their repositories for their licenses.

## Disclaimer

Use it only on your own devices. Back up before installing, and expose the management interface only to trusted networks. Configuration mistakes can cut off your internet or lose settings, and you bear that risk. This is an unofficial project. It has no connection with ZTE, Ubiquiti or any of the upstream authors, and is not authorized or endorsed by them.
