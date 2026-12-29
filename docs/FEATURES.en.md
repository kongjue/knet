[简体中文](FEATURES.md)

# Features

This page covers the KNet base, the service that runs on the router. Day-to-day use is in [KNet Console](https://github.com/kongjue/knet-console/blob/main/docs/FEATURES.en.md), the proxy in [KNet Proxy](https://github.com/kongjue/knet-proxy/blob/main/docs/FEATURES.en.md).

## Status labels

| Status | Meaning |
| --- | --- |
| SR1010 hardware tested | A document or commit shows it was tested on SR1010 |
| Local tests | Unit tests or demo data in the source; hardware pending |
| Planned | Not implemented yet |
| Upstream | From ZTEPlus, kept by KNet |

On 2026-12-29 the maintainer tested the following on one SR1010: installing the base and console, automatic confirmation after the trial, updating to 0.8.1 by upload in the web page, two broadband lines online with IPv4 and IPv6 status, a download limit for one device and its removal, and a scheduled cut-off with recovery on time. DNS filtering and the proxy plugin were running. Upload limits, daily quotas, automatic WAN failover and trial timeout rollback still need hardware tests.

KNet 0.8.1 is still a private, unreleased preview. The next-version three-step toolbox wizard (`knet-tool assist` / `install-mcp`) and the recovery-page online console installer are in development, verified offline locally and not yet tested on hardware.

## Change the interface without locking yourself out

**Interface separate from the base** · Installation and automatic confirmation verified on one SR1010. Timeout rollback untested
Upstream ZTEPlus compiles its web panel into the program, so a new panel means a new program. The KNet base embeds only a recovery page. The everyday interface is a separate package (a `kind:"page"` plugin) that you install, update and roll back without touching the base. The interface and the base talk through a written contract and check its version.

**Try a new interface first** · Installation and automatic confirmation verified on one SR1010. Timeout rollback untested
After "Try and activate" on the recovery page, the new interface applies to this browser only. It confirms itself once it has loaded. If it is not confirmed within 120 seconds the router returns to the previous interface or the recovery page and records why. The first activation, a change of publisher or an unverified source asks for the KNet panel password (port 9099).

**Built-in recovery page** · Local tests
The recovery page is compiled into the base and appears when the interface package is broken, disabled or incompatible. `/ui/rescue` sends only this browser to it and `/ui/default` leaves it. On first visit to port 9099, the user sets the panel password. From the recovery page you can upload an interface, restore an older interface, restore a settings snapshot, disable or re-enable all plugins, roll back the base and leave safe mode; the next-version recovery page also adds an online KNet Console install button from `kongjue/knet-console` (requires an existing public release, so manual upload is still required for now, and trial activation still requires authorization).

**Snapshot before risky changes** · Local tests
Before a base update, a plugin install or upgrade, or a change of default interface, the base takes a settings snapshot. Each of the three kinds has its own quota. If the snapshot fails the change does not just go ahead; you are asked whether to skip the backup.

**Preflight before install** · Local tests
Before installing a plugin or interface package the base reports how the install would go (integrity, signature, architecture, space) without changing anything. The real install repeats every check.

## Dual WAN

**Built-in dual WAN engine** · Local tests
Two broadband lines can be split per device or per port, or weighted. IPv4 and IPv6 exits can be set separately, and traffic can fail over when the main line is down. The engine comes from the same author's standalone [dual WAN plugin](https://github.com/kongjue/zteplus-plugin-dualwan-ipv6) and is now part of the base. If the standalone plugin is installed it is not started, so the two never edit the same firewall rules.

Limits: the stock firmware needs dual WAN, turned on in the stock admin page. WAN2's physical switch and port are still set in the stock page. The standalone plugin v3.0.2 had a read-only rule check on SR1010 (see its repository); automatic failover in the built-in engine remains untested.

**Three line states, lines matched by what they are** · Display verified on one SR1010
The overview and Internet settings show "已连接" (connected), "未连接" (not connected) or "状态未知" (unknown). A line that cannot be read shows unknown, not down. Lines are matched to kernel interfaces using the stock dual WAN manager, PPPoE sessions and addresses rather than interface numbers. A source comment notes that interface numbers swapped after an SR1010 reboot.

## Device control

**Rate limits, schedules, daily quotas** · Download limits and schedules verified on one SR1010; upload limits and daily quotas pending
Set online hours and a daily data quota per device. Rate limits go through the stock web rate-limit interface and need the router admin password (stock management page) entered in KNet. Sub-routers cannot be restricted, since that would affect the whole house. Usage is estimated from 10-second rates and can be off.

**Turn off ad filtering for one device** · Local tests
If a device is blocked by mistake, turn filtering off for it for an hour or for good. The resolver decides, so the proxy and encrypted DNS keep working.

## History and troubleshooting

**Home network history and alerts** · Local tests
The base compares readings the interface samples anyway and keeps what changed: devices coming and going, line state and what you did in the interface. The history is written to flash and survives a reboot. Readings live in memory, come back from the RAM disk after a panel restart (such as an update), and line health and temperature go to flash once an hour. Alerts need a notification channel.

**Network diagnosis** · Local tests
Checks broadband, DNS and the proxy in one go and gives a verdict. It connects only to validated fixed addresses, does not follow redirects and does not re-resolve names.

**Speed test per line** · Local tests
Tests one broadband line from the router itself, with every connection bound to that line's interface. The servers are on Apple's delivery network, which has nodes with all three Chinese carriers. Downloads use plain HTTP so the router's processor does not limit the result.

**Per-device site history** · Local tests
Counts which sites each device asked for over a week, by time slice, in memory only. Nothing is written to flash.

**Address ledger** · Local tests
Shows the addresses the stock DHCP server handed out and the reservations. Reservations are written by the stock engine, which takes a change back unless it is confirmed.

**Wireless data from sub-routers** · Local tests
The main router only knows which cable a device hangs on; signal and band are known only to the sub-router. The base signs in to the sub-router over Telnet and starts a report script in its RAM, starts it again after a power cut, and waits longer after each failure.

Limits: needs an `ap-login.json` with the sub-router login, placed by hand in the base's config directory. There is no UI for it. The sub-router needs the `iw` command.

## Plugins and updates

**`.kpkg` packages** · Local tests
KNet interface and plugin packages end in `.kpkg`. The format is the same as upstream's `.rpkg`, and both are accepted. Uploading the wrong kind (an interface package as a base package, for example) is caught with a hint.

**Our plugins cannot be replaced by same-named packages** · Local tests
The plugin market matches packages by ID only. KNet's proxy plugin and console accept updates only from their own repository and publisher, so somebody else's package with the same ID cannot replace them from the market. Uploading by hand is still possible.

**Online updates signed with our own key** · Planned (mechanism written, source not live)
KNet builds carry KNet's release public key. Online updates accept only KNet's own update source and signature. An upstream source is refused, and a downloaded upstream package stops the install. KNet's update source is not live yet, so packages are uploaded by hand.

**Product version separate from compatibility version** · Local tests
KNet's own version starts at 0.8.0. A separate compatibility version (upstream's 2.3.7) is what plugins' minimum host version refers to. Each build gets a UTC build number.

