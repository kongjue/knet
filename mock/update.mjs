// Mock handlers for Settings -> Update (aligned with docs/console-contract/README.md v1.0):
//   - /api/v1/system/update, /check, /preview, /progress, /apply, /confirm, /rollback
//   - /api/v1/console-ui, /trial, /confirm
//   - /api/v1/rpkg/inspect, /install, /check-updates, /market, /{id}/rollback
//   - /api/v1/system/snapshots, /{id}/preview, /{id}/restore, /{id}/download
//   - Test helper: POST /api/v1/update/mock-scene { scene }

const OFFICIAL_MANIFEST_URL = "https://github.com/MiohalationM/zteplus/releases/latest/download/manifest.json";
const HOMELAB_MANIFEST_URL = "https://updates.homelab.example/base/manifest.json";
const HOMELAB_UI_REPO = "homelab-os/console-ui";
const HOMELAB_PROXY_REPO = "homelab-os/zteclash";

const dayMs = 86_400_000;

function makeInitialSnapshots() {
  const now = Date.now();
  return [
    {
      id: "snap-auto-1",
      name: "auto-before-update",
      source: "auto",
      reason: "before_update",
      pinned: false,
      created_at: new Date(now - 2 * 3_600_000).toISOString(),
      size_bytes: 18_432,
      version: "2.3.7-homelab",
      devices: 14,
      lists: 3,
      rules: 18,
      wol: 2,
      ipv6_rules: 1,
    },
    {
      id: "snap-auto-2",
      name: "auto-before-plugin",
      source: "auto",
      reason: "before_plugin",
      pinned: false,
      created_at: new Date(now - 14 * 3_600_000).toISOString(),
      size_bytes: 18_120,
      version: "2.3.7-homelab",
      devices: 14,
      lists: 3,
      rules: 17,
      wol: 2,
      ipv6_rules: 1,
    },
    {
      id: "snap-ai-1",
      name: "改 DNS 之前",
      source: "ai",
      pinned: true,
      created_at: new Date(now - 3 * dayMs).toISOString(),
      size_bytes: 17_920,
      version: "2.3.6-homelab",
      devices: 14,
      lists: 3,
      rules: 15,
      wol: 2,
      ipv6_rules: 1,
    },
    {
      id: "snap-manual-1",
      name: "稳定配置基线",
      source: "manual",
      pinned: true,
      created_at: new Date(now - 9 * dayMs).toISOString(),
      size_bytes: 16_384,
      version: "2.3.6-homelab",
      devices: 12,
      lists: 2,
      rules: 12,
      wol: 2,
      ipv6_rules: 0,
    },
  ];
}

