<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mark-dark.svg">
  <img src="docs/assets/mark.svg" width="80" alt="KNet">
</picture>

<h1>KNet</h1>

<h3>A better router dashboard without reflashing</h3>

<p>
  <img src="https://img.shields.io/badge/version-0.9.0--beta.2-2563eb?style=flat-square" alt="Version 0.9.0-beta.2">
  <img src="https://img.shields.io/badge/install-no_reflash_%C2%B7_single_binary-059669?style=flat-square" alt="No reflash, single binary">
  <img src="https://img.shields.io/badge/arch-ARM64_%C2%B7_starting_with_ZTE-475569?style=flat-square" alt="ARM64, starting with ZTE">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0_%2F_MIT-0f172a?style=flat-square" alt="GPL-3.0 / MIT"></a>
</p>

<p>
  <strong><a href="https://knet-console-demo.kongjue.chatgpt.site">Live Demo</a></strong><br>
  All data is simulated. The demo never connects to or modifies real devices. Check the demo site for the version it runs.
</p>

<p>
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p>
  <a href="src/console/README.en.md">Built-in Dashboard Source (src/console)</a> ·
  <a href="docs/FEATURES.en.md">Features</a> ·
  <a href="docs/COMPATIBILITY.en.md">Supported models</a> ·
  <a href="docs/INSTALL.en.md">Installation</a> ·
  <a href="docs/INSTALL-WITH-AI.en.md">Install with AI</a> ·
  <a href="docs/ADAPT-WITH-AI.en.md">AI adaptation guide</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/overview-dark.png">
  <img src="docs/assets/overview-light.png" width="880" alt="KNet built-in dashboard network overview, port status, live throughput and DNS filtering">
</picture>
<br>
<sub>Built-in dashboard (<a href="src/console/README.en.md">KNet Console</a>): network overview, port status, live throughput and DNS filtering (auto light/dark theme, demo data)</sub>

</div>

<br>

**Keep your router’s original firmware and manage your home network from one place.**

Which device is using all the bandwidth? Which internet connection is your computer on? Can the kids’ tablet go offline at 10 every night? KNet lets you see live traffic, choose a WAN and set device schedules from the same dashboard.

KNet runs on the router’s extension partition and can be uninstalled cleanly. The installer backs up your stock configuration and explains which settings will change before writing. Starting with **v0.9.0**, the web dashboard is merged into this repository and pre-gzipped inside the single `zteplus.xz` image—ready on `:9099` right after install, with atomic updates/rollback and a standalone `/ui/rescue` fallback page.

**We’re starting with ZTE routers.** We’ve tested the ZTE Nebula MAX (ZXSLC SR1010). Developers are welcome to bring KNet to more models and brands—starting with a hardware profile or a verified port map in the [AI adaptation guide](docs/ADAPT-WITH-AI.en.md).

