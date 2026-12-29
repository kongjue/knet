[简体中文](ADAPT-WITH-AI.md)

# Help bring KNet to your router with AI

**Have a router we haven’t tested?** Start with the model, firmware version and a sketch of the ports. You can contribute without installing anything. Developers can turn those details into simulated tests for device detection and the dashboard.

We’re starting with ZTE routers. So far we’ve tested the **Nebula MAX (ZXSLC SR1010) running V1.0.0.2B7.8000**. Check [compatibility](COMPATIBILITY.en.md) first. Some models are untested, while others lack the hardware required by the current build. For a tested device, see [Install with AI](INSTALL-WITH-AI.en.md).

KNet keeps the original firmware. Work offline with redacted samples. Leave the router unchanged, respect device access controls and keep credentials and raw backups out of AI chats. The source and public downloads are pending. The test commands below apply once the source is available.

## Copy-paste prompts for AI

### For device owners: collect redacted adaptation info

```text
Please help me prepare a redacted adaptation report for a new router for KNet developers to review. Do not connect to or change the router.

Follow these rules:
1. First read docs/COMPATIBILITY.en.md, docs/ADAPT-WITH-AI.en.md and CONTRIBUTING.md in the knet repository.
2. Record only read-only details I observe myself on the router's stock admin page. Do not scan the network, do not try to log in to the router, and do not suggest ways to bypass protections, unlock hidden access or force an install.
3. Remind me to strip all private data: never ask for passwords, broadband accounts, keys, MAC addresses, serial numbers, public IPs or raw config files.
4. Walk me through the "Minimal redacted info template" in docs/ADAPT-WITH-AI.en.md item by item. Mark anything unconfirmed as "Unknown" instead of guessing.
5. Output a ready-to-share redacted summary at the end and check it line by line for leftover personal data.
```

### For developers: offline model adaptation

```text
Please help me adapt KNet for a new router model: <model name and admin model>. Keep all work local and offline; do not connect to any router.

Follow these rules:
1. First read docs/COMPATIBILITY.en.md, docs/FEATURES.en.md, docs/ADAPT-WITH-AI.en.md and CONTRIBUTING.md in the knet repository.
2. Only the ZTE Nebula MAX (ZXSLC SR1010, firmware V1.0.0.2B7.8000) has KNet hardware records. Use the compatibility table to distinguish untested and unsupported devices. Never infer capabilities solely from a model name.
3. Keep all changes within KNet's no-reflash, stock-firmware scope: do not write code or instructions that bypass protections, escalate privileges or gain unauthorized device access, and do not scan networks or install unprompted.
4. On the base side, report capabilities from actual probe results. When something is unread or fails to probe, report disabled (such as not_checked or error) with a reason — never report unsupported and never fake available.
5. If contract fields or capabilities change, update the contract spec and examples under docs/console-contract/ together.
6. Run local offline tests only (both base and console). In your summary, clearly separate offline/simulated tests from hardware verification, and mark anything not run on hardware as pending hardware tests.
```

## Minimal redacted info template

Copy and fill in this minimal checklist when submitting a model request or recording research notes. Write `Unknown` for anything you cannot confirm:

```markdown
- Brand and model name: e.g. ZTE XXX
- Admin model name shown on stock page: e.g. ZXSLC XXXX
- Stock firmware version: e.g. V1.0.0.xBx.xxxx
- Known hardware specs (from datasheet or stock admin page):
  - Ports and link speeds: Unknown / e.g. 4x 2.5G
  - Built-in Wi-Fi radio: Unknown / Yes / No
  - USB port: Unknown / Yes / No
- Features confirmed in the stock admin page (leave Unknown if unsure):
  - Dual WAN: Unknown / Yes / No
  - Mesh networking: Unknown / Yes / No
  - Device rate limits / port forwarding: Unknown / Yes / No
- Local read-only check output available (e.g. redacted toolbox `inspect` output once released): None / attach redacted excerpt
- Features you care most about in the console: e.g. dual WAN status, device control
- Notes and exact errors (redacted): None
```

**Remove before sharing:** broadband accounts and passwords, router admin passwords, KNet panel passwords, keys and subscription URLs, MAC addresses, serial numbers, public IPs, raw config files, personal device labels and visited-domain logs. Use demo data or full redaction in screenshots.

## Offline tests (base and console)

Before hardware is available or safely verified, validate every adaptation with offline tests and keep offline results separate from hardware tests. Run these commands once the source is uploaded:

### Device side (KNet base)

- On Linux, run the Go unit tests in the base module directory (see [CONTRIBUTING.md](../CONTRIBUTING.md) for the exact path):
  ```sh
  go test ./...
  ```
- Add redacted probe fixtures covering model detection, output parsing, capability reporting, missing fields and read-failure fallbacks.
- When adding or changing capability fields, update the contract docs and example JSON in `docs/console-contract/` in the same change.

### Panel side (KNet Console)

- Run tests, typecheck/build and the privacy scan in the KNet Console repository:
  ```sh
  pnpm test
  pnpm run build
  pnpm run check:privacy
  ```
- Verify with demo/mock data (for example `pnpm run demo` or local mocks):
  - how entries render across `available`, `disabled` and `unsupported`;
  - fallback behavior for missing capability keys, unknown `reason` values, 5xx errors and disconnects;
  - automatic fallback to the generic chassis view when no model-specific chassis ID is provided (never reusing the SR1010 diagram).
- Include redacted demo screenshots for UI changes.

## How unknown capabilities should display

KNet does not guess features from model names. The console renders directly from the base's probed capability response (`GET /api/v1/capabilities`):

| Situation | Base response | Console display rule |
| --- | --- | --- |
| Probed and working | `state: "available"` | Show the feature and controls normally |
| Supported, but off, missing or unconfigured | `state: "disabled"` with `reason` such as `not_enabled`, `not_installed`, `stopped`, `needs_password` | Keep the entry visible and show the `message` with a setup or enable action |
| Not probed yet, starting up or read failed | `state: "disabled"` with `reason` such as `not_checked`, `starting`, `error` | Show "preparing" or the reason with retry — **never show "unsupported"** |
| Confirmed unsupported by hardware, firmware or base | `state: "unsupported"` with `reason`: `hardware`, `firmware` or `host` | Hide the feature entry |
| Missing capability key or unknown new field | Omitted or newer contract minor version | Treat a missing key as hidden; ignore unknown fields and capability keys; handle an unknown `reason` by its `state` and show `message` |
| Runtime state (such as broadband) cannot be read | Unknown state | Show "unknown" and make clear it does not mean disconnected |
| Capability endpoint returns 5xx or network fails | Request error | Show an error with retry — **do not treat as "unsupported"** |
| No chassis artwork for this model | Omit `device.chassis` | Fall back to the generic chassis view instead of the SR1010 layout |

## How to report and contribute

Reporting channels and pull-request venues will be finalized once the repositories are public. When ready, you can contribute in two ways:

- **Share model details or test reports**: use the minimal redacted template above and the checklist in [Compatibility](COMPATIBILITY.en.md#reporting-other-models). Always back up first and accept the risk before running any test on your own hardware.
- **Submit code adaptations**: follow [CONTRIBUTING.md](../CONTRIBUTING.md) (in Chinese), include offline test results, redacted fixtures and any matching contract updates.
- **Separate simulated and hardware results**: state clearly what was verified only with offline/mock tests versus real hardware. Hardware reports must name the model, admin model name and firmware version, and update the status in [Features](FEATURES.en.md).