function createSceneState(scene = "no_source") {
  const nowSec = Math.floor(Date.now() / 1000);
  const base = {
    scene,
    previewShouldFail: false,
    previewFailMessage: "",
    checksMode: "ok", // "ok" | "warn" | "blocked"
    preSnapshotShouldFail: false,
    failNextStatusPolls: 0,
    restartPollFailures: 2,
    reconnectOutcome: "pending_confirm", // "pending_confirm" | "success" | "rolled_back"
    pendingCoreApply: null,
    core: {
      version: "2.3.7-homelab",
      build: "20261229-homelab",
      product_version: "0.8.0",
      product_build: "20261229",
      package_path: "/usr/local/zteplus/zteplus.xz",
      package_exists: true,
      package_sha256: "a".repeat(64),
      package_size: 3_620_000,
      backup: {
        path: "/usr/local/zteplus/zteplus.xz.prev",
        exists: true,
        size: 3_580_000,
        sha256: "b".repeat(64),
        version: "2.3.6-homelab",
        product_version: "0.7.9",
        mod_time: new Date(Date.now() - 4 * dayMs).toISOString(),
      },
      state: {
        pending: false,
        previous_sha256: "b".repeat(64),
        previous_version: "2.3.6-homelab",
        previous_product_version: "0.7.9",
        target_sha256: "a".repeat(64),
        target_version: "2.3.7-homelab",
        target_product_version: "0.8.0",
        boot_attempts: 0,
        last_rollback_reason: "",
      },
      pending: false,
      check_state: "unchecked",
      last_check_error: "",
      last_check: null,
      manifest_url: "",
      default_manifest_url: OFFICIAL_MANIFEST_URL,
      online_enabled: true,
      auto_check: true,
      reclaimable_bytes: 3_580_000,
    },
    consoleUi: {
      active: { id: "knet-console", version: "0.8.0", revision: 1 },
      options: [
        {
          id: "knet-console",
          name: "KNet Console",
          version: "0.8.0",
          revision: 1,
          publisher: "KNet Console",
          signature: "verified",
          compatible: true,
          message: "",
          confirmed: true,
          needs_password: false,
        },
      ],
      trial: null,
      last_fallback: null,
    },
    uiPkg: {
      id: "knet-console",
      manifest: {
        id: "knet-console",
        name: "KNet Console",
        version: "0.8.0",
        revision: 1,
        kind: "page",
        arch: "any",
        publisher: "KNet Console",
        description: "家庭网络控制台界面",
        console: { contract_major: 1, min_minor: 0 },
        web_ui: { static_dir: "dist" },
      },
      signature_status: "verified",
      publisher: "KNet Console",
      package_sha256: "c".repeat(64),
      storage_location: "internal",
      state: "stopped",
      running: false,
      autostart: false,
      disk_bytes: 2_840_000,
      market_repo: "",
      update_status: "",
      latest_version: "",
      rollback_available: true,
      previous_version: "0.7.9",
    },
    proxy: {
      installed: true,
      version: "1.0.5",
      market_repo: "",
      update_status: "",
      latest_version: "",
      rollback_available: true,
      previous_version: "1.0.4",
      last_error: "",
    },
    snapshots: makeInitialSnapshots(),
  };

  switch (scene) {
    case "all_latest":
      base.core.manifest_url = HOMELAB_MANIFEST_URL;
      base.core.check_state = "up_to_date";
      base.core.last_check = {
        current_version: "2.3.7-homelab",
        current_product_version: "0.8.0",
        manifest_url: HOMELAB_MANIFEST_URL,
        latest_version: "2.3.7-homelab",
        latest_product_version: "0.8.0",
        has_update: false,
        comparison: 0,
        notify_only: false,
        checked_at: new Date().toISOString(),
      };
      base.uiPkg.market_repo = HOMELAB_UI_REPO;
      base.uiPkg.update_status = "current";
      base.uiPkg.latest_version = "0.8.0";
      base.proxy.market_repo = HOMELAB_PROXY_REPO;
      base.proxy.update_status = "current";
      base.proxy.latest_version = "1.0.5";
      break;

    case "has_update":
      base.core.manifest_url = HOMELAB_MANIFEST_URL;
      base.core.check_state = "update_available";
      base.core.last_check = {
        current_version: "2.3.7-homelab",
        current_product_version: "0.8.0",
        manifest_url: HOMELAB_MANIFEST_URL,
        latest_version: "2.3.8-homelab",
        latest_product_version: "0.8.1",
        latest_build: "20261230-homelab",
        published_at: new Date().toISOString(),
        notes: "优化内存占用，修复部分设备流量统计偶发延迟。",
        url: "https://updates.homelab.example/base/base-2.3.8-homelab.xz",
        sha256: "d".repeat(64),
        size: 3_680_000,
        has_update: true,
        comparison: 1,
        notify_only: false,
        checked_at: new Date().toISOString(),
      };
      base.uiPkg.market_repo = HOMELAB_UI_REPO;
      base.uiPkg.update_status = "available";
      base.uiPkg.latest_version = "0.8.1";
      base.proxy.market_repo = HOMELAB_PROXY_REPO;
      base.proxy.update_status = "available";
      base.proxy.latest_version = "1.0.6";
      break;

    case "preview_failed":
      base.previewShouldFail = true;
      base.previewFailMessage = "闪存可用空间不足：可用 3.20 MiB，升级需要 6.80 MiB（含 2.50 MiB 安全底线）";
      break;

    case "checks_warn":
      base.checksMode = "warn";
      break;

    case "checks_blocked":
      base.checksMode = "blocked";
      break;

    case "pre_snapshot_failed":
      base.preSnapshotShouldFail = true;
      break;

    case "reconnecting":
      base.restartPollFailures = 3;
      base.reconnectOutcome = "pending_confirm";
      break;

    case "reconnecting_rollback":
      base.restartPollFailures = 3;
      base.reconnectOutcome = "rolled_back";
      break;

    case "auto_rolled_back":
      base.core.state.last_rollback_reason = "ZTEPlus 新版本启动健康检查超时，已自动切回上一版";
      base.consoleUi.last_fallback = {
        id: "knet-console",
        reason: "not_confirmed",
        message: "新界面 2 分钟内没有确认正常，已回到上一版",
        at: nowSec - 180,
      };
      break;

    case "ui_trial":
      base.consoleUi.active = { id: "knet-console", version: "0.8.0", revision: 1 };
      base.consoleUi.options[0].version = "0.8.1";
      base.consoleUi.options[0].revision = 2;
      base.consoleUi.options[0].confirmed = false;
      base.consoleUi.trial = {
        id: "knet-console",
        token: "",
        expires_at: nowSec + 96,
      };
      base.uiPkg.manifest.version = "0.8.1";
      break;

    case "proxy_missing":
      base.proxy.installed = false;
      break;

    case "official_only":
      base.core.manifest_url = "";
      base.core.default_manifest_url = OFFICIAL_MANIFEST_URL;
      base.core.check_state = "update_available";
      base.core.last_check = {
        current_version: "2.3.7-homelab",
        manifest_url: OFFICIAL_MANIFEST_URL,
        latest_version: "2.4.0",
        has_update: true,
        comparison: 1,
        notify_only: true,
        checked_at: new Date().toISOString(),
      };
      break;

    case "no_source":
    default:
      break;
  }
  return base;
}

