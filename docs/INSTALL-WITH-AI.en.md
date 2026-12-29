[简体中文](INSTALL-WITH-AI.md)

# Install with AI

> **KNet 0.8.1 is still a private, unreleased preview.** There is no public download and the source is not public yet. The new three-step toolbox wizard, `knet-tool assist`, and the standalone installer MCP (`knet-tool install-mcp`) described below are in development for the next version, verified offline locally and not yet tested on hardware.

This guide explains how an AI assistant can walk you through [Installation](INSTALL.en.md). The AI reads the docs, runs read-only checks, verifies files, opens the local installer window and reminds you of the next step. Entering passwords, verifying backups and confirming every write to the router are still clicked by you in the toolbox and the browser. To adapt another untested model with AI, see [AI adaptation guide](ADAPT-WITH-AI.en.md).

Installation does not flash firmware (stock system partitions stay intact), but it is not zero-modification: it installs on the extension partition, sets up key-based SSH, closes temporary Telnet and turns off stock silent-upgrade switches, all listed in the install plan for you to confirm.

## Who it is for, what you need

- A computer connected to the router by cable.
- An AI assistant that can read files and run local commands (or connect to a local stdio MCP server) on that computer.
- The KNet base package (`zteplus.xz` with same-directory `manifest.json`) and console package (proxy optional), and the toolbox `knet-tool` built from the `companion/` folder of the KNet repository (see [Installation step 2](INSTALL.en.md#2-open-access-and-back-up-with-the-toolbox)).

An AI assistant can open the local installer window in two ways:

- **Direct command**: `knet-tool assist` (takes no extra arguments; launches the guided local installer window).
- **Standalone stdio MCP**: configure the MCP command as `knet-tool install-mcp` (takes no extra arguments). It exposes a single tool, **`knet_open_installer`**, with **no parameters**. It only opens the local installer window—it accepts no password, target host or install flags, cannot confirm on your behalf, and opening the window does not mean installation succeeded.

In guided mode, the toolbox does not auto-connect with a saved password; you enter the stock router admin password locally. Automatic backup is enabled by default, and **only a clean fresh install with no warnings and a verified backup** goes straight to showing the install plan; otherwise the wizard stays on the Connect or Back up step for your review.

A web chat AI cannot see your computer. It can explain the steps but cannot carry them out.

## What the AI can do and what you click

From the toolbox source (`companion/cmd/zteplus-tool`):

| Step | Who | Notes |
| --- | --- | --- |
| Read the docs, check model and firmware requirements | AI | Reads this repository's `docs/` |
| Check the local packages | AI | Extension, same-directory `zteplus.xz` + `manifest.json`, SHA-256, XZ with CRC32 (for example `xz -lvv`) |
| List the models the toolbox knows | AI | `knet-tool --cli profiles`, offline |
| Read-only check | AI | `knet-tool --cli inspect --host <router address> --json`. Before SSH is set up it only sees ports; afterwards it also reads firmware, model, free `/Plugin` space and flash bad blocks |
| Open the local installer window | AI or you | AI may run `knet-tool assist`, or call parameterless `knet_open_installer` via `knet-tool install-mcp`. Opens the window only; no password/target accepted, cannot confirm |
| Enter the router admin password (stock management page), verify backup | You | Steps 1–2 in the local wizard. Auto-backup is on by default, and backup must pass verification before continuing. CLI backup/access require the password, so they are not given to the AI |
| Choose the local base package, check the signature, approve the install plan | You | Step 3 (Install KNet): defaults to local base install, and updates preserve existing config. Same-directory `zteplus.xz` + `manifest.json` verifies KNet's signature; stop and verify if an official package shows as "自制包" (custom package) |
| Set the KNet panel password (port 9099), upload the console, try it | You | Set the panel password yourself in the browser on port 9099. Online console install on the new recovery page requires a public release (manual upload is still needed for now), and trial activation still requires your authorization |
| Install the proxy plugin | You | In the console under "Panel settings → Updates" |
| Checks after install | AI and you | The AI can run `inspect` again, check plugins with `--cli plugins-status --host <router address>` and confirm that `http://<router address>:9099` answers; you look at the pages |
| Disable all plugins, uninstall, restore stock | You (recommended) | The toolbox has commands for these (`plugins-disable-all`, `restore`) and they change the router. Use the toolbox's "还原原厂" / Advanced screen; if the AI is to run them, you confirm first |

With `--cli`, commands that change the router require an explicit `--host`. That is the toolbox's own safeguard; leave it in place.

Commands assume the toolbox is on PATH. For a local file use `.\knet-tool.exe` in Windows PowerShell or `./knet-tool` on macOS and Linux.

## Install prompt

Copy the whole block to the AI. Replace `<router address>` first, and tell it where the packages are.

```text
Only work on my one router. Do not scan the network. Have me verify ZXSLC SR1010 and firmware V1.0.0.2B7.8000 on the stock page first. Stop on any mismatch or uncertainty. Only I enter passwords, the router admin password for the stock page and the panel password for KNet on port 9099. Never ask for or record them. Before any write, verify a backup, explain the impact and wait for my explicit confirmation. Stop if backup fails.

Please help me install KNet on my own router at <router address>. Work on this one router only. Do not scan the network or connect to any other device.

Follow these rules:
1. First read docs/INSTALL.en.md and docs/COMPATIBILITY.en.md in the knet repository in full, and follow their steps and order. If the docs and what you see do not match, stop and tell me.
2. Start with read-only checks only:
   - Run knet-tool --cli inspect --host <router address> --json and tell me the port states and whatever model, firmware, free /Plugin space and flash bad blocks it can read.
   - Check the KNet base package I give you: the extension is .xz, the XZ stream uses the CRC32 check, compute its SHA-256, and check whether a matching manifest.json is in the same folder.
   Stop and do not continue if the model is not the Nebula MAX (SR1010), the firmware differs from V1.0.0.2B7.8000, any inspect item fails, SSH is available but the bad-block count is missing or nonzero, or the package is not CRC32.
3. I type every password myself in the toolbox or the browser (port 9099). Do not ask me for passwords. Do not put passwords in commands, environment variables, scripts or files.
4. You may open the local installer with knet-tool assist or the parameterless knet_open_installer tool (if knet-tool install-mcp is configured), without passing passwords or targets, and never treat opening the window as completion. I click the steps for connecting, verifying the backup passed, choosing the local base package, checking the KNet signature (stop and verify if an official package shows as "自制包" / custom package), approving the install plan, setting the port 9099 panel password, and uploading/authorizing the console trial. Do not move on until the stock config backup shows it was verified.
5. Before you run any command that changes the router yourself, tell me the command, what it changes and what could happen, and wait for me to reply "confirm".
6. Do not skip, disable or loosen any check of the toolbox or KNet, and do not look for another way around a prompt.
7. After the install, go through the checklist in section 7 of INSTALL.en.md with me, item by item.
8. If something fails, stop at once, give me the exact error and the recovery steps from section 9 of INSTALL.en.md. Do not retry the same action again and again.
```

## Update prompt

```text
Only work on my one router. Do not scan the network. Have me verify ZXSLC SR1010 and firmware V1.0.0.2B7.8000 on the stock page first. Stop on any mismatch or uncertainty. Only I enter passwords, the router admin password for the stock page and the panel password for KNet on port 9099. Never ask for or record them. Before any write, verify a backup, explain the impact and wait for my explicit confirmation. Stop if backup fails.

Please help me update KNet on my router at <router address>, this router only. First read section 8 of docs/INSTALL.en.md in the knet repository. The order is base, interface, proxy plugin. Check the new packages first: the base package is .xz, uses CRC32 and is at most 5 MiB; interface and plugin packages are .kpkg or .rpkg; compute their SHA-256. I upload and confirm in the console under "Panel settings → Updates"; tell me what to click. If the automatic backup before an update fails, stop and ask me. Do not skip any check. If something fails, stop and give me the recovery steps from section 9.
```

## Troubleshooting prompt

```text
Only work on my one router. Do not scan the network. Have me verify ZXSLC SR1010 and firmware V1.0.0.2B7.8000 on the stock page first. Stop on any mismatch or uncertainty. Only I enter passwords, the router admin password for the stock page and the panel password for KNet on port 9099. Never ask for or record them. Before any write, verify a backup, explain the impact and wait for my explicit confirmation. Stop if backup fails.

KNet on my router at <router address> has a problem: <describe it>. First read section 9 of docs/INSTALL.en.md in the knet repository. Run read-only checks only: knet-tool --cli inspect --host <router address> --json and knet-tool --cli plugins-status --host <router address>, and check whether port 9099 answers. From the results, tell me which item to click on the recovery page (/ui/rescue) or in the toolbox. For anything that changes the router, explain first and wait for my confirmation. Do not ask for passwords. Do not retry again and again.
```

## Restore stock prompt

```text
Only work on my one router. Do not scan the network. Have me verify ZXSLC SR1010 and firmware V1.0.0.2B7.8000 on the stock page first. Stop on any mismatch or uncertainty. Only I enter passwords, the router admin password for the stock page and the panel password for KNet on port 9099. Never ask for or record them. Before any write, verify a backup, explain the impact and wait for my explicit confirmation. Stop if backup fails.

I want to take my router at <router address> from KNet back to stock, this router only. First read section 10 of docs/INSTALL.en.md in the knet repository and explain the difference between the standard uninstall and the full restore, and which to pick before a ZTE firmware upgrade. Check first that I have a stock config backup. I click the steps in the toolbox under "还原原厂" (or "高级功能 → 高级工具 → 卸载与恢复原厂" / Advanced → Advanced tools → Uninstall and restore stock); tell me what each step will do. Do not ask for passwords. If something fails, stop and give me the exact error.
```

## What to watch yourself

- The AI can misread the docs, mix up buttons or misjudge a result. What the toolbox and the pages show is what counts.
- Look yourself at the model, the firmware, whether the backup was verified, and the version, SHA-256 and signature state in the install plan; if an official package shows as a custom package ("自制包"), stop and verify before continuing.
- Having the AI run `knet-tool assist` or call `knet_open_installer` only opens the window; it does not install anything or confirm any write for you.
- The router reboots while access is opened, so the AI may lose contact for a while. That is expected; do not let it retry in a loop.
- Do not let the AI store your passwords, work on other devices in bulk or turn off any check.
- If the AI wants to do something that differs from this guide, stop first.
