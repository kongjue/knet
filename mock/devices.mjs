// Stateful mock for device alias & icon PATCH writes.
// Mirrors internal/config.ValidDeviceIcon and internal/stewards.ValidateDevicePatch.
const VALID_ICONS = new Set([
  "",
  "phone",
  "laptop",
  "tablet",
  "tv",
  "gamepad",
  "nas",
  "speaker",
  "watch",
  "camera",
  "light",
  "printer",
  "smarthome",
  "iot",
  "router",
  "wired",
  "wifi",
]);

const MAC_RE = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;

/** @type {Map<string, { alias?: string; icon?: string; host?: string; adblock_bypass?: boolean; adblock_bypass_until?: number }>} */
const overrides = new Map();
let seededBypass = false;

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function seedBypassExamples(devices) {
  if (seededBypass || !Array.isArray(devices) || !devices.length) return;
  seededBypass = true;
  const eligible = devices.filter(
    (d) =>
      d &&
      d.mac &&
      !d.internal &&
      !d.is_mesh_node &&
      d.role !== "direct_clean" &&
      d.role !== "uu_coexist" &&
      !d.uu_coexist,
  );
  const hasPerm = eligible.some((d) => d.adblock_bypass && !d.adblock_bypass_until);
  const hasTemp = eligible.some((d) => d.adblock_bypass && d.adblock_bypass_until > nowSec());
  if (!hasTemp && eligible.length >= 2) {
    // Second device (e.g. Apple TV 4K): temporary 1-hour bypass (~52 min remaining)
    const mac = String(eligible[1].mac).toLowerCase();
    if (!overrides.has(mac)) {
      overrides.set(mac, { adblock_bypass: true, adblock_bypass_until: nowSec() + 52 * 60 });
    }
  }
  if (!hasPerm && eligible.length >= 1) {
    // Last device (e.g. PlayStation 5, or first fallback): permanent bypass
    const pick = eligible.length >= 3 ? eligible[eligible.length - 1] : eligible[0];
    const mac = String(pick.mac).toLowerCase();
    if (!overrides.has(mac)) {
      overrides.set(mac, { adblock_bypass: true, adblock_bypass_until: 0 });
    }
  }
}

export function applyDeviceOverrides(payload) {
  if (!payload || !Array.isArray(payload.devices)) return payload;
  seedBypassExamples(payload.devices);
  const now = nowSec();
  for (const dev of payload.devices) {
    const key = String(dev.mac || "").toLowerCase();
    const ov = overrides.get(key);
    if (ov) {
      if (ov.alias !== undefined) dev.alias = ov.alias;
      if (ov.icon !== undefined) dev.icon = ov.icon;
      if (ov.host !== undefined) dev.host = ov.host;
      if (ov.internet_paused !== undefined) dev.internet_paused = ov.internet_paused;
      if (ov.adblock_bypass !== undefined) {
        if (ov.adblock_bypass && ov.adblock_bypass_until && ov.adblock_bypass_until <= now) {
          ov.adblock_bypass = false;
          ov.adblock_bypass_until = 0;
        }
        dev.adblock_bypass = Boolean(ov.adblock_bypass);
        if (ov.adblock_bypass && ov.adblock_bypass_until && ov.adblock_bypass_until > now) {
          dev.adblock_bypass_until = ov.adblock_bypass_until;
        } else {
          delete dev.adblock_bypass_until;
        }
      }
    } else if (dev.adblock_bypass && dev.adblock_bypass_until && dev.adblock_bypass_until <= now) {
      dev.adblock_bypass = false;
      delete dev.adblock_bypass_until;
    }
  }
  return payload;
}

export function patchDeviceMock(rawMac, body, devices, send) {
  let mac = "";
  try {
    mac = decodeURIComponent(rawMac).trim().toLowerCase().replace(/-/g, ":");
  } catch {
    return send(400, { error: { code: "invalid_device", message: "invalid mac" } });
  }
  if (!MAC_RE.test(mac)) {
    return send(400, { error: { code: "invalid_device", message: "invalid mac" } });
  }

  const prev = overrides.get(mac) ?? {};
  const next = { ...prev };

  if (body && body.alias !== undefined) {
    const alias = String(body.alias).trim();
    if (alias === "__fail__") {
      return send(500, { error: { code: "write_failed", message: "模拟路由器写入失败" } });
    }
    if (Buffer.byteLength(alias, "utf8") > 64) {
      return send(400, { error: { code: "invalid_device", message: "alias too long" } });
    }
    next.alias = alias;
  }

  if (body && body.internet_paused !== undefined) next.internet_paused = Boolean(body.internet_paused);

  if (body && body.icon !== undefined) {
    const icon = String(body.icon).trim().toLowerCase();
    if (!VALID_ICONS.has(icon)) {
      return send(400, { error: { code: "invalid_device", message: "invalid device icon" } });
    }
    next.icon = icon;
  }

  if (body && body.host !== undefined) {
    const host = String(body.host).trim().toLowerCase();
    if (host && host !== "none" && (!MAC_RE.test(host) || host === mac)) {
      return send(400, { error: { code: "invalid_device", message: "所在主机无效" } });
    }
    next.host = host;
  }

  if (body && body.adblock_bypass !== undefined) {
    if (typeof body.adblock_bypass !== "boolean") {
      return send(400, { error: { code: "invalid_device", message: "invalid adblock_bypass" } });
    }
    if (!body.adblock_bypass) {
      next.adblock_bypass = false;
      next.adblock_bypass_until = 0;
    } else {
      const mins = body.adblock_bypass_minutes;
      if (mins !== undefined && mins !== null && mins !== 0) {
        const n = Number(mins);
        if (!Number.isFinite(n) || n <= 0 || n > 1440) {
          return send(400, { error: { code: "invalid_device", message: "invalid adblock_bypass_minutes" } });
        }
        next.adblock_bypass = true;
        next.adblock_bypass_until = nowSec() + Math.round(n) * 60;
      } else {
        next.adblock_bypass = true;
        next.adblock_bypass_until = 0;
      }
    }
  }

  overrides.set(mac, next);

  const existing = (devices ?? []).find((d) => String(d.mac || "").toLowerCase() === mac);
  const updated = existing ? { ...existing, ...next } : { mac, ...next };
  if (!updated.adblock_bypass || !updated.adblock_bypass_until) {
    delete updated.adblock_bypass_until;
  }
  return send(200, updated);
}
