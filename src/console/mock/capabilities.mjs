// Mock /api/v1/capabilities, scenario switching, console-ui overrides (legacy404/trial),
// unknown proxy start/stop, and 409 missing-dependency plugin market demo.
// Switch via POST /api/v1/capabilities/mock-scene { scene, failConfirm? }
// or GET /api/v1/capabilities/mock-scene?scene=sr1010|other|rate_nopass|unknown_proxy|legacy404|trial

const SCENES = new Set(["sr1010", "other", "rate_nopass", "unknown_proxy", "legacy404", "trial"]);

const state = {
  scene: "sr1010",
  unknownProxyProcess: "running",
  unknownProxyTraffic: "active",
  trialActive: false,
  trialToken: "mock-trial-token-123",
  trialConfirmed: false,
  trialConfirmCalls: 0,
  trialFailConfirm: false,
  depBoxUpgraded: false,
};

function sr1010Device() {
  return {
    model: "ZXSLC SR1010",
    board: "SR1010",
    chassis: "sr1010",
    firmware: "V1.0.0.2B7.8000",
    ports: [
      { name: "eth0", role: "wan", max_speed_mbps: 2500, link_up: true },
      { name: "eth1", role: "wan2", max_speed_mbps: 2500, link_up: true },
      { name: "eth2", role: "lan", max_speed_mbps: 2500, link_up: true },
      { name: "eth3", role: "lan", max_speed_mbps: 2500, link_up: false },
      { name: "eth4", role: "lan", max_speed_mbps: 2500, link_up: true },
    ],
  };
}

function otherDevice() {
  return {
    model: "OpenRouter AX6000",
    board: "AX6000",
    firmware: "24.10.1",
    ports: [
      { name: "eth1", role: "wan", max_speed_mbps: 2500, link_up: true },
      { name: "eth2", role: "lan", max_speed_mbps: 1000, link_up: true },
      { name: "eth3", role: "lan", max_speed_mbps: 1000, link_up: false },
      { name: "eth4", role: "lan", max_speed_mbps: 1000, link_up: true },
    ],
  };
}

function baseCapabilities() {
  return {
    ai_mcp: { state: "disabled", v: 1, reason: "not_enabled", message: "AI 接入未开启" },
    console_ui: { state: "available", v: 1 },
    device_filter: { state: "available", v: 1 },
    device_quota: { state: "available", v: 1 },
    device_rate: { state: "available", v: 1 },
    device_schedule: { state: "available", v: 1 },
    diagnose: { state: "available", v: 1 },
    dns_filter: { state: "available", v: 1 },
    dns_optimizer: { state: "available", v: 1 },
    dual_wan: { state: "available", v: 1 },
    firewall: { state: "available", v: 1 },
    history: { state: "available", v: 1 },
    home_alerts: { state: "disabled", v: 1, reason: "not_enabled", message: "还没有设置通知渠道" },
    mesh: { state: "available", v: 1 },
    plugins: { state: "available", v: 1 },
    proxy: {
      state: "available",
      v: 1,
      active: "zteclash",
      providers: [
        {
          id: "zteclash",
          name: "ZTEClash",
          version: "1.0.5",
          revision: 21,
          adapter: "zteclash/1",
          installed: true,
          process: "running",
          traffic: "active",
          health: "healthy",
          autostart: true,
          api_base: "/api/v1/rpkg-ui/zteclash/api/",
          open_url: "/api/v1/rpkg-ui/zteclash/",
        },
      ],
    },
    speedtest: { state: "available", v: 1 },
    usb_storage: { state: "disabled", v: 1, reason: "not_enabled", message: "没有绑定 USB 存储" },
    wifi_radio: { state: "unsupported", v: 1, reason: "hardware", message: "这台路由器没有无线" },
    wol: { state: "available", v: 1 },
  };
}

