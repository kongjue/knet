[中文](README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mark-dark.svg">
  <img src="docs/assets/mark.svg" width="56" alt="KNet">
</picture>

# KNet Console · A router dashboard for phones and computers

[Features](docs/FEATURES.en.md) · [Supported models](https://github.com/kongjue/knet/blob/main/docs/COMPATIBILITY.en.md) · [Installation](https://github.com/kongjue/knet/blob/main/docs/INSTALL.en.md) · [Install with AI](https://github.com/kongjue/knet/blob/main/docs/INSTALL-WITH-AI.en.md) · [AI adaptation guide](https://github.com/kongjue/knet/blob/main/docs/ADAPT-WITH-AI.en.md) · [Contribute](CONTRIBUTING.md)

**See your home network in a browser without reflashing your router.**

Follow a connection from a WAN port to an individual device on the network map. If things slow down, open the device to see its traffic and set a limit. After an outage, look back at what happened to each connection.

We’re starting with ZTE routers and have tested the Nebula MAX (SR1010). Help us support more models by checking port layouts, adding device icons or testing the interface on different screens.

> **Private preview.** No public downloads yet. Hardware testing is limited to [one model and firmware version](https://github.com/kongjue/knet/blob/main/docs/COMPATIBILITY.en.md).

## What it does

### See your home network

The overview shows broadband status, live speeds and active devices. The chassis view shows what is plugged into each port, and the topology shows how the router, sub-routers and devices connect. The time machine lets you look back at past events.

![Network overview and live speeds](docs/assets/overview.png)

![Topology with two broadband lines, sub-routers and devices](docs/assets/topology.png)

### Manage each device

Set a speed limit, a scheduled cut-off and a daily data quota per device, and allow it again for 30 minutes with one click. You can also rename devices, add notes, and see live rates and site history.

![Speed limit and scheduled cut-off for a child's tablet](docs/assets/device-policy.png)

### Block ads, and fix false positives quickly

See how much was blocked today, and which domains and devices were blocked most. If one device is affected by mistake, pause filtering for that device only and it resumes on time.

![DNS filtering overview](docs/assets/dns.png)

### Find out why the internet is down

Check broadband, DNS and the proxy in one go, with a result for each and a conclusion. You can also run a speed test on each line.

![Network diagnosis results and details](docs/assets/diagnostics.png)

### Update with confidence

The base, interface and proxy plugin update separately, with a backup first. A new interface is tried before it is kept, and you can go back to the previous version.

There are also dual WAN settings, port forwarding, address assignment and plugin management. With [KNet Proxy](https://github.com/kongjue/knet-proxy) installed you can manage proxy exits, nodes and rules. See [Features](docs/FEATURES.en.md) for usage and limits.

Devices and figures in the screenshots are demo data.

## KNet has three parts

| Part | Repository | Required | Depends on | Version | License |
| --- | --- | --- | --- | --- | --- |
| Base | [kongjue/knet](https://github.com/kongjue/knet) | Required | 星云 MAX; installed with the toolbox in the knet repository's `companion/` | 0.8.1 (compatibility version 2.3.7) | GPL-3.0 |
| Console | [kongjue/knet-console](https://github.com/kongjue/knet-console) (**this repository**) | Recommended; without it you only have the rescue page | Base, compatibility version 2.3.7 or later, contract 1.x | 0.8.1 | MITNC-1.0 (source-available) |
| Proxy plugin | [kongjue/knet-proxy](https://github.com/kongjue/knet-proxy) | Optional | Base, compatibility version 2.2.0 or later; ARM64 | 1.0.5 (package ID `zteclash`) | GPL-3.0-only |

Install in the order base → console → proxy plugin, and update in the same order. Use versions from the same batch: base 0.8.1, console 0.8.1, proxy plugin 1.0.5.

## Compatibility

| Model | Status |
| --- | --- |
| Nebula MAX (ZXSLC SR1010), firmware V1.0.0.2B7.8000 | Development and test model, with its own chassis view |
| Other models | Untested; generic chassis |

The console follows the base: models the base does not support are not supported here either. See [knet compatibility](https://github.com/kongjue/knet/blob/main/docs/COMPATIBILITY.en.md).

## Install

Install the KNet base first, then upload `knet-console-0.8.1.kpkg` on the recovery page and click "Try and activate". The interface confirms itself once loaded and falls back if not confirmed within 120 seconds. Full steps are in [knet installation](https://github.com/kongjue/knet/blob/main/docs/INSTALL.en.md). To have an AI assistant work through it with you, see [Install with AI](https://github.com/kongjue/knet/blob/main/docs/INSTALL-WITH-AI.en.md).

Updates are under "Panel settings → Updates": base first, then the interface.

## What has been tested

On 2026-12-29 the maintainer tested these on one 星云 MAX (SR1010):

- **Passed**: install and trial confirmation, updating to 0.8.1 from the web page, dual WAN status, showing only unresolved alerts on the home page, and download limits and scheduled cut-off for one device.
- **Not tested on hardware**: upload limits, daily quotas, trial timeout rollback and automatic WAN failover.

Other features were tried with demo data or unit tests, and were not tested one by one on hardware.

## Recovery

If the interface does not open, change the path to `/ui/rescue` for the recovery page, where you can restore the old interface or reinstall. Open `/ui/default` when done. See [knet installation](https://github.com/kongjue/knet/blob/main/docs/INSTALL.en.md#9-when-something-goes-wrong).

## FAQ

**Does it run on stock ZTEPlus?** Not supported. It needs the KNet base's capability API and trial mechanism and has been tested only on the KNet base.

**Why are some pages missing?** The console shows pages according to the capabilities the base reports. Features the hardware or firmware cannot do are hidden; features that are off show how to turn them on.

**Does it work on a phone?** Yes. It has its own phone layout.

## Build from source

**The source has not been uploaded yet.** Once it is, you need Node.js and pnpm. For a standalone build, run `go build ./cmd/rpkg` in the base's `src/zteplus` and set `RPKG_BIN` to the absolute path of the tool. Development keys live in `.keys/` and packages go to `release/`.

```powershell
pnpm install --frozen-lockfile
pnpm run build
pnpm run pack
```

Layout: `src/features/` holds the pages, `src/engine/` talks to the base, `mock/` and `demo/` hold demo data, and `package/` and `scripts/` do the packaging.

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