let state = createSceneState("no_source");

/** Read raw request buffer and extract filename/size from multipart form-data. */
async function parseMultipartMeta(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const buf = Buffer.concat(chunks);
  const head = buf.subarray(0, Math.min(buf.length, 4096)).toString("latin1");
  const nameMatch = /filename="([^"]+)"/i.exec(head);
  const filename = nameMatch ? decodeURIComponent(escape(nameMatch[1])) : "";
  return { filename, size: buf.length };
}

function serializeCoreStatus() {
  const c = state.core;
  return {
    ...c,
    ...(c.last_check ? { last_check: c.last_check } : {}),
  };
}

function serializeConsoleUi() {
  const u = state.consoleUi;
  const nowSec = Math.floor(Date.now() / 1000);
  if (u.trial && u.trial.expires_at <= nowSec) {
    u.last_fallback = {
      id: u.trial.id,
      reason: "not_confirmed",
      message: "新界面 2 分钟内没有确认正常，已回到上一版",
      at: nowSec,
    };
    u.trial = null;
  }
  const out = {
    active: u.active,
    options: u.options,
  };
  if (u.trial) out.trial = u.trial;
  if (u.last_fallback) out.last_fallback = u.last_fallback;
  return out;
}

/** Overlay mock UI & Proxy plugin update metadata onto GET /api/v1/rpkg. */
export function applyUpdateRpkgOverlay(inventory) {
  const items = (inventory?.items ?? []).filter((x) => x.id !== "knet-console" && x.id !== "zteclash");
  items.push(structuredClone(state.uiPkg));
  if (state.proxy.installed) {
    const existingProxy = (inventory?.items ?? []).find((x) => x.id === "zteclash");
    const proxy = existingProxy
      ? structuredClone(existingProxy)
      : {
          id: "zteclash",
          manifest: { id: "zteclash", name: "ZTEClash", version: state.proxy.version, kind: "service", arch: "arm64", description: "透明代理与智能分流" },
          state: "running",
          running: true,
          autostart: true,
          rss_bytes: 5_200_000,
          disk_bytes: 2_160_000,
          etag: "mock",
          network_config: { dns_scope: "devices", redirect_scope: "devices", devices: [] },
          network_status: { dns_active: true, dns_answered: 470, dns_fallback: 0, redirect_active: true, ipv6_nat: false },
        };
    proxy.manifest.version = state.proxy.version;
    proxy.manifest.provides = [{ capability: "proxy", adapter: "zteclash/1" }];
    proxy.market_repo = state.proxy.market_repo;
    proxy.update_status = state.proxy.update_status;
    proxy.latest_version = state.proxy.latest_version;
    proxy.rollback_available = state.proxy.rollback_available;
    proxy.previous_version = state.proxy.previous_version;
    if (state.proxy.last_error) proxy.last_error = state.proxy.last_error;
    items.push(proxy);
  }
  return { ...(inventory ?? { available: true }), available: true, items };
}

function makeChecks(kind, version) {
  if (state.checksMode === "blocked") {
    return [
      { id: "arch", status: "ok", message: "arm64 程序，与本机一致" },
      {
        id: "space",
        status: "blocked",
        message: "闪存空间不足，无法写入安装包",
        have_bytes: 1_800_000,
        need_bytes: 3_680_000,
      },
    ];
  }
  if (state.checksMode === "warn") {
    return [
      { id: "arch", status: "ok", message: "arm64 程序，与本机一致" },
      { id: "model", status: "ok", message: "适用于本机 SR1010" },
      {
        id: "space",
        status: "warn",
        message: "空间紧张，会直接替换当前版本：没有旧版备份，升级失败不能自动退回",
        have_bytes: 4_200_000,
        need_bytes: 3_680_000,
      },
    ];
  }
  if (kind === "core") {
    return [
      { id: "arch", status: "ok", message: "arm64 程序，与本机一致" },
      { id: "model", status: "ok", message: "适用于本机 SR1010" },
      { id: "space", status: "ok", message: "空间足够", have_bytes: 16_252_928, need_bytes: 3_680_000 },
      { id: "contract", status: "ok", message: "界面约定 1.0，与已安装的界面兼容" },
      { id: "version", status: "ok", message: `2.3.7-homelab → ${version}` },
    ];
  }
  return [
    { id: "arch", status: "ok", message: "架构与本机一致" },
    { id: "space", status: "ok", message: "空间足够", have_bytes: 16_252_928, need_bytes: 2_620_000 },
    { id: "host", status: "ok", message: "与当前基座兼容" },
  ];
}

