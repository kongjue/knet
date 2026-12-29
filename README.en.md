<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mark-dark.svg">
  <img src="docs/assets/mark.svg" width="80" alt="KNet Console">
</picture>

<h1>KNet Console</h1>

<h3>A router dashboard for phones and computers</h3>

<p>
  <img src="https://img.shields.io/badge/version-0.8.2-2563eb?style=flat-square" alt="Version 0.8.2">
  <a href="https://github.com/kongjue/knet/blob/main/README.en.md"><img src="https://img.shields.io/badge/requires_base-kongjue%2Fknet-059669?style=flat-square" alt="Requires base kongjue/knet"></a>
  <img src="https://img.shields.io/badge/UI-desktop_%26_mobile_%C2%B7_light_%26_dark-475569?style=flat-square" alt="Desktop and mobile, light and dark">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MITNC--1.0-0f172a?style=flat-square" alt="MITNC-1.0"></a>
</p>

<p>
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p>
  <a href="https://github.com/kongjue/knet/blob/main/README.en.md">Companion Base (KNet)</a> ·
  <a href="docs/FEATURES.en.md">Features</a> ·
  <a href="https://github.com/kongjue/knet/blob/main/docs/COMPATIBILITY.en.md">Supported models</a> ·
  <a href="https://github.com/kongjue/knet/blob/main/docs/INSTALL.en.md">Installation</a> ·
  <a href="https://github.com/kongjue/knet/blob/main/docs/INSTALL-WITH-AI.en.md">Install with AI</a> ·
  <a href="https://github.com/kongjue/knet/blob/main/docs/ADAPT-WITH-AI.en.md">AI adaptation guide</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<br>

<img src="docs/assets/overview.png" width="880" alt="Network overview and live speeds">
<br>
<sub>Network overview, port status, live throughput and DNS filtering at a glance (demo data)</sub>

</div>

<br>

**See your home network in a browser without reflashing your router.**

Follow a connection from a WAN port to an individual device on the network map. If things slow down, open the device to see its traffic and set a limit. After an outage, look back at what happened to each connection.