> [!IMPORTANT]
> **Unified single-binary monorepo (since v0.9.0):** The former `kongjue/knet-console` repo is now archived and merged into `src/console/`. Base and dashboard ship together in one `zteplus.xz` package, while the optional proxy plugin remains independent in [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy).
>
> See [published builds](https://github.com/kongjue/knet/releases) and [compatibility](docs/COMPATIBILITY.en.md).

---

## Highlights

### 🧰 3-Step No-Reflash Toolbox (KNet-Tool) & AI-Guided Setup

- **Stock firmware & hardware offload kept intact:** Does not touch stock system partitions and preserves stock Wi-Fi and hardware forwarding. All changes stay on reversible extension partitions and config tables, so you can uninstall or restore stock at any time.
- **Mandatory cold backup & security hardening:** Enforces a verified cold backup of stock configuration before writing; sets up persistent public-key SSH in one click while disabling plaintext Telnet and silent updates.
- **AI-guided local wizard:** AI assistants can launch the local installer via the zero-argument `knet_open_installer` tool, keeping passwords and write confirmations strictly in the local window.

### 🛡️ Hard to Break: Atomic Single-Package Upgrades, Auto Snapshots & Built-in Rescue

- **Single package with automatic rollback:** Base and pre-gzipped dashboard ship together in one `zteplus.xz`. Every upgrade backs up the previous image and self-checks on boot, automatically rolling back on failure, plus one-click "Restore previous version" and confirmed service/router restart.
- **Automatic pre-change snapshots:** Settings are backed up before every system upgrade or plugin install; if backup fails, KNet asks before proceeding.
- **Built-in `/ui/rescue` page:** Even if the main dashboard fails to load or safe mode triggers, the standalone 28 KiB `/ui/rescue` page lets you inspect status, revert to the previous system image, restore snapshots, or disable all plugins.

### 🌐 Full-Visibility Dashboard (Desktop & Mobile, Light & Dark)

- **See your entire network clearly:** Dedicated desktop and mobile layouts with automatic light/dark themes, including unbranded chassis port mapping, live Dual WAN → main router → sub-routers → client topology, home floor-plan Wi-Fi coverage map, Time Machine history, and an overview showing only unresolved alerts.
- **Honest about capabilities:** Features the hardware or firmware cannot do are hidden automatically, and unavailable ones explain why.
- **Pure LAN, zero telemetry:** Served entirely from the router with no cloud dependency or telemetry, so you can open and manage it even when the internet is down.

### 🎛️ Per-Device Controls & Built-in Dual-WAN Engine

- **Fine-grained device policies:** Per-device upload/download speed limits, scheduled cut-offs, daily data quotas, and one-click 30-minute pass—plus device renaming, notes, live rates, and visit history.
- **Built-in Dual-WAN engine:** Routes traffic by device, port, or weight, configures IPv4 and IPv6 separately, and fails over automatically when the primary line drops.

### 🔒 Encrypted DNS, 16-Slot Ad Blocking & Full Home-Network Toolkit

- **Encrypted DNS & 16-slot ad blocking:** Concurrent DoT/DoH upstream latency testing for best-server selection; 16-slot rule-based ad blocking with IPv6 leak prevention and flash-budget protection, per-device temporary bypass, and custom Hosts.
- **Full-path diagnostics & home network tools:** One-click end-to-end network diagnosis (broadband, DNS, and proxy with clear conclusions) and per-line speed tests, plus firewall & port forwarding, DHCP static leases, Wake-on-LAN (WOL), LAN SideStore auto-refresh, and clock sync.

### 🧩 Hot-Load `.kpkg` Plugins, Unified System Updates & Native AI (MCP)

- **Reboot-free `.kpkg` plugins & independent proxy management:** Install or disable plugins without rebooting; install, update, and roll back the optional [KNet Proxy](https://github.com/kongjue/knet-proxy/blob/main/README.en.md) plugin independently on the Plugins page.
- **Unified system updates (Stable / Beta channels) & USB archiving:** Update base and built-in console together under Settings → Updates with Stable (default) and Beta channels (switching back to Stable never downgrades), Ed25519 signature verification, anti-downgrade checks, and CN mirror fallback; attach USB storage for backups and logs.
- **Native LAN AI (MCP):** Built-in LAN MCP interface for read-only diagnostics and tiered network tuning.

See [Features](docs/FEATURES.en.md) for usage and limits, and [KNet Console](src/console/README.en.md#what-it-does) and [KNet Proxy](https://github.com/kongjue/knet-proxy/blob/main/README.en.md#what-it-does) for the built-in dashboard and optional proxy.

---

## Screenshots

### Mobile view

<table>
  <tr>
    <td align="center" width="25%">
      <a href="docs/assets/mobile-overview.png"><img src="docs/assets/mobile-overview.png" alt="Mobile network overview"></a><br>
      <sub>Network overview</sub>
    </td>
    <td align="center" width="25%">
      <a href="docs/assets/mobile-policy.png"><img src="docs/assets/mobile-policy.png" alt="Mobile device speed limits and schedules"></a><br>
      <sub>Device policy</sub>
    </td>
    <td align="center" width="25%">
      <a href="docs/assets/mobile-dns.png"><img src="docs/assets/mobile-dns.png" alt="Mobile encrypted DNS and ad blocking"></a><br>
      <sub>DNS & ad blocking</sub>
    </td>
    <td align="center" width="25%">
      <a href="docs/assets/mobile-topology.png"><img src="docs/assets/mobile-topology.png" alt="Mobile live network topology"></a><br>
      <sub>Topology</sub>
    </td>
  </tr>
</table>

### Desktop highlights

<table>
  <tr>
    <td align="center" width="50%">
      <a href="docs/assets/topology.png"><img src="docs/assets/topology.png" alt="Live topology with dual WAN, sub-routers and devices"></a><br>
      <sub>Dual WAN, main router, sub-routers &amp; live client topology</sub>
    </td>
    <td align="center" width="50%">
      <a href="docs/assets/device-policy.png"><img src="docs/assets/device-policy.png" alt="Per-device speed limit, scheduled cut-off and daily quota"></a><br>
      <sub>Per-device speed limit, schedule &amp; daily data quota</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <a href="docs/assets/dns.png"><img src="docs/assets/dns.png" alt="Encrypted DNS and 16-slot ad blocking overview"></a><br>
      <sub>Encrypted DNS, 16-slot ad blocking &amp; per-device bypass</sub>
    </td>
    <td align="center" width="50%">
      <a href="docs/assets/diagnostics.png"><img src="docs/assets/diagnostics.png" alt="One-click network diagnosis results and check details"></a><br>
      <sub>One-click full-path diagnosis &amp; per-line speed test</sub>
    </td>
  </tr>
</table>

<details>
<summary><b>More desktop screenshots (Chassis Ports / Software Updates / Plugins / Time Machine)</b></summary>

<table>
  <tr>
    <td align="center" width="50%">
      <a href="docs/assets/ports.png"><img src="docs/assets/ports.png" alt="Unbranded chassis port mapping"></a><br>
      <sub>Unbranded chassis port mapping</sub>
    </td>
    <td align="center" width="50%">
      <a href="docs/assets/update.png"><img src="docs/assets/update.png" alt="Unified system updates with Stable and Beta channels"></a><br>
      <sub>Unified system updates &amp; Stable/Beta channels</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <a href="docs/assets/plugins.png"><img src="docs/assets/plugins.png" alt="Hot-load .kpkg plugin management"></a><br>
      <sub>Hot-load .kpkg plugin management</sub>
    </td>
    <td align="center" width="50%">
      <a href="docs/assets/timeline.png"><img src="docs/assets/timeline.png" alt="Time Machine event history"></a><br>
      <sub>Time Machine event history</sub>
    </td>
  </tr>
</table>

</details>

<p align="center"><sub>Devices and figures in the screenshots are demo data; click any image to zoom</sub></p>

---

## Architecture: Single-Binary Core & Independent Plugins

Base, pre-gzipped built-in dashboard, and installer toolbox live in this repository. Optional plugins such as the proxy remain independent.

```text
Router stock firmware (kept intact)
  └── KNet System (this repo, single zteplus.xz: Go control plane + pre-gzipped KNet Console + /ui/rescue fallback)
        └── KNet Proxy & other .kpkg plugins (separate repos, installed & updated independently on the Plugins page)
```

| Part | Repository | Role & requirement | Depends on & version | License |
| --- | --- | --- | --- | --- |
| **KNet System (Base + Built-in Console)** | [kongjue/knet](https://github.com/kongjue/knet) (**this repository**) | **Required**: core service, pre-gzipped built-in console UI & `/ui/rescue` fallback; installed via `companion/` toolbox | Nebula MAX; current Beta **0.9.0-beta.2** (Stable `0.8.3`) | GPL-3.0 / MIT (`src/console`) |
| **Console Source** | [src/console](src/console/README.en.md) | Merged into this monorepo and embedded into the single `zteplus.xz` image since `v0.9.0` | Versioned together with base: **0.9.0-beta.2** | MIT |
| **Proxy plugin** | [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy/blob/main/README.en.md) | **Optional**: installed and updated independently on the Plugins page | Pairs with **KNet base** (ARM64); version **1.1.1** (package ID `zteclash`) | GPL-3.0-only |

See [release & single-binary guide](docs/RELEASE.md) and [monorepo notes](docs/MONOREPO.md).

---

## Contributing: Which repository?

Choose the right repository before opening an Issue or Pull Request:

| What you are changing / reporting | Repository |
| --- | --- |
| UI styling, layouts, mobile responsiveness, chassis/port diagrams, translations, demo/mock data | [src/console](src/console) |
| Router backend service, capabilities API, dual-WAN engine, speed-limit/cut-off enforcement, DNS & ad blocking, plugin host, signed online updates, built-in rescue page (`/ui/rescue`), installer toolbox (`KNet-Tool`), new model adaptation | [kongjue/knet](https://github.com/kongjue/knet) (**this repository**) |
| Traffic-splitting proxy core and automatic rule updates | [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy) |

- Submit API contracts, backend and console changes in one PR.
- **Not sure where to file?** Open an Issue in [kongjue/knet](https://github.com/kongjue/knet/issues) first and maintainers will triage it. See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines.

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
3. In the “安装 KNet” step, choose the published `zteplus.xz` (or online install) and verify the signature, version and SHA-256 before confirming.
4. Open `http://<router address>:9099` to enter the built-in KNet dashboard directly and set a KNet panel password (separate from the stock router admin password). If anything ever goes wrong, `/ui/rescue` stays available as a standalone recovery page.
5. If you need traffic-splitting proxy support, install or update [KNet Proxy](https://github.com/kongjue/knet-proxy/blob/main/README.en.md) (`zteclash-1.1.1-arm64.kpkg`) from the Plugins page.

---

## What has been tested

Hardware verification performed on a Nebula MAX (`ZXSLC SR1010`, firmware `V1.0.0.2B7.8000`):

| Date | Feature | Result |
| --- | --- | --- |
| 2027-01-02 | Online Beta-channel upgrade `v0.9.0-beta.1` → `v0.9.0-beta.2` (single binary) | Passed; confirmed in 13 s with internet uninterrupted, built-in gzip dashboard live, and proxy daemon auto-restored |
| 2027-01-02 | Pre-gzipped built-in dashboard, `/ui/rescue` & `/ui/default` switching, unauthenticated `401` enforcement | Passed (Chrome headless render with zero errors; ~21.3 MiB free on `/Plugin`) |
| 2026-12-29 | Dual WAN online (IPv4/IPv6), per-device download limit, scheduled cut-off & auto-recovery | Passed |
| — | Upload limits, daily quotas, automatic WAN failover, proxy `1.1.1` live traffic splitting | Covered by offline tests; further hardware checks pending |

Other features are covered by offline unit tests and simulated demo verification.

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

**Do I still need to download and install a separate console package?**　No—starting with **v0.9.0**, the web dashboard is pre-gzipped inside the single `zteplus.xz` image and opens directly on `:9099`, while `/ui/rescue` stays built in for recovery.

**Can I install it on other models?**　Not on Lite models or toolbox-only models. Other full models have not been tested. See [Compatibility](docs/COMPATIBILITY.en.md).

**Can it run alongside ZTEPlus?**　No. The KNet base installs in the place of upstream ZTEPlus, so installing KNet replaces ZTEPlus.

**Does the proxy handle UDP and IPv6?**　No. The proxy plugin only takes over IPv4 TCP. See [knet-proxy](https://github.com/kongjue/knet-proxy/blob/main/README.en.md#what-it-does).

**Why does the toolbox call it an unsigned package?**　The toolbox could not verify a KNet signature. Verify the source and SHA-256 with the package provider. Stop if you cannot verify them.

**Does it change the stock system?**　It does not reflash the firmware. The toolbox's changes go into the extension partition and configuration tables, which can be reverted. You can uninstall or restore stock with the toolbox. See [Install, section 10](docs/INSTALL.en.md#10-uninstall).

---

## Build from source

In the repository root, use Node 22+ (with Corepack/pnpm), Go 1.26.12 (specified in `src/zteplus/go.mod`), and `xz` to build the unified single-binary Linux ARM64 candidate (builds the React console, stages pre-gzipped assets, and compiles with `-tags embed_console`):

```sh
node scripts/candidate.mjs all
```

On Windows PowerShell, you can also run:

```powershell
./build-sr1010.ps1
xz -T0 -9e --check=crc32 -k dist-sr1010/zteplus
```

Source layout: `src/zteplus/` holds the pure-stdlib Go service, rescue page, and packaging/signing tools; `src/console/` holds the React dashboard; `companion/` is the desktop & mobile installer toolbox; `scripts/` holds staging/candidate build scripts; `docs/console-contract/` documents the API contract.

---

## Origins and changes

The KNet base originated from ZTEPlus 2.3.7 (by MiohalationM, GPL-3.0) with selected upstream daemon/toolbox fixes backported (such as non-blocking `PluginInfo` startup, live-rate sawtooth fixes, dynamic plugin memory watermarks, confirmed restart/reboot, and mobile backup exports). KNet replaces the upstream web UI with a pre-gzipped built-in dashboard customized from HomeLab OS (standard MIT), and adds the capabilities API, pre-change snapshots, Stable/Beta release channels, built-in dual-WAN engine, per-device controls, network history & diagnostics, and independent Ed25519 signing. See [Features](docs/FEATURES.en.md#what-knet-added-or-changed-compared-with-upstream) and [monorepo notes](docs/MONOREPO.md).

## Acknowledgements

KNet stands on these projects:

- **ZTEPlus**, by MiohalationM and contributors, GPL-3.0. The KNet base, toolbox and model support all come from ZTEPlus 2.3.7. Without its groundwork and hardware acceptance tests on each model there would be no KNet.
- [Dual WAN manager](https://github.com/kongjue/zteplus-plugin-dualwan-ipv6) (kongjue/zteplus-plugin-dualwan-ipv6), GPL-3.0. The dual WAN engine in the base comes from this plugin.
- [HomeLab OS](https://github.com/imetn/homelab-os), by Ethan Zhao and contributors, MIT. The [console](src/console) interface comes from it.
- [ZTEClash](https://github.com/longwudf/zteplus-plugin-zteclash), by longwudf, GPL-3.0. The [proxy plugin](https://github.com/kongjue/knet-proxy) comes from it.
- [Dropbear](https://github.com/mkj/dropbear) (Matt Johnston and others, MIT-style), [musl](https://musl.libc.org/) (MIT) and the [Go](https://go.dev/) extension libraries (BSD-3-Clause), used by the toolbox.

The acknowledgements for the interface and the proxy are in their own repositories. The full third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

The KNet base is released under [GPL-3.0](LICENSE). It is a modified version of ZTEPlus 2.3.7 and keeps the original copyright notices. See [SOURCE-OFFER.md](SOURCE-OFFER.md) for corresponding source. The console and the proxy plugin are separate packages; see [console notices](src/console/NOTICE.md) and the proxy repository.

## Disclaimer

Use it only on your own devices. Back up before installing, and expose the management interface only to trusted networks. Configuration mistakes can cut off your internet or lose settings, and you bear that risk. This is an unofficial project. It has no connection with ZTE, Ubiquiti or any of the upstream authors, and is not authorized or endorsed by them.
