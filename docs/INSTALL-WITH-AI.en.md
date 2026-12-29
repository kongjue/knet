[简体中文](INSTALL-WITH-AI.md)

# Install with AI

> **There is no public release yet.** There is no download and the source has not been uploaded, so this guide can only be followed after a release. There is no one-click install either.

This guide explains how an AI assistant can walk you through [Installation](INSTALL.en.md). The AI reads the docs, runs read-only checks, verifies files and reminds you of the next step. Every key action that changes the router is still clicked by you in the toolbox and the browser.

## Who it is for, what you need

- A computer connected to the router by cable.
- An AI assistant that can read files and run commands on that computer (the kind that runs in a terminal or editor and can call local commands).
- The KNet base and console packages (proxy optional) and the toolbox `knet-tool` built from the `companion/` folder of the KNet repository (see [Installation step 2](INSTALL.en.md#2-open-access-and-back-up-with-the-toolbox)).

A web chat AI cannot see your computer. It can explain the steps but cannot carry them out.

## What the AI can do and what you click

From the toolbox source (`companion/cmd/zteplus-tool`):

| Step | Who | Notes |
| --- | --- | --- |
| Read the docs, check model and firmware requirements | AI | Reads this repository's `docs/` |
| Check the local packages | AI | Extension, SHA-256, XZ with CRC32 (for example `xz -lvv`) |
| List the models the toolbox knows | AI | `knet-tool --cli profiles`, offline |
| Read-only check | AI | `knet-tool --cli inspect --host <router address> --json`. Before SSH is set up it only sees ports; afterwards it also reads firmware, model, free `/Plugin` space and flash bad blocks |
| Enter the router admin password (stock management page), back up the stock config | You | In the toolbox window. The command-line backup and access steps need the password, so they are not given to the AI |
| Choose the local base package, check the signature prompt, install | You | In the toolbox window. Check the file and SHA-256 in the confirmation dialog |
| Set the KNet panel password (port 9099), upload the console, try it | You | In the browser |
| Install the proxy plugin | You | In the console under "Panel settings → Updates" |
| Checks after install | AI and you | The AI can run `inspect` again, check plugins with `--cli plugins-status --host <router address>` and confirm that `http://<router address>:9099` answers; you look at the pages |
| Disable all plugins, uninstall, restore stock | You (recommended) | The toolbox has commands for these (`plugins-disable-all`, `restore`) and they change the router. Use the toolbox window; if the AI is to run them, you confirm first |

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
   - Check the KNet base package I give you: the extension is .xz, the XZ stream uses the CRC32 check, and compute its SHA-256.
   Stop and do not continue if the model is not the Nebula MAX (SR1010), the firmware differs from V1.0.0.2B7.8000, any inspect item fails, SSH is available but the bad-block count is missing or nonzero, or the package is not CRC32.
3. I type every password myself in the toolbox or the browser. Do not ask me for passwords. Do not put passwords in commands, environment variables, scripts or files.
4. I click the steps for opening access, backing up the stock config, choosing the local package, checking the signature prompt and installing the base in the toolbox window. Tell me where to click and what each step changes, then wait for me to report the result. Do not move on until the stock config backup shows it was verified.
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

I want to take my router at <router address> from KNet back to stock, this router only. First read section 10 of docs/INSTALL.en.md in the knet repository and explain the difference between the standard uninstall and the full restore, and which to pick before a ZTE firmware upgrade. Check first that I have a stock config backup. I click the steps in the toolbox under "高级工具 → 卸载与恢复原厂" (Advanced tools → Uninstall and restore stock); tell me what each step will do. Do not ask for passwords. If something fails, stop and give me the exact error.
```

## What to watch yourself

- The AI can misread the docs, mix up buttons or misjudge a result. What the toolbox and the pages show is what counts.
- Look yourself at the model, the firmware, whether the backup was verified, and the file name and size in the confirmation dialog.
- The router reboots while access is opened, so the AI may lose contact for a while. That is expected; do not let it retry in a loop.
- Do not let the AI store your passwords, work on other devices in bulk or turn off any check.
- If the AI wants to do something that differs from this guide, stop first.