function makeRpkgReport(filename, size) {
  const lower = filename.toLowerCase();
  if (lower.includes("ui") || lower.includes("homelab") || lower.includes("knet-console") || lower.includes("console")) {
    const verMatch = /(\d+\.\d+\.\d+)/.exec(filename);
    const version = verMatch ? verMatch[1] : "0.8.1";
    const incompatible = lower.includes("incompat");
    const unsigned = lower.includes("unsigned") || lower.includes("pass");
    return {
      manifest: {
        id: "knet-console",
        name: "KNet Console",
        version,
        revision: 4,
        kind: "page",
        arch: "any",
        publisher: unsigned ? "第三方构建" : "KNet Console",
        description: "家庭网络控制台界面",
        console: { contract_major: incompatible ? 2 : 1, min_minor: incompatible ? 1 : 0 },
        web_ui: { static_dir: "dist" },
      },
      files: [{ path: "dist/index.html", size: 2048 }],
      package_bytes: Math.max(size, 1_120_000),
      expanded_bytes: 3_180_000,
      estimated_disk_bytes: 3_240_000,
      package_sha256: "e".repeat(64),
      signature_status: unsigned ? "unsigned" : "verified",
      publisher: unsigned ? "第三方构建" : "KNet Console",
      warnings: [],
      checks: makeChecks("rpkg", version),
    };
  }
  if (lower.includes("clash") || lower.includes("proxy")) {
    const verMatch = /(\d+\.\d+\.\d+)/.exec(filename);
    const version = verMatch ? verMatch[1] : "1.0.6";
    return {
      manifest: {
        id: "zteclash",
        name: "ZTEClash",
        version,
        revision: 18,
        kind: "service",
        arch: "arm64",
        publisher: "KNet Console",
        description: "透明代理与智能分流",
        provides: [{ capability: "proxy", adapter: "zteclash/1" }],
      },
      files: [{ path: "bin/zteclash", size: 2_380_000 }],
      package_bytes: Math.max(size, 1_640_000),
      expanded_bytes: 2_520_000,
      estimated_disk_bytes: 2_620_000,
      package_sha256: "f".repeat(64),
      signature_status: "verified",
      publisher: "KNet Console",
      warnings: [],
      checks: makeChecks("rpkg", version),
    };
  }
  return {
    manifest: {
      id: "ddns",
      name: "动态域名 DDNS",
      version: "1.1.0",
      kind: "service",
      arch: "arm64",
      publisher: "Community",
      description: "自动同步公网 IP 到域名解析",
    },
    files: [{ path: "bin/ddns", size: 680_000 }],
    package_bytes: Math.max(size, 420_000),
    expanded_bytes: 720_000,
    estimated_disk_bytes: 760_000,
    package_sha256: "9".repeat(64),
    signature_status: "signed_unverified",
    publisher: "Community",
    warnings: [],
  };
}

/**
 * Handles update, console-ui, rpkg upload/rollback, and snapshots endpoints.
 * Returns true when the request was handled, false otherwise.
 */
