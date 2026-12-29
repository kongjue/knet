[简体中文](COMPATIBILITY.md)

# Compatibility

This page has two parts: where KNet itself has been used, and which ZTE models are registered in the toolbox profiles. Keep the two apart.

The [console (knet-console)](https://github.com/kongjue/knet-console) and the [proxy plugin (knet-proxy)](https://github.com/kongjue/knet-proxy) follow the base: models the base does not support are not supported by them either. Install steps are in [Installation](INSTALL.en.md); to adapt a new model with AI, see [AI adaptation guide](ADAPT-WITH-AI.en.md).

## KNet's own testing

| Model | Admin model name | Firmware | Status |
| --- | --- | --- | --- |
| ZTE Nebula MAX (星云 MAX) | ZXSLC SR1010 | V1.0.0.2B7.8000 | KNet is developed and used on this model only |

- No other model or firmware has been tested.
- On 2026-12-29 the maintainer tested the following on one SR1010: installing the base and console, automatic confirmation after the trial, updating to 0.8.1 by upload in the web page, two broadband lines online with IPv4 and IPv6 status, a download limit for one device and its removal, and a scheduled cut-off with recovery on time. DNS filtering and the proxy plugin were running. Upload limits, daily quotas, automatic WAN failover and trial timeout rollback still need hardware tests.
- KNet 0.8.1 is still a private, unreleased preview. The next-version three-step toolbox wizard (Connect, Back up, Install KNet), `knet-tool assist` / `install-mcp`, and the recovery-page online console installer are currently verified offline locally and have not been tested on hardware yet.

## Which kinds of model KNet can run on

KNet builds only the full Linux ARM64 base (`build-sr1010.ps1` sets `GOOS=linux` and `GOARCH=arm64` and builds the main program only). It does not build upstream's Lite program and ships no Lite package.

| Upstream tier | Models | KNet |
| --- | --- | --- |
| Full (Tier 2) | SR1010 | Development and test model |
| Full (Tier 2) | SR1010_P, SR7420, SR7410, SR7310, SR7110, SR7100, SR7011 | Untested. This does not mean they work |
| Lite Beta | SR6110, SR6211, E2631 | Not supported |
| Basic toolbox only | SR6001_T, E2631_T | Not supported |

Why:

- Lite models have no separate `/Plugin` partition. The toolbox installs the Lite program on them (`zteplus-lite-arm64.xz` or `zteplus-lite-arm5.xz`) under `/status/zteplus-lite`. KNet has no such package.
- For toolbox-only models the toolbox offers no install, only config backup, Telnet on/off and restore.
- E2631 is 32-bit ARMv5. The KNet base is a 64-bit ARM64 program and cannot run there.

Nebula MAX PoE (ZXSLC SR1010_P): upstream registers it as an alias of SR1010 and says the board, firmware and partitions are the same. KNet has not been tested on the PoE model.

Other full models: the new toolbox warns "KNet 未在此机型验证" (unverified model) on Step 1 and requires explicit acknowledgement before continuing (while Lite and toolbox-only models are blocked from installing the KNet base, though backup and restore remain available under Advanced). The KNet base package is larger than upstream's, and whether it fits on models with a smaller `/Plugin` has not been checked. BE3600 Pro (SR7011) runs upstream's 256 MiB compact tier; KNet has not been tested in that tier. The console draws a chassis only for SR1010 and shows a generic picture for other models.

## Models registered by upstream ZTEPlus

The table comes from the compatibility document of ZTEPlus 2.3.7 (by MiohalationM, GPL-3.0) and the toolbox device profiles (`companion/core/ztecfg/profile.go`). **These are upstream's results. KNet has not been tested on these models, and they may not work.**

| Name | Admin model name | Toolbox minimum firmware | Upstream tier | Upstream status |
| --- | --- | --- | --- | --- |
| BE7200 Max (问天) | ZXSLC SR7420 | V1.0.0.2B4.8000 | Full | Partly tested: install on 2B4 and autostart after upgrading to 3B6. Uninstall and full restore pending |
| BE7200 Pro+ (问天) | ZXSLC SR7410 | V1.0.0.7B4.8000 | Full | Hardware tested (7B4, 8B4) |
| BE6800 Pro+ (问天) | ZXSLC SR7310 | V1.0.0.4B8.8000 | Full | Hardware tested |
| Nebula MAX (星云 MAX) | ZXSLC SR1010 | V1.0.0.2B7.8000 | Full | Hardware tested |
| Nebula MAX PoE | ZXSLC SR1010_P | V1.0.0.2B7.8000 | Full (SR1010 alias) | Community report: installs and runs. Full restore and cold boot pending |
| BE5100 Pro+ (巡天) | ZXSLC SR7110 | V1.0.0.4B8.8000 | Full | Hardware tested |
| BE5100 (巡天) | ZXSLC SR7100 | V1.0.0.4B8.8000 | Full | Hardware tested |
| BE3600 Pro (巡天) | ZXSLC SR7011 | V1.0.0.2B4.8000 | Full, compact tier (256 MiB) | Hardware tested |
| AX3000 Pro+ (巡天) | ZXSLC SR6110 | V1.0.0.5B7.8000 | Lite Beta | Hardware tested |
| AX5400 Pro+ | ZXSLC SR6211 | V1.0.0.7B6.8000 | Lite Beta | Hardware tested |
| AX3000 (巡天) | ZXHN E2631 | V1.0.0.7B6.8000 | Lite Beta | Hardware tested (7B6, 8B8) |
| AX1500 Youth (巡天青春版) | ZXSLC SR6001_T | V1.0.0.4B3.8000 | Basic toolbox only | Hardware tested (toolbox functions only) |
| AX3000T (巡天) | ZXHN E2631_T | V1.0.0.8B6.8000 | Basic toolbox only | Hardware tested (toolbox functions only) |

Upstream also lists BE5100 Pro+ (晴天, SR7115) as "inferred from the same platform, untested". The toolbox has no profile for it. Details per model are in upstream's `docs/COMPATIBILITY.md` and `docs/devices/` in the source.

## Finding your model and firmware

- Sign in to the stock admin page and look up the model and software version in the device information. Use the address of your own router. Menu names vary by firmware and were not checked for this page.
- After connecting, the toolbox reads the board type and firmware and shows the model it recognized. It checks again before installing and refuses when the firmware is older than that model's minimum.
- With KNet Console installed, see "面板设置 → 关于" (Panel settings → About).

## Features and hardware

KNet reports what each feature can do from what it actually detects (the capability API, see [Features](FEATURES.en.md)). The table follows the source. The SR1010 column describes that model's hardware and is not a test result.

| Feature | Needs | SR1010 |
| --- | --- | --- |
| Dual WAN | Stock firmware with dual WAN, turned on in the stock admin page. The base reads and writes it through the stock command interface | Firmware has dual WAN; turn it on in the stock admin page first |
| Local Wi-Fi | A built-in radio | None. Wired-only main router |
| Wireless client data | Comes from sub-routers. Topology needs stock Mesh; signal and band need the report script on the sub-router | Sub-routers only |
| Sub-routers (Mesh) | Stock firmware with Mesh, turned on in the stock admin page | Can act as Mesh main router |
| Device rate limits | The stock web rate-limit interface; enter the router admin password (stock management page) in KNet | Download limits verified; upload limits pending |
| Schedules, daily quotas | Done by the base | Schedules verified; daily quotas pending |
| Firewall, port forwarding | Stock command interface | Present |
| USB storage | A USB port and a drive bound in KNet | USB 3.0 |
| [Proxy plugin](https://github.com/kongjue/knet-proxy/blob/main/docs/FEATURES.en.md) | ARM64; the plugin takes over IPv4 TCP only | ARM64 |
| [Console](https://github.com/kongjue/knet-console/blob/main/docs/FEATURES.en.md) chassis picture | The console draws SR1010 only | Yes |

Sub-router signal and band: only the sub-router's own `iw` knows them. The base signs in to the sub-router over Telnet and starts a report script in its RAM. The script is gone after a power cut, and the base starts it again. This needs an `ap-login.json` with the sub-router login, placed by hand in the base's config directory. There is no UI for it, and it has not been tested on hardware.

## Known limits

- The proxy plugin takes over IPv4 TCP only. UDP and IPv6 bypass it.
- Upload limits, daily quotas and automatic WAN failover still need hardware tests.
- KNet 0.8.1 is still private and unreleased, with no public downloads. The next-version three-step toolbox wizard and recovery-page online console installer are verified offline locally and untested on hardware; online console install requires an existing public release, so manual upload is still needed and trial activation still requires authorization.
- KNet does not use upstream's online update source. KNet's own source is not live yet, and online install is off by default in the toolbox, so local packages or manual uploads are required.
- The toolbox verifies KNet signatures using `zteplus.xz` and `manifest.json` in the same folder; packages without a valid matching manifest are labelled as custom packages ("自制包") and require manual confirmation. If an official package shows up as a custom package, stop and verify.

## Reporting other models

Reports and adaptation work are welcome (see [AI adaptation guide](ADAPT-WITH-AI.en.md)). Back up first and accept that you may need to restore stock. Where to report will be decided once the repositories are public. Please include:

- model name, admin model name and firmware version;
- the model the toolbox recognized;
- whether the install worked, which step failed and the exact error;
- which pages work and which say unsupported;
- screenshots with demo data or redactions.

Do not post broadband accounts, passwords, MAC addresses, serial numbers, public IPs or raw config files.