We’re starting with ZTE routers and have tested the Nebula MAX (ZXSLC SR1010). Help us support more models by checking port layouts, adding device icons or testing the interface on different screens—see the [AI adaptation guide](https://github.com/kongjue/knet/blob/main/docs/ADAPT-WITH-AI.en.md).

> [!IMPORTANT]
> **Requires the KNet base:** This repository is the everyday **web dashboard** and **must run on top of its companion [KNet base (kongjue/knet)](https://github.com/kongjue/knet/blob/main/README.en.md)**. It cannot be installed standalone or on stock firmware. The base provides the capabilities API and 120-second interface trial rollback—always install and update them as a matching pair (**base first, then console**).
>
> **Release candidate (0.8.2).** Hardware testing is currently limited to [one model and firmware version](https://github.com/kongjue/knet/blob/main/docs/COMPATIBILITY.en.md).

---

## What it does

### 🌐 See your home network

The overview shows broadband status, live speeds and active devices. The chassis view shows what is plugged into each port, and the topology shows how the router, sub-routers and devices connect. The time machine lets you look back at past events.

### 🎛️ Manage each device

Set a speed limit, a scheduled cut-off and a daily data quota per device, and allow it again for 30 minutes with one click. You can also rename devices, add notes, and see live rates and site history.

### 🛡️ Block ads, and fix false positives quickly

See how much was blocked today, and which domains and devices were blocked most. If one device is affected by mistake, pause filtering for that device only and it resumes on time.

### 🔍 Find out why the internet is down

Check broadband, DNS and the proxy in one go, with a result for each and a conclusion. You can also run a speed test on each line.

### 🔄 Update with confidence

The base, interface and proxy plugin update separately, with a backup first. A new interface is tried before it is kept, and you can go back to the previous version.

There are also dual WAN settings, port forwarding, address assignment and plugin management. With [KNet Proxy](https://github.com/kongjue/knet-proxy/blob/main/README.en.md) installed you can manage proxy exits, nodes and rules. See [Features](docs/FEATURES.en.md) for usage and limits.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/topology.png" alt="Topology with two broadband lines, sub-routers and devices"><br>
      <sub>Topology with dual WAN, sub-routers and devices</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/device-policy.png" alt="Speed limit and scheduled cut-off for a child's tablet"><br>
      <sub>Per-device speed limit, schedule and daily data quota</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/dns.png" alt="DNS filtering overview"><br>
      <sub>DNS filtering overview and per-device pause</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/diagnostics.png" alt="Network diagnosis results and details"><br>
      <sub>One-click network diagnosis and check details</sub>
    </td>
  </tr>
</table>

<p align="center"><sub>Devices and figures in the screenshots are demo data</sub></p>

---

## How it pairs with the KNet base and proxy

The **KNet base** provides the router services and rescue safety net; **KNet Console** provides the everyday desktop and mobile dashboard. They work as a tightly paired set:

```text
Router stock firmware (kept intact)
  └── KNet base (core service, device controls, dual WAN, DNS, API & rescue page)
        ├── KNet Console (this repo: everyday web dashboard, requires KNet base)
        └── KNet Proxy   (optional proxy plugin: managed inside KNet Console)
```

| Part | Repository | Role & requirement | Depends on & version | License |
| --- | --- | --- | --- | --- |
| **Base** | [kongjue/knet](https://github.com/kongjue/knet/blob/main/README.en.md) | **Required**: core service & rescue page; installed via knet's `companion/` toolbox | Nebula MAX; version **0.8.2** | GPL-3.0 |
| **Console** | [kongjue/knet-console](https://github.com/kongjue/knet-console/blob/main/README.en.md) (**this repository**) | **Required for daily UI**: without it you only have the rescue page; cannot run standalone | Pairs with **KNet base 0.8.x**; version **0.8.2** | MITNC-1.0 (source-available) |
| **Proxy plugin** | [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy/blob/main/README.en.md) | **Optional**: rule-based proxy add-on | Pairs with **KNet base 0.8.x** (ARM64); version **1.0.5** (package ID `zteclash`) | GPL-3.0-only |

Install and update in the order **base → console → proxy plugin**. Match product versions as a batch: base `0.8.2`, console `0.8.2`, proxy plugin `1.0.5`. (Internal plugin compatibility versions inside package manifests are satisfied automatically by the base.)

---

## Compatibility

| Model | Status |
| --- | --- |
| Nebula MAX (ZXSLC SR1010), firmware `V1.0.0.2B7.8000` | Development and test model, with its own chassis view |
| Other models | Untested; generic chassis |

The console follows the base: models the base does not support are not supported here either. See [knet compatibility](https://github.com/kongjue/knet/blob/main/docs/COMPATIBILITY.en.md).

---

## Install

1. Install the companion **[KNet base](https://github.com/kongjue/knet/blob/main/README.en.md)** first following [knet installation](https://github.com/kongjue/knet/blob/main/docs/INSTALL.en.md) (or [Install with AI](https://github.com/kongjue/knet/blob/main/docs/INSTALL-WITH-AI.en.md)).
2. On the base's recovery page, upload `knet-console-0.8.2-any.kpkg` and click "Try and activate". The interface confirms itself once loaded and falls back if not confirmed within 120 seconds.
3. Future updates live under "Panel settings → Updates": **update the base first, then the console**.

---

## What has been tested

On 2026-12-29 the maintainer tested these on one Nebula MAX (ZXSLC SR1010):

- **Passed**: install and trial confirmation, updating to 0.8.1 from the web page, dual WAN status, showing only unresolved alerts on the home page, and download limits and scheduled cut-off for one device.
- **Not tested on hardware**: upload limits, daily quotas, trial timeout rollback and automatic WAN failover.

Other features were tried with demo data or unit tests, and were not tested one by one on hardware.

---

## Recovery

If the interface does not open, change the path to `/ui/rescue` for the base's built-in recovery page, where you can restore the old interface or reinstall. Open `/ui/default` when done. See [knet installation](https://github.com/kongjue/knet/blob/main/docs/INSTALL.en.md#9-when-something-goes-wrong).

---

## FAQ

**Can it run standalone or on stock ZTEPlus?**　Not supported. It pairs tightly with the [KNet base](https://github.com/kongjue/knet/blob/main/README.en.md), requires its capability API and trial mechanism, and has only been tested on the KNet base.

**Why are some pages missing?**　The console shows pages according to the capabilities the base reports. Features the hardware or firmware cannot do are hidden; features that are off show how to turn them on.

**Does it work on a phone?**　Yes. It has its own phone layout.

---

## Build from source

Requires Node.js and pnpm. For a standalone build, run `go build ./cmd/rpkg` in the base's `src/zteplus` and set `RPKG_BIN` to the absolute path of the tool. Development keys live in `.keys/` and packages go to `release/`.

```powershell
pnpm install --frozen-lockfile
pnpm run build
pnpm run pack
```

Layout: `src/features/` holds the pages, `src/engine/` talks to the base, `mock/` and `demo/` hold demo data, and `package/` and `scripts/` do the packaging.

---

## Origins and changes

The interface is based on [HomeLab OS](https://github.com/imetn/homelab-os) (commit `a8f4757`). KNet replaced the backend with the KNet base, wrote new pages for DNS & filtering, diagnosis, firewall, plugins and software updates, rewrote the proxy panel (for ZTEClash), device control and dual WAN, and added the SR1010 chassis and `.kpkg` trials. HomeLab OS's own interface framework, topology, floor plan and time machine are not counted. See the list in [Features](docs/FEATURES.en.md#what-knet-added-or-changed-compared-with-upstream) and section 2 of the [NOTICE](NOTICE.md).

## Acknowledgements

- [HomeLab OS](https://github.com/imetn/homelab-os) by Ethan Zhao and contributors, MITNC-1.0. The console's interface, interactions and most page frameworks come from it.
- ZTEPlus 2.3.7 by MiohalationM and contributors, GPL-3.0. The KNet base the console talks to is a modified version of it; see [knet's acknowledgements](https://github.com/kongjue/knet/blob/main/README.en.md#acknowledgements).
- [Kubai Icons](https://github.com/kubai087/kubai-icons), MIT, interface icons.
- [Liquid Glass UI](https://github.com/bilalgursen/liquid-glass) by Bilal Abdullah Gürşen, MIT, the glass effect component.
- [React](https://github.com/facebook/react), [Vite](https://github.com/vitejs/vite) and [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss), MIT.
- [Natural Earth](https://www.naturalearthdata.com/), public domain, the world map outline on the proxy page.

The layout style is inspired by UniFi OS. This project has no connection with Ubiquiti. The full list of dependencies and assets is in the [NOTICE](NOTICE.md).

## License

This project is released under [MITNC-1.0](LICENSE), inherited from HomeLab OS.

- It is a source-available license, not a general open source license approved by the OSI.
- Its terms are largely those of MIT: you may use, modify and distribute.
- Section 2 excludes Anthropic, PBC and its affiliates, including their automated systems, and grants them no rights.
- Any redistribution or modification must keep the full license text, including section 2.

This is a summary, not legal advice. The [LICENSE](LICENSE) text governs. Third-party sources and licenses are in the [NOTICE](NOTICE.md).

## Disclaimer

Use only on your own equipment. Back up first and restrict management access to trusted networks. A wrong setting can cause outages or lost settings, and you take that risk. This unofficial project is not affiliated with ZTE, Ubiquiti or the upstream authors, and has no authorization or endorsement from them.
