import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { handleUpdateMock, applyUpdateRpkgOverlay } from "../mock/update.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

async function callMock(method, apiPath, body) {
  let statusCode = 0;
  let payload = null;
  const headers = {};
  const req = {
    method,
    url: `/api/v1/${apiPath}`,
    headers: { "content-type": "application/json" },
  };
  const res = {
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    end() {},
  };
  const handled = await handleUpdateMock(
    apiPath.split("?")[0],
    req,
    res,
    async () => body ?? {},
    (code, data) => {
      statusCode = code;
      payload = data;
    },
  );
  assert.equal(handled, true, `expected mock to handle ${method} ${apiPath}`);
  return { statusCode, payload, headers };
}

test("semantic plugin filter hides knet-console and legacy system UI, keeps proxy and third-party page plugins", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/features/plugins/pluginFilter.ts"), "utf8");
  assert.match(src, /KNOWN_SYSTEM_CONSOLE_IDS\s*=\s*new Set\(\["knet-console", "homelab-ui"\]\)/);
  assert.match(src, /KNOWN_SYSTEM_CONSOLE_REPOS\s*=\s*new Set\(\["kongjue\/knet", "kongjue\/knet-console"\]\)/);
  // Ensure PROXY_PLUGIN_ID is NOT filtered out of installed plugins
  assert.doesNotMatch(src, /if \(p\.id === PROXY_PLUGIN_ID\) return false/);

  // Verify mock rpkg overlay keeps both knet-console and zteclash so UI filtering does the semantic separation
  const inv = applyUpdateRpkgOverlay({
    available: true,
    items: [
      { id: "ddns", manifest: { id: "ddns", name: "DDNS", version: "1.0.0", kind: "service" }, state: "running", running: true },
      { id: "lan-board", manifest: { id: "lan-board", name: "LAN Board", version: "1.0.0", kind: "page" }, state: "stopped", running: false },
      { id: "homelab-ui", manifest: { id: "homelab-ui", name: "Legacy UI", version: "0.7.0", kind: "page", console: { contract_major: 1, min_minor: 0 } }, state: "stopped", running: false },
    ],
  });
  const ids = inv.items.map((x) => x.id);
  assert.ok(ids.includes("knet-console"));
  assert.ok(ids.includes("zteclash"));
  assert.ok(ids.includes("lan-board"));
});

test("UpdatePanel uses unified System Update controls with channel switcher and excludes proxy management", () => {
  const panel = fs.readFileSync(path.join(ROOT, "src/features/settings/update/UpdatePanel.tsx"), "utf8");
  const api = fs.readFileSync(path.join(ROOT, "src/features/settings/update/api.ts"), "utf8");

  // Unified entry + channel selector present
  assert.match(panel, /data-update-target="system"/);
  assert.match(panel, /handleChannelChange/);
  assert.match(panel, /inspectUploadedPackage\(file, "system"\)/);
  assert.match(panel, /SystemRollbackDialog/);
  assert.match(panel, /tr\("恢复上一版"\)/);

  // Proxy update row, upload input, and rollback are completely removed from UpdatePanel
  assert.doesNotMatch(panel, /findProxyPlugin/);
  assert.doesNotMatch(panel, /proxyInputRef/);
  assert.doesNotMatch(panel, /proxyRollbackConfirm/);
  assert.doesNotMatch(panel, /data-update-target="proxy"/);

  // previewCoreFetch must not pass bare package url so own-build signed manifest check runs
  const fetchIdx = api.indexOf("export async function previewCoreFetch");
  const fetchBlock = api.slice(fetchIdx, api.indexOf("export function getCoreUpdateProgress", fetchIdx));
  assert.doesNotMatch(fetchBlock, /\burl:\s*check\.url/);
  assert.match(fetchBlock, /manifest_url:\s*check\.manifest_url/);
});

