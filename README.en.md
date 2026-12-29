[简体中文](README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mark-dark.svg">
  <img src="docs/assets/mark.svg" width="56" alt="KNet">
</picture>

# KNet

KNet runs on the router, applies settings and serves the console.

**KNet 0.8.0 · unreleased**

| Repository | Role |
| --- | --- |
| knet | Required router service and built-in recovery page |
| knet-console | Separately installed management UI requiring the KNet base |
| knet-proxy | Optional proxy for IPv4 TCP only |

## Features

Check connections and DNS, manage supported dual-WAN and forwarding settings, install plugins and restore snapshots.

![Router recovery page after signing in](docs/assets/rescue.png)

![Confirmation dialog for trying and activating a management interface](docs/assets/ui-trial.png)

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

Use PowerShell and Go 1.26.12 at the source root. The Linux ARM64 output `dist-sr1010/zteplus` is an uncompressed executable.

```powershell
./build-sr1010.ps1
```

## Source layout

`src/zteplus/` contains the Go service, rescue UI and packager. See `companion/` for upstream toolbox code, `hot/` for deployment scripts and `docs/console-contract/` for the API contract.

## License and origins

Based on [ZTEPlus](https://github.com/MiohalationM/zteplus) 2.3.7 · MiohalationM · GPL-3.0 · [LICENSE](LICENSE)

See [source information](SOURCE-OFFER.md) and [third-party notices](THIRD_PARTY_NOTICES.md).

## Safety and disclaimer

Use only on your own equipment. Back up first and restrict management access to trusted networks. You assume the risk of outages or lost settings. This unofficial project is unaffiliated with and has no authorization or endorsement from ZTE, Ubiquiti or upstream authors.