function buildCapabilities() {
  const caps = baseCapabilities();
  let device = sr1010Device();

  if (state.scene === "other") {
    device = otherDevice();
    caps.dual_wan = { state: "unsupported", v: 1, reason: "hardware", message: "当前机型不支持双 WAN" };
    caps.mesh = { state: "unsupported", v: 1, reason: "firmware", message: "当前固件不支持 Mesh" };
    caps.wifi_radio = { state: "available", v: 1 };
    caps.usb_storage = { state: "unsupported", v: 1, reason: "hardware", message: "当前机型没有 USB 接口" };
    caps.wol = { state: "unsupported", v: 1, reason: "firmware", message: "当前固件未提供网络唤醒" };
  } else if (state.scene === "rate_nopass") {
    caps.device_rate = {
      state: "disabled",
      v: 1,
      reason: "needs_password",
      message: "需要先填写原厂后台密码",
    };
  } else if (state.scene === "unknown_proxy") {
    caps.proxy = {
      state: "available",
      v: 1,
      active: "singbox-custom",
      providers: [
        {
          id: "singbox-custom",
          name: "Sing-Box 代理",
          version: "1.11.4",
          revision: 3,
          adapter: "singbox/1",
          installed: true,
          process: state.unknownProxyProcess,
          traffic: state.unknownProxyProcess === "running" ? state.unknownProxyTraffic : "inactive",
          health: state.unknownProxyProcess === "running" ? "healthy" : "stopped",
          autostart: true,
          api_base: "/api/v1/rpkg-ui/singbox-custom/api/",
          open_url: "/api/v1/rpkg-ui/singbox-custom/",
        },
      ],
    };
  }

  return {
    contract: { major: 1, minor: 0 },
    base: {
      name: "zteplus",
      version: "2.3.7-homelab",
      product_version: "0.8.0",
      upstream: "2.3.7",
      api_version: "v1",
    },
    device,
    capabilities: caps,
  };
}

export function setCapabilitiesScene(next, opts = {}) {
  const scene = SCENES.has(next) ? next : "sr1010";
  state.scene = scene;
  state.unknownProxyProcess = "running";
  state.unknownProxyTraffic = "active";
  state.trialActive = scene === "trial";
  state.trialConfirmed = false;
  state.trialConfirmCalls = 0;
  state.trialFailConfirm = Boolean(opts.failConfirm);
  state.depBoxUpgraded = false;
  return {
    ok: true,
    scene: state.scene,
    scenes: [...SCENES],
    trialFailConfirm: state.trialFailConfirm,
  };
}

export function currentCapabilitiesScene() {
  return {
    scene: state.scene,
    scenes: [...SCENES],
    trialConfirmed: state.trialConfirmed,
    trialConfirmCalls: state.trialConfirmCalls,
    trialFailConfirm: state.trialFailConfirm,
    unknownProxyProcess: state.unknownProxyProcess,
  };
}

/** Adjusts recorded status/metrics/system-info payloads in the "other" single-WAN scenario. */
export function adaptPayloadForScenario(path, payload) {
  if (state.scene !== "other" || !payload) return payload;
  const out = structuredClone(payload);
  if (path === "status") {
    out.model = "OpenRouter AX6000";
    if (out.wan?.interfaces?.length > 1) {
      out.wan.interfaces = out.wan.interfaces.slice(0, 1);
    }
    if (out.wan?.dual_wan) {
      out.wan.dual_wan.enabled = false;
    }
    if (out.mesh) {
      out.mesh.nodes = [];
    }
  } else if (path === "system/info") {
    out.firmware = "24.10.1";
    if (out.hardware) {
      out.hardware.cpu_name = "MT7986A";
      out.hardware.cpu_cores = 4;
      out.hardware.ram_mb = 1024;
      out.hardware.flash_mb = 256;
      out.hardware.ports = otherDevice().ports.map((p) => ({
        name: p.name,
        role: p.role,
        link_up: p.link_up,
      }));
    }
  } else if (path === "metrics") {
    if (Array.isArray(out.lines) && out.lines.length > 1) {
      out.lines = out.lines.slice(0, 1);
    }
    if (Array.isArray(out.ports)) {
      const allowed = new Set(otherDevice().ports.map((p) => p.name));
      out.ports = out.ports.filter((p) => allowed.has(p.name));
    }
  }
  return out;
}

/**
 * Handles /api/v1/capabilities, scenario switcher, legacy404/trial console-ui overrides,
 * unknown proxy start/stop, and 409 missing-dependency market demo.
 * Returns true when the response has been sent.
 */