**Installer** · Local tests (next version in development; new wizard untested on hardware)
KNet Tool (`knet-tool`) provides a three-step local wizard (Connect, Back up, Install KNet): no firmware flashing (stock system partitions stay intact while the base installs on the extension partition), though it is not zero-modification because it enables key-based SSH and turns off temporary Telnet and stock silent-upgrade switches. Auto-backup is on by default and a verified backup is required to proceed; local base install is the default and updates preserve existing configuration. Putting `zteplus.xz` and `manifest.json` in the same folder verifies KNet's signature, otherwise it is flagged as a custom package ("自制包"; stop and verify if an official package shows as custom). Supports local `knet-tool assist` or standalone stdio MCP `knet-tool install-mcp` (sole parameterless tool `knet_open_installer`), which only opens the installer window without accepting passwords or targets and cannot confirm for the user; only a clean fresh install with no warnings and a verified backup shows the install plan directly. An offline preflight tool (`knet-preflight`) also remains available.

## Upstream ZTEPlus features kept by KNet

These come from ZTEPlus 2.3.7 (by MiohalationM, GPL-3.0) and are not KNet's work. Upstream's test results are not KNet's test results.

- Flash-free install (on the extension partition; changes stock settings such as SSH and silent-upgrade switches, so not zero-modification), key-based SSH, silent-upgrade lock, standard uninstall and full restore (toolbox).
- Whole-home encrypted DNS (DoT/DoH) and domain filtering.
- Plugin platform (`.rpkg`), plugin market and safe mode.
- Config snapshots, portable backup, single-file self-update and the trial run after an update.
- Stock hardware tuning, AI MCP, USB storage, WOL, IPv6, SideStore, Home Assistant and other tools.
- Device profiles and hardware detection.

## What KNet added or changed compared with upstream

Basis: the commits and file changes of the local KNet branch against upstream ZTEPlus 2.3.7, plus next-version work in progress (the new wizard and online console install entry are verified offline locally and not yet hardware-tested).

| Change | What |
| --- | --- |
| Removed upstream's built-in web panel | The base embeds only the recovery page; the interface is packaged separately |
| Added | Interface trial and fallback, recovery page (including in-development online console install), capability API, snapshot before changes, install preflight |
| Added | Built-in dual WAN engine (from the dual WAN plugin) |
| Added | Device rate limits, schedules, daily quotas; per-device filter bypass |
| Added | Network history, alerts, diagnosis, per-line speed test, site history, address ledger, sub-router wireless data |
| Changed | Online updates only from KNet's source and key; `.kpkg` extension; our plugins protected from replacement; separate version numbers |
| Changed | KNet Tool three-step wizard (same-directory `zteplus.xz` + `manifest.json` signature check, local install default, config preserved on update), `knet-tool assist` and standalone installer MCP `knet-tool install-mcp` (offline verified) |
| Added | Build and development scripts (`build-sr1010.ps1`, `companion/build-knet-tool.ps1`, `hot/`) |
