[简体中文](FEATURES.md)

# Features

This page covers KNet Console, the web interface. Base features on the router are in [knet's features](https://github.com/kongjue/knet/blob/main/docs/FEATURES.en.md), the proxy in [knet-proxy's features](https://github.com/kongjue/knet-proxy/blob/main/docs/FEATURES.en.md).

Status labels match knet:

| Status | Meaning |
| --- | --- |
| SR1010 hardware tested | A document or commit shows it was tested on SR1010 |
| Local tests | Tried with demo data or unit tests; hardware pending |
| Planned | Not implemented yet |
| Upstream | From HomeLab OS, kept by KNet |

On 2026-12-29 the maintainer tested the following on one SR1010: installing the base and console, automatic confirmation after the trial, updating to 0.8.1 by upload in the web page, two broadband lines online with IPv4 and IPv6 status, a download limit for one device and its removal, and a scheduled cut-off with recovery on time. DNS filtering and the proxy plugin were running. Upload limits, daily quotas, automatic WAN failover and trial timeout rollback still need hardware tests.

## See your home network

**SR1010 chassis view and port state** · Local tests
"Ports & hardware" draws the Nebula MAX and marks which port is the broadband line, which is the second line, which are LAN, and whether a cable is plugged in. Other models get a generic chassis.

**Overview** · Local tests
The home page shows broadband state, live throughput and alerts. The live charts come from HomeLab OS; the data now comes from the KNet base.

**Home page lists only open problems** · Display verified on one SR1010
The alert area lists only problems that have not recovered, and shows a single line when all is well. Recoveries are written to the time machine.

**Three broadband states** · Display verified on one SR1010
Broadband shows "已连接" (connected), "未连接" (not connected) or "状态未知" (unknown). When the base cannot read a line it shows unknown and says this does not mean the line is down.

**Topology and sub-routers** · Local tests
The topology shows the main router, sub-routers and clients. Sub-routers are recognized from the stock Mesh information and drawn with ZTE sub-router pictures. The topology view comes from HomeLab OS.

**Floor plan and Wi-Fi signal** · Local tests
The floor plan view comes from HomeLab OS. KNet saves the floor plan on the base, and wireless signal and band come from sub-router reports. Those reports need manual setup on the base, see [knet compatibility](https://github.com/kongjue/knet/blob/main/docs/COMPATIBILITY.en.md#features-and-hardware).

**Time machine** · Local tests
Look back at what happened at home: devices coming and going, line changes, what you did. The view comes from HomeLab OS; the KNet base keeps the records.

## Manage devices

**Device names and notes** · Local tests
Rename devices and add notes. The console finds devices without a name and suggests one.

**Device details** · Local tests
Each device shows live rates, sites it visited, its online history, and whether it is wired or behind a sub-router.

**Rate limits, schedules, daily quotas** · Download limits and schedules verified on one SR1010; upload limits and daily quotas pending
Under "Protection", set a rate limit, online hours and a daily data quota per device. Rate limits need the router admin password (stock management page). Sub-routers cannot be restricted.

**Filter bypass for one device** · Local tests
In device details, turn ad filtering off for one device for an hour or for good. Other devices are not affected.

## Broadband and network settings

**Dual WAN** · Local tests
See both lines under "Panel settings → Internet" and pick a device's line in its details. The base's dual WAN engine applies the rules. Dual WAN must be on in the stock admin page.

**Network diagnosis** · Local tests
"Network diagnostics" checks broadband, DNS and the proxy in one go and lists each result with a verdict. HomeLab OS has a connectivity check component; KNet's diagnosis page and checks are new.

**Speed test** · Local tests
The speed test view comes from HomeLab OS. KNet calls the base instead, which tests each broadband line from the router itself.

**DNS & filtering** · Local tests
Manage ad lists, online rule sets, upstream DNS and custom hosts, and see recent lookups. Filtering and encrypted DNS come from the ZTEPlus base; these pages are new in KNet.

**Firewall and port forwarding** · Local tests
Set port forwards under "Firewall". Rules go through the stock interface.

**Address assignment** · Local tests
See DHCP leases and reservations under "Panel settings → LAN".

## Plugins, proxy and updates

**Plugins** · Local tests
Search the plugin market, install, start or stop plugins and read their logs. The built-in tools (WOL, IPv6, SideStore, Home Assistant, AI) are here too; the tools themselves come from ZTEPlus.

**Proxy panel** · Local tests
With KNet Proxy installed, "Proxy" shows the current exit, policy groups, node latency, per-device routing, traffic and exit regions. HomeLab OS talked to Mihomo; KNet talks to ZTEClash.

**Software updates** · Local tests
Under "Panel settings → Updates", update the base, the interface and the proxy plugin separately, with a hint to update the base first. Settings are backed up before each update, and you are asked if the backup fails. A new interface must be tried and confirmed, and all three can roll back. The recovery page can be opened from here.

**Interface package and trial** · Installation and automatic confirmation verified on one SR1010. Timeout rollback untested
The console is packed as a `.kpkg` interface package that the base installs on its own. During a trial from the recovery page, the console confirms itself to the base once it has loaded, and the router falls back if 120 seconds pass without confirmation.

**Show what the router can do** · Local tests
The console follows the base's capability API. Features the hardware or firmware cannot do are hidden. Features that are off, unconfigured or not read yet show the reason and a way to turn them on, rather than "unsupported".

**Notifications** · Local tests
Set up alert channels under "Panel settings → Notifications".

## From HomeLab OS, kept by KNet

These belong to [HomeLab OS](https://github.com/imetn/homelab-os) and are not KNet's work:

- Chinese and English, light and dark themes, phone layout.
- The frameworks for live charts, topology, floor plan, time machine, speed test and device details.
- The Liquid Glass effect component.

## What KNet added or changed compared with upstream

Basis: the file differences of `src/console` in the local KNet branch against HomeLab OS commit `a8f4757`, and section 2 of [NOTICE.md](../NOTICE.md).

| Change | What |
| --- | --- |
| Backend | Talks to the KNet base instead of HomeLab OS's Go backend (sign-in, CSRF, capability API) |
| New pages | DNS & filtering, network diagnosis, firewall and port forwarding, plugins, software updates, notifications |
| Rewritten | Proxy panel (for ZTEClash), device control, device details, dual WAN |
| Added | SR1010 chassis view, generic chassis, sub-router pictures, carrier logos |
| Added | `.kpkg` packaging and trial confirmation |
| Removed | HomeLab OS's storage, Docker and host service pages, and the N150 chassis |
| Changed | Examples and demo data scrubbed of personal data |