export async function handleUpdateMock(path, req, res, input, send) {
  const method = req.method;
  const reqUrl = new URL(req.url, "http://mock");
  const skipSnapshot = reqUrl.searchParams.get("snapshot") === "skip";

  function checkPreSnapshot(reason, detail) {
    if (skipSnapshot) {
      res.setHeader("X-Pre-Snapshot", "skipped");
      return true;
    }
    if (state.preSnapshotShouldFail) {
      send(409, {
        error: "pre_snapshot_failed",
        message: "自动备份失败，还没有做任何改动：闪存可用空间不足。可以处理后重试，或选择不备份继续",
      });
      return false;
    }
    const snap = {
      id: `snap-auto-${Date.now()}`,
      name: `auto-${reason.replaceAll("_", "-")}`,
      note: detail || "",
      source: "auto",
      reason,
      pinned: false,
      created_at: new Date().toISOString(),
      size_bytes: 18_640,
      version: state.core.version,
      devices: 14,
      lists: 3,
      rules: 18,
      wol: 2,
      ipv6_rules: 1,
    };
    state.snapshots = [snap, ...state.snapshots].slice(0, 5);
    res.setHeader("X-Pre-Snapshot", snap.id);
    return true;
  }

  // Test scenario switcher
  if (method === "POST" && path === "update/mock-scene") {
    const body = await input();
    state = createSceneState(body.scene || "no_source");
    send(200, { ok: true, scene: state.scene });
    return true;
  }

  // ---- Core update endpoints ----
  if (method === "GET" && path === "system/update") {
    if (state.failNextStatusPolls > 0) {
      state.failNextStatusPolls -= 1;
      send(503, { error: "restarting", message: "后台正在重启" });
      return true;
    }
    if (state.pendingCoreApply) {
      const targetVer = state.pendingCoreApply.version;
      const targetProdVer = state.pendingCoreApply.product_version || "0.8.1";
      const prevVer = state.core.version;
      const prevProdVer = state.core.product_version || "0.8.0";
      state.pendingCoreApply = null;
      if (state.reconnectOutcome === "rolled_back") {
        state.core.pending = false;
        state.core.state.pending = false;
        state.core.state.last_rollback_reason = "新版本启动 3 次均未通过健康检查，已自动退回";
      } else {
        state.core.backup = {
          path: "/usr/local/zteplus/zteplus.xz.prev",
          exists: true,
          size: state.core.package_size,
          sha256: state.core.package_sha256,
          version: prevVer,
          product_version: prevProdVer,
          mod_time: new Date().toISOString(),
        };
        state.core.version = targetVer;
        state.core.product_version = targetProdVer;
        state.core.pending = state.reconnectOutcome === "pending_confirm";
        state.core.state = {
          pending: state.core.pending,
          previous_sha256: state.core.package_sha256,
          previous_version: prevVer,
          previous_product_version: prevProdVer,
          target_sha256: "d".repeat(64),
          target_version: targetVer,
          target_product_version: targetProdVer,
          applied_at: new Date().toISOString(),
          boot_attempts: 1,
          last_rollback_reason: "",
        };
        state.core.package_sha256 = "d".repeat(64);
        if (state.core.last_check) {
          state.core.last_check.current_version = targetVer;
          state.core.last_check.current_product_version = targetProdVer;
          state.core.last_check.has_update = false;
          state.core.check_state = "up_to_date";
        }
      }
    }
    send(200, serializeCoreStatus());
    return true;
  }

  if (method === "POST" && path === "system/update/check") {
    if (state.core.last_check) {
      state.core.last_check.checked_at = new Date().toISOString();
    }
    send(200, state.core.last_check ?? {
      current_version: state.core.version,
      manifest_url: state.core.manifest_url || state.core.default_manifest_url,
      latest_version: state.core.version,
      has_update: false,
      comparison: 0,
      checked_at: new Date().toISOString(),
    });
    return true;
  }

  if (method === "GET" && path === "system/update/progress") {
    send(200, { active: false, phase: "done", downloaded_bytes: 3_680_000, total_bytes: 3_680_000 });
    return true;
  }

  if (method === "POST" && path === "system/update/preview") {
    const ct = String(req.headers["content-type"] || "").toLowerCase();
    if (ct.startsWith("multipart/form-data")) {
      const { filename, size } = await parseMultipartMeta(req);
      if (!filename.toLowerCase().endsWith(".xz")) {
        send(400, { error: "invalid_package", message: "升级包必须为 .xz 文件" });
        return true;
      }
      if (state.previewShouldFail || filename.toLowerCase().includes("bad") || filename.toLowerCase().includes("fail")) {
        send(409, {
          error: "update_rejected",
          message: state.previewFailMessage || "闪存可用空间不足：可用 3.20 MiB，升级需要 6.80 MiB（含 2.50 MiB 安全底线）",
        });
        return true;
      }
      const stem = filename.replace(/\.xz$/i, "");
      const verMatch = /(\d+\.\d+\.\d+(?:-[a-z0-9.]+)?)/i.exec(stem);
      const nextVer = verMatch ? verMatch[1] : "2.3.8-homelab";
      const nextProductVer = verMatch ? verMatch[1] : "0.8.1";
      send(200, {
        source: "upload",
        confirm: "mock-core-confirm-token",
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        version: nextVer,
        product_version: nextProductVer,
        build: "20261230-homelab",
        notes: "本地上传安装包校验通过。",
        package_sha256: "d".repeat(64),
        package_size: Math.max(size, 3_680_000),
        binary_sha256: "e".repeat(64),
        binary_size: 11_420_000,
        signed: true,
        signature_state: "verified",
        plugin_free_bytes: 18_874_368,
        plugin_free_after_bytes: 15_194_368,
        plugin_floor_bytes: 2_621_440,
        current_package_sha256: state.core.package_sha256,
        current_package_size: state.core.package_size,
        checks: makeChecks("core", nextVer),
      });
      return true;
    }
    const body = await input();
    if (body.action !== "fetch") {
      send(400, { error: "invalid_action", message: "JSON 预览仅支持 action=fetch" });
      return true;
    }
    const nextVer = body.version || state.core.last_check?.latest_version || "2.3.8-homelab";
    const nextProductVer = state.core.last_check?.latest_product_version || "0.8.1";
    send(200, {
      source: "fetch",
      confirm: "mock-core-confirm-token",
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      version: nextVer,
      product_version: nextProductVer,
      build: body.build || "20261230-homelab",
      notes: body.notes || state.core.last_check?.notes || "",
      package_sha256: "d".repeat(64),
      package_size: 3_680_000,
      binary_sha256: "e".repeat(64),
      binary_size: 11_420_000,
      signed: true,
      signature_state: "verified",
      manifest_url: body.manifest_url || state.core.manifest_url,
      plugin_free_bytes: 18_874_368,
      plugin_free_after_bytes: 15_194_368,
      plugin_floor_bytes: 2_621_440,
      current_package_sha256: state.core.package_sha256,
      current_package_size: state.core.package_size,
      checks: makeChecks("core", nextVer),
    });
    return true;
  }

  if (method === "POST" && path === "system/update/apply") {
    const body = await input();
    if (!body.confirm) {
      send(409, { error: "update_failed", message: "预览已失效，请重新校验升级包" });
      return true;
    }
    if (!checkPreSnapshot("before_update", "")) return true;
    state.pendingCoreApply = {
      version: state.core.last_check?.latest_version || "2.3.8-homelab",
      product_version: state.core.last_check?.latest_product_version || "0.8.1",
    };
    state.failNextStatusPolls = state.restartPollFailures || 2;
    send(200, { ok: true, pending: true, restart: true, state: state.core.state });
    return true;
  }

  if (method === "POST" && path === "system/update/confirm") {
    state.core.pending = false;
    state.core.state.pending = false;
    state.core.state.confirmed_at = new Date().toISOString();
    send(200, { ok: true, pending: false, state: state.core.state });
    return true;
  }

  if (method === "POST" && path === "system/update/rollback") {
    const prevVer = state.core.backup?.version || state.core.state.previous_version || "2.3.6-homelab";
    const prevProdVer = state.core.backup?.product_version || state.core.state.previous_product_version || "0.7.9";
    state.pendingCoreApply = { version: prevVer, product_version: prevProdVer };
    state.reconnectOutcome = "success";
    state.failNextStatusPolls = 1;
    send(200, { ok: true, pending: false, restart: true, state: state.core.state });
    return true;
  }

  // ---- Console UI endpoints (contract v1.0 section 3) ----
  if (method === "GET" && path === "console-ui") {
    send(200, serializeConsoleUi());
    return true;
  }

  if (method === "POST" && path === "console-ui/trial") {
    const body = await input();
    const opt = state.consoleUi.options.find((o) => o.id === body.id);
    if (!opt) {
      send(409, { error: "missing", message: "界面包或文件缺失" });
      return true;
    }
    if (opt.needs_password) {
      if (!body.password || body.password !== "admin") {
        send(401, { error: "invalid_credentials", message: "wrong password" });
        return true;
      }
    }
    if (!opt.compatible) {
      send(409, { error: "incompatible", message: "界面需要更新的基座，请先升级基座" });
      return true;
    }
    if (!checkPreSnapshot("before_console", opt.id)) return true;
    state.consoleUi.trial = {
      id: opt.id,
      token: "mock-trial-" + Date.now(),
      expires_at: Math.floor(Date.now() / 1000) + 120,
    };
    state.consoleUi.last_fallback = null;
    send(200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "console-ui/confirm") {
    const body = await input();
    if (!state.consoleUi.trial || state.consoleUi.trial.token !== body.token) {
      send(409, { error: "not_confirmed", message: "试用已失效" });
      return true;
    }
    const opt = state.consoleUi.options.find((o) => o.id === state.consoleUi.trial.id);
    if (opt) {
      opt.confirmed = true;
      opt.needs_password = false;
      state.consoleUi.active = { id: opt.id, version: opt.version, revision: opt.revision };
    }
    state.consoleUi.trial = null;
    state.consoleUi.last_fallback = null;
    send(200, { ok: true });
    return true;
  }

  // ---- RPKG upload / rollback / check-updates ----
  if (method === "POST" && (path === "rpkg/inspect" || path === "plugins/inspect")) {
    const { filename, size } = await parseMultipartMeta(req);
    if (!/\.[kr]pkg$/i.test(filename)) {
      send(400, { error: "invalid_package", message: "请选择 .kpkg 安装包（也支持 .rpkg）" });
      return true;
    }
    if (filename.toLowerCase().includes("corrupt")) {
      send(400, { error: "inspect_failed", message: "rpkg: invalid gzip stream" });
      return true;
    }
    send(200, makeRpkgReport(filename, size));
    return true;
  }

  if (method === "POST" && path === "rpkg/install") {
    const { filename, size } = await parseMultipartMeta(req);
    if (!checkPreSnapshot("before_plugin", filename)) return true;
    const report = makeRpkgReport(filename, size);
    if (report.manifest.kind === "page" && report.manifest.console) {
      const prevVer = state.uiPkg.manifest.version;
      const needsPassword = report.signature_status !== "verified" || report.publisher !== "KNet Console";
      state.uiPkg.previous_version = prevVer;
      state.uiPkg.rollback_available = true;
      state.uiPkg.manifest.version = report.manifest.version;
      state.uiPkg.latest_version = report.manifest.version;
      state.uiPkg.update_status = state.uiPkg.market_repo ? "current" : "";
      state.consoleUi.options = [
        {
          id: report.manifest.id,
          name: report.manifest.name,
          version: report.manifest.version,
          revision: report.manifest.revision ?? 4,
          publisher: report.publisher || "KNet Console",
          signature: report.signature_status,
          compatible: report.manifest.console.contract_major === 1,
          message: "",
          confirmed: false,
          needs_password: needsPassword,
        },
      ];
      // Previous confirmed active stays active until new version confirms
      state.consoleUi.trial = null;
      send(200, state.uiPkg);
      return true;
    }
    if (report.manifest.id === "zteclash") {
      if (state.proxy.installed) {
        state.proxy.previous_version = state.proxy.version;
        state.proxy.rollback_available = true;
      }
      state.proxy.installed = true;
      state.proxy.version = report.manifest.version;
      state.proxy.latest_version = report.manifest.version;
      state.proxy.update_status = state.proxy.market_repo ? "current" : "";
      state.proxy.last_error = "";
      send(200, {
        id: "zteclash",
        manifest: report.manifest,
        state: "running",
        running: true,
        autostart: true,
        rollback_available: state.proxy.rollback_available,
        previous_version: state.proxy.previous_version,
      });
      return true;
    }
    send(200, { id: report.manifest.id, manifest: report.manifest, state: "stopped", running: false, autostart: false });
    return true;
  }

  if (method === "POST" && path === "rpkg/check-updates") {
    const items = [];
    if (state.uiPkg.market_repo) {
      items.push({
        id: state.uiPkg.id,
        repo: state.uiPkg.market_repo,
        current_version: state.uiPkg.manifest.version,
        latest_version: state.uiPkg.latest_version || state.uiPkg.manifest.version,
        status: state.uiPkg.update_status || "current",
      });
    }
    if (state.proxy.installed && state.proxy.market_repo) {
      items.push({
        id: "zteclash",
        repo: state.proxy.market_repo,
        current_version: state.proxy.version,
        latest_version: state.proxy.latest_version || state.proxy.version,
        status: state.proxy.update_status || "current",
      });
    }
    send(200, {
      checked: items.length,
      available: items.filter((i) => i.status === "available").length,
      failed: 0,
      items,
    });
    return true;
  }

  if (method === "POST" && path === "rpkg/market") {
    const body = await input();
    if (body.repo && !body.install) {
      const isUi = body.repo === HOMELAB_UI_REPO;
      const ver = isUi ? state.uiPkg.latest_version || "0.8.1" : state.proxy.latest_version || "1.0.6";
      send(200, {
        tag_name: `v${ver}`,
        assets: [
          {
            id: isUi ? 101 : 201,
            name: isUi ? `knet-console-${ver}.kpkg` : `zteclash-${ver}-arm64.kpkg`,
            size: isUi ? 1_120_000 : 1_640_000,
            arch_match: true,
            fits_storage: true,
          },
        ],
      });
      return true;
    }
    if (body.repo && body.install) {
      if (!checkPreSnapshot("before_plugin", body.repo)) return true;
      if (body.repo === HOMELAB_UI_REPO) {
        const nextVer = state.uiPkg.latest_version || "0.8.1";
        state.uiPkg.previous_version = state.uiPkg.manifest.version;
        state.uiPkg.rollback_available = true;
        state.uiPkg.manifest.version = nextVer;
        state.uiPkg.update_status = "current";
        state.consoleUi.options[0].version = nextVer;
        state.consoleUi.options[0].confirmed = false;
        state.consoleUi.options[0].needs_password = false;
        state.consoleUi.trial = null;
      } else if (body.repo === HOMELAB_PROXY_REPO) {
        state.proxy.previous_version = state.proxy.version;
        state.proxy.rollback_available = true;
        state.proxy.version = state.proxy.latest_version || "1.0.6";
        state.proxy.update_status = "current";
      }
      send(200, { ok: true });
      return true;
    }
    send(200, []);
    return true;
  }

  const rollbackMatch = method === "POST" ? /^rpkg\/([^/]+)\/rollback$/.exec(path) : null;
  if (rollbackMatch) {
    const id = decodeURIComponent(rollbackMatch[1]);
    if (id === "knet-console" && state.uiPkg.rollback_available) {
      const prev = state.uiPkg.previous_version || "0.7.9";
      state.uiPkg.manifest.version = prev;
      state.uiPkg.rollback_available = false;
      state.uiPkg.previous_version = "";
      state.consoleUi.options[0].version = prev;
      state.consoleUi.options[0].confirmed = true;
      state.consoleUi.active = { id: "knet-console", version: prev, revision: 2 };
      state.consoleUi.trial = null;
      send(200, state.uiPkg);
      return true;
    }
    if (id === "zteclash" && state.proxy.installed && state.proxy.rollback_available) {
      const cur = state.proxy.version;
      state.proxy.version = state.proxy.previous_version || "1.0.4";
      state.proxy.previous_version = cur;
      state.proxy.rollback_available = false;
      send(200, { id: "zteclash", manifest: { id: "zteclash", name: "ZTEClash", version: state.proxy.version }, state: "running", running: true });
      return true;
    }
    send(409, { error: "action_failed", message: "没有可退回的上一版本" });
    return true;
  }

  // ---- Snapshots endpoints ----
  if (method === "GET" && path === "system/snapshots") {
    const totalBytes = state.snapshots.reduce((n, s) => n + s.size_bytes, 0);
    send(200, {
      snapshots: state.snapshots,
      count: state.snapshots.length,
      max_count: 5,
      total_bytes: totalBytes,
      max_bytes: 524_288,
      has_baseline: state.snapshots.some((s) => s.pinned),
    });
    return true;
  }

  if (method === "POST" && path === "system/snapshots") {
    const body = await input();
    const snap = {
      id: `snap-${Date.now()}`,
      name: body.name || (body.source === "auto" ? "更新前自动备份" : "手动备份"),
      source: body.source || "manual",
      pinned: Boolean(body.pinned),
      created_at: new Date().toISOString(),
      size_bytes: 18_944,
      version: state.core.version,
      devices: 14,
      lists: 3,
      rules: 18,
      wol: 2,
      ipv6_rules: 1,
    };
    state.snapshots = [snap, ...state.snapshots].slice(0, 5);
    send(201, snap);
    return true;
  }

  const snapOp = /^system\/snapshots\/([^/]+)\/(preview|restore|download)$/.exec(path);
  if (snapOp) {
    const snapId = decodeURIComponent(snapOp[1]);
    const op = snapOp[2];
    const snap = state.snapshots.find((s) => s.id === snapId);
    if (!snap) {
      send(404, { error: "snapshot_not_found", message: "未找到该配置快照" });
      return true;
    }
    if (method === "POST" && op === "preview") {
      send(200, {
        snapshot: snap,
        valid: true,
        changes: [
          "DNS 上游设置将恢复为备份时的配置",
          "去广告黑白名单规则数量：18 条 → " + (snap.rules ?? 15) + " 条",
          "设备别名与管控策略将恢复为备份时的状态",
        ],
      });
      return true;
    }
    if (method === "POST" && op === "restore") {
      send(200, {
        snapshot: snap,
        valid: true,
        restored: true,
        restarted: false,
        changes: ["已热加载 DNS、去广告规则与设备策略"],
      });
      return true;
    }
    if (method === "GET" && op === "download") {
      res.statusCode = 200;
      res.setHeader("content-type", "application/octet-stream");
      res.setHeader("content-disposition", `attachment; filename="snapshot-${snap.id}.bak"`);
      res.end("WLRFUDAtbW9jay1zbmFwc2hvdA==");
      return true;
    }
  }

  return false;
}