test("PluginsView exposes proxy plugin, official/default icons, local upload, update/rollback, and confirmed uninstall", () => {
  const view = fs.readFileSync(path.join(ROOT, "src/features/plugins/PluginsView.tsx"), "utf8");
  const iconMod = fs.readFileSync(path.join(ROOT, "src/features/plugins/PluginIcon.tsx"), "utf8");
  const marketTab = fs.readFileSync(path.join(ROOT, "src/features/plugins/PluginMarketTab.tsx"), "utf8");
  assert.match(view, /filterInstalledPlugins\(all, activeConsoleIds\)/);
  assert.match(view, /data-plugin-upload="local"/);
  assert.match(view, /inspectUploadedPackage\(file, "plugin"/);
  assert.match(view, /PluginPackagePreviewModal/);
  assert.match(view, /isProxyPluginItem/);
  assert.match(view, /代理插件独立管理与更新，默认跟踪稳定版/);
  assert.match(view, /rollbackRpkg\(p\.id\)/);
  // Confirmed safe uninstall via POST /api/v1/rpkg/{id}/remove with ConfirmDialog
  assert.match(view, /removeRpkg\(p\.id\)/);
  assert.match(view, /open=\{removeConfirm\}/);
  assert.match(view, /确认卸载/);
  // Reserved official KNet Proxy icon + default fallback icon for iconless plugins
  assert.match(iconMod, /data-plugin-icon="knet-proxy-official"/);
  assert.match(iconMod, /data-plugin-icon="default"/);
  assert.match(marketTab, /MarketPluginIcon/);
  // Must NOT re-introduce hiding proxy plugin
  assert.doesNotMatch(view, /HIDDEN_PLUGINS\s*=\s*new Set\(\[BUILTIN,\s*PROXY_PLUGIN_ID/);
});

test("mock update channel switching: stable default -> beta shows beta -> back to stable never downgrades", async () => {
  // 1. Default stable channel
  await callMock("POST", "update/mock-scene", { scene: "channel_demo" });
  let plan = await callMock("GET", "system/update/plan");
  assert.equal(plan.statusCode, 200);
  assert.equal(plan.payload.channel, "stable");
  assert.equal(plan.payload.update_plan.has_update, false);

  // 2. Invalid channel rejected
  const bad = await callMock("PATCH", "system/update", { channel: "canary" });
  assert.equal(bad.statusCode, 400);

  // 3. Switch to beta -> discovers both updates, offers only base without restarting/installing
  const swBeta = await callMock("PATCH", "system/update", { channel: "beta" });
  assert.equal(swBeta.statusCode, 200);
  assert.equal(swBeta.payload.channel, "beta");
  assert.equal(swBeta.payload.pending, false);

  plan = await callMock("GET", "system/update/plan");
  assert.equal(plan.payload.channel, "beta");
  assert.equal(plan.payload.update_plan.has_update, true);
  assert.deepEqual(plan.payload.update_plan.components, ["base"]);
  assert.equal(plan.payload.update_plan.staged, false);
  assert.equal(plan.payload.update_plan.requires_restart, true);

  // 4. Ahead-of-stable: running beta on stable channel does not auto-downgrade and shows honest notice
  await callMock("POST", "update/mock-scene", { scene: "ahead_of_stable" });
  plan = await callMock("GET", "system/update/plan");
  assert.equal(plan.payload.channel, "stable");
  assert.equal(plan.payload.update_plan.has_update, false);
  assert.match(plan.payload.channel_message, /不会自动降级/);

  // 5. Beta channel unavailable fallback shows warning banner
  await callMock("POST", "update/mock-scene", { scene: "beta_fallback" });
  plan = await callMock("GET", "system/update/plan");
  assert.equal(plan.payload.channel, "beta");
  assert.equal(plan.payload.channel_fallback, true);
  assert.match(plan.payload.channel_message, /测试渠道暂时不可用/);

  // Reset mock back to channel_demo
  await callMock("POST", "update/mock-scene", { scene: "channel_demo" });
});

test("single-component safety: old batch cannot resume and fresh beta offers base only", async () => {
  await callMock("POST", "update/mock-scene", { scene: "tx_phase2" });
  const tx = (body) => callMock("POST", "system/update/tx", body);
  assert.equal((await tx({ action: "advance", phase: "ui_pending" })).statusCode, 409);
  assert.equal((await tx({ action: "clear" })).statusCode, 200);
  assert.equal((await tx({ action: "start", plan: ["base", "console_ui"] })).statusCode, 409);
  const { payload } = await callMock("GET", "system/update/plan");
  assert.deepEqual(payload.update_plan.components, ["console_ui"]);
  await callMock("POST", "update/mock-scene", { scene: "beta_available" });
  const { update_plan } = (await callMock("GET", "system/update/plan")).payload;
  assert.deepEqual(update_plan.components, ["base"]);
  assert.equal(update_plan.staged, false);
  assert.match(update_plan.restart_notice, /不能一起回退/);
  await callMock("POST", "update/mock-scene", { scene: "channel_demo" });
});
