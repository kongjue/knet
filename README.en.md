[简体中文](README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mark-dark.svg">
  <img src="docs/assets/mark.svg" width="56" alt="KNet">
</picture>

# KNet Console

KNet Console is the web interface for the KNet base. It cannot be installed on stock ZTEPlus.

**KNet 0.8.0 · unreleased**

| Repository | Role |
| --- | --- |
| knet | Required router service and built-in recovery page |
| knet-console | Separately installed management UI requiring the KNet base |
| knet-proxy | Optional proxy for IPv4 TCP only |

## Features

Explore devices and topology, run diagnostics and speed tests, review history and manage supported dual-WAN, filtering and forwarding settings.

![Network overview and live throughput](docs/assets/overview.png)

![Network topology with dual WAN, access points, and clients](docs/assets/topology.png)

![Completed network diagnosis and check details](docs/assets/diagnostics.png)

Only the Nebula MAX (SR1010) has had substantial hardware testing. Other models remain unconfirmed. Device rate limits and scheduled blocking still need hardware validation.

## Install and update

Back up the router configuration and retain working packages. KNet has no one-click installer yet. For initial access, see the [ZTEPlus](https://github.com/MiohalationM/zteplus) documentation.

1. Manually select the **KNet base package** for your model in the upstream toolbox.
2. Open the base management address, set a password or sign in, then upload `knet-console-0.8.0.kpkg` on the recovery page. Start a trial. The UI confirms automatically after loading or falls back after 120 seconds.
3. For proxy support, import `zteclash-1.0.5-arm64.kpkg` locally in plugin management, configure it and enable it.

Update the base first, then import and try the new UI. Update plugins separately. Both UI and plugin packages use `.kpkg` and also accept `.rpkg`. A KNet update feed and curated plugin list are planned.

## Recovery

Open `/ui/rescue` on the same management host. Sign in to inspect the fallback reason, reinstall or revert the UI, or disable all plugins. Use `/ui/default` to leave recovery in this browser. If recovery also fails, check local connectivity and the base service.

## Build from source

Use Node.js and pnpm. Run `go build ./cmd/rpkg` in the base’s `src/zteplus` and set `RPKG_BIN` to the absolute executable path. Development keys live in `.keys/` and packages in `release/`.

```powershell
pnpm install --frozen-lockfile
pnpm run build
pnpm run pack
```

## Source layout

`src/features/` holds pages, `src/engine/` connects to the base, `mock/` and `demo/` provide examples, and `package/` and `scripts/` handle packaging.

## License and origins

Based on [HomeLab OS](https://github.com/imetn/homelab-os) · Ethan Zhao and contributors · MITNC-1.0 · [LICENSE](LICENSE)

Source-available under the restrictions in Section 2. See [NOTICE](NOTICE.md). The layout draws inspiration from UniFi OS.

## Safety and disclaimer

Use only on your own equipment. Back up first and restrict management access to trusted networks. You assume the risk of outages or lost settings. This unofficial project is unaffiliated with and has no authorization or endorsement from ZTE, Ubiquiti or upstream authors.