export async function handleCapabilitiesMock(path, req, query, input, send) {
  const method = req.method;

  // Scenario switcher
  if (path === "capabilities/mock-scene") {
    if (method === "GET") {
      const requested = query.get("scene");
      if (requested) {
        send(200, setCapabilitiesScene(requested, { failConfirm: query.get("failConfirm") === "1" }));
      } else {
        send(200, currentCapabilitiesScene());
      }
      return true;
    }
    if (method === "POST") {
      const body = await input();
      send(200, setCapabilitiesScene(body.scene, { failConfirm: body.failConfirm }));
      return true;
    }
  }

  // Capabilities endpoint
  if (method === "GET" && path === "capabilities") {
    if (state.scene === "legacy404") {
      send(404, { error: "not_found", message: "Not Found" });
      return true;
    }
    send(200, buildCapabilities());
    return true;
  }

  // Legacy 404: console-ui also does not exist on older base
  if (state.scene === "legacy404" && (path === "console-ui" || path.startsWith("console-ui/"))) {
    send(404, { error: "not_found", message: "Not Found" });
    return true;
  }

  // Trial scenario: deterministic trial state & confirm tracking (contract 1.0 updated section 3)
  if (state.scene === "trial") {
    if (method === "GET" && path === "console-ui") {
      const nowSec = Math.floor(Date.now() / 1000);
      const active = state.trialConfirmed
        ? { id: "knet-console", version: "0.8.1", revision: 2 }
        : { id: "knet-console", version: "0.8.0", revision: 1 };
      const payload = {
        active,
        options: [
          {
            id: "knet-console",
            name: "KNet Console",
            version: "0.8.1",
            revision: 2,
            publisher: "KNet Console",
            signature: "verified",
            compatible: true,
            message: "",
            confirmed: state.trialConfirmed,
            needs_password: false,
          },
        ],
      };
      if (state.trialActive && !state.trialConfirmed) {
        payload.trial = {
          id: "knet-console",
          token: state.trialToken,
          expires_at: nowSec + 120,
        };
      }
      send(200, payload);
      return true;
    }
    if (method === "POST" && path === "console-ui/confirm") {
      const body = await input();
      state.trialConfirmCalls += 1;
      if (state.trialFailConfirm) {
        send(500, { error: "internal", message: "无法保存界面设置（模拟失败），将自动回到上一版界面" });
        return true;
      }
      if (!state.trialActive || body.token !== state.trialToken) {
        send(409, { error: "not_confirmed", message: "试用已失效，已回到上一版界面" });
        return true;
      }
      state.trialConfirmed = true;
      state.trialActive = false;
      send(200, { ok: true });
      return true;
    }
    if (method === "POST" && path === "console-ui/reset") {
      state.trialActive = false;
      state.trialConfirmed = false;
      send(200, { ok: true });
      return true;
    }
  }

  // Unknown proxy start/stop/restart
  if (method === "POST" && /^rpkg\/singbox-custom\/(start|stop|restart)$/.test(path)) {
    const action = path.split("/")[2];
    if (action === "stop") {
      state.unknownProxyProcess = "stopped";
      state.unknownProxyTraffic = "inactive";
    } else {
      state.unknownProxyProcess = "running";
      state.unknownProxyTraffic = "active";
    }
    send(200, { ok: true, id: "singbox-custom", action });
    return true;
  }

  // Demo 409 missing dependency flow in plugin market (does not interfere with update.mjs repos)
  if (method === "POST" && path === "rpkg/market") {
    const body = await input();
    // Stash parsed body on req so downstream update.mjs can still read it if not handled here
    req._cachedMockBody = body;
    if (body.query !== undefined && !body.repo) {
      const list = [
        { full_name: "demo/plugin-needs-box", description: "示例插件（演示缺少公共组件 409 自动确认）" },
        { full_name: "demo/zteplus-plugin-box", description: "ZTEPlus 公共运行组件（zteplus-box）" },
      ].filter((r) => !body.query || `${r.full_name} ${r.description}`.toLowerCase().includes(String(body.query).toLowerCase()));
      send(200, list);
      return true;
    }
    if (body.repo === "demo/plugin-needs-box" && !body.install) {
      send(200, {
        tag_name: "v1.4.0",
        assets: [
          { id: 901, name: "demo-needs-box-1.4.0-arm64.rpkg", size: 920_000, arch_match: true, fits_storage: true },
        ],
      });
      return true;
    }
    if (body.repo === "demo/zteplus-plugin-box" && !body.install) {
      send(200, {
        tag_name: "v2.0.0",
        assets: [
          { id: 902, name: "zteplus-box-2.0.0-arm64.rpkg", size: 4_320_000, arch_match: true, fits_storage: true },
        ],
      });
      return true;
    }
    if (body.repo === "demo/zteplus-plugin-box" && body.install) {
      state.depBoxUpgraded = true;
      send(200, { ok: true });
      return true;
    }
    if (body.repo === "demo/plugin-needs-box" && body.install) {
      if (!state.depBoxUpgraded) {
        send(409, {
          error: "runtime_outdated",
          reason: "outdated",
          message: "需要公共组件 zteplus-box >= 2.0.0（当前 1.2.0）",
          required_id: "zteplus-box",
          required_min_version: "2.0.0",
          installed_version: "1.2.0",
          required_repo: "demo/zteplus-plugin-box",
        });
        return true;
      }
      send(200, { ok: true });
      return true;
    }
  }

  return false;
}
