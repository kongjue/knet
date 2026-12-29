// Serves the console's /api/v1 calls from the ZTEPlus daemon.
//
// Rules: every number shown comes from the router. A field the router does not
// report is left out, a request that fails stays failed, and a console feature
// without a counterpart answers 501.
import { tr } from "../i18n/index.ts";
import { getCapabilitiesSnapshot, isSupported, refreshCapabilitiesIfOlder } from "./capabilities.ts";
import { historyEntry, type HistoryPage } from "./historyEvents";
import { zteMessage, type ZteExtras, type ZteWan } from "./zteApi.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = Record<string, any>;

let installed = false;
let csrfToken = "";

const MBPS = 1e6;
const DUALWAN_TTL_MS = 30_000;
const SLOW_TTL_MS = 60_000;
const CAPS_TTL_MS = 30_000;

/** Endpoints the console may use in the daemon's own format. */
const NATIVE = [
  "capabilities", "console-ui",
  "dualwan/", "wol", "dhcp", "home-history", "rpkg", "adblock", "feeds/", "dns", "status", "devices", "system/", "telemetry/live", "ap-report", "metrics",
  "telemetry/history", "auth/state", "auth/session", "auth/password", "auth/logout-all", "recovery", "notifications",
  "lan-speed/", "speedtest/", "speed-history", "firewall", "floorplan",
  "diagnose", "device-policy",
  "sidestore", "ipv6", "vendors", "security", "ai",
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
const unsupported = () => json({ ok: false, error: tr("星云 MAX 没有此功能的接口") }, 501);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const mbps = (bps: unknown): number | undefined => {
  const n = num(bps);
  return n === undefined ? undefined : Math.round((n / MBPS) * 1000) / 1000;
};

class Upstream extends Error {
  readonly res: Response;
  constructor(res: Response) {
    super(`HTTP ${res.status}`);
    this.res = res;
  }
}

const nodeId = (n: Json) => String(n.mac || n.ip).toLowerCase();

function mapDevice(d: Json) {
  const wifi = d.connection_type === "wifi";
  const wired = d.connection_type === "wired";
  const bandText = String(d.wifi_band || "");
  const parent = String(d.mesh_parent_mac || "").toLowerCase();
  const signal = num(d.signal_dbm);
  return {
    mac: String(d.mac || "").toUpperCase(),
    ip: d.ip || "",
    hostname: d.hostname || "",
    alias: d.alias || d.mesh_name || undefined,
    icon: typeof d.icon === "string" && d.icon ? d.icon : undefined,
    host: typeof d.host === "string" && d.host ? d.host : undefined,
    vendor: d.vendor || "",
    online: Boolean(d.online),
    isMesh: Boolean(d.is_mesh_node),
    band: wired ? "wired" : wifi && bandText.startsWith("5") ? "5g" : wifi && bandText.startsWith("2") ? "2.4g" : undefined,
    wireless: wifi,
    uplinkNode: d.is_mesh_node ? undefined : parent || "router",
    signalDbm: signal !== undefined && signal < 0 ? signal : undefined,
    linkSpeedMbps: num(d.link_mbps) || undefined,
    // Counted by the access point the device is on, else an estimate.
    rxMbps: mbps(d.rate_source === "wifi" ? d.rx_bps : d.rx_bps_est),
    txMbps: mbps(d.rate_source === "wifi" ? d.tx_bps : d.tx_bps_est),
    uptimeSec: num(d.uptime_seconds) || undefined,
    conns: num(d.conn_count),
    paused: Boolean(d.internet_paused),
    pauseUntil: num(d.pause_until) || undefined,
    portLabel: d.port_label || "",
    ipv6: Array.isArray(d.ipv6) ? d.ipv6 : d.ipv6 ? [String(d.ipv6)] : [],
    dayDown: num(d.rx_bytes_est),
    dayUp: num(d.tx_bytes_est),
    totalRxGb: (num(d.rx_bytes_est) ?? 0) / 1073741824,
    totalTxGb: (num(d.tx_bytes_est) ?? 0) / 1073741824,
  };
}

export function installZteplusBridge(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const realFetch = window.fetch.bind(window);
  const cache = new Map<string, { at: number; data: unknown }>();

  async function refreshToken(): Promise<Response> {
    const res = await realFetch("/api/v1/auth/state", { credentials: "same-origin", cache: "no-store" });
    if (res.ok) {
      const data = (await res.clone().json().catch(() => null)) as Json | null;
      csrfToken = typeof data?.csrf_token === "string" ? data.csrf_token : "";
    }
    return res;
  }

  /** Forwards one request; a write rejected for a stale token is retried once. */
  async function send(url: string, init: RequestInit = {}): Promise<Response> {
    const method = (init.method || "GET").toUpperCase();
    const attempt = () => {
      const headers = new Headers(init.headers);
      if (method !== "GET") headers.set("X-CSRF-Token", csrfToken);
      return realFetch(url, { credentials: "same-origin", cache: "no-store", ...init, headers });
    };
    if (method !== "GET" && !csrfToken) await refreshToken();
    const res = await attempt();
    if (method === "GET" || res.status !== 403) return res;
    await refreshToken();
    return attempt();
  }

  async function get<T = Json>(path: string, signal?: AbortSignal | null): Promise<T> {
    const res = await send("/api/v1/" + path, { signal });
    if (!res.ok) throw new Upstream(res);
    return (await res.json()) as T;
  }

  /** Slow-changing extras. Missing ones must not take the main telemetry down. */
  async function optional<T = Json>(path: string, ttl: number): Promise<T | null> {
    const hit = cache.get(path);
    if (hit && Date.now() - hit.at < ttl) return hit.data as T | null;
    const data = await get<T>(path).catch(() => null);
    cache.set(path, { at: Date.now(), data });
    return data;
  }

  async function write(path: string, method: string, body: unknown): Promise<Json> {
    const res = await send("/api/v1/" + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Upstream(res);
    return (await res.json().catch(() => ({}))) as Json;
  }

  async function telemetry(url: URL, signal?: AbortSignal | null) {
    const history = url.searchParams.get("history") === "1";
    const caps = getCapabilitiesSnapshot();
    // Port links and the WAN2 role in capabilities were read once per page
    // visit; refresh them in the background so the next poll sees them.
    void refreshCapabilitiesIfOlder(CAPS_TTL_MS).catch(() => undefined);
    const dualWanAllowed = isSupported(caps, "dual_wan");
    const [status, deviceList, live, info, dw] = await Promise.all([
      get("status", signal),
      get("devices", signal),
      get(`telemetry/live?limit=${history ? 300 : 30}`, signal),
      optional("system/info", SLOW_TTL_MS),
      dualWanAllowed ? optional("dualwan/state", DUALWAN_TTL_MS) : Promise.resolve(null),
    ]);
    const samples: Json[] = Array.isArray(live.samples) ? live.samples : [];
    const last = samples[samples.length - 1];
    const at = last ? Date.parse(last.time) : Date.now();
    const wan: Json = status.wan ?? {};
    const interfaces: Json[] = Array.isArray(wan.interfaces) ? wan.interfaces : [];
    const wans: ZteWan[] = interfaces.map((w) => {
      const now = (last?.wans as Json[] | undefined)?.find((x) => x.id === w.id);
      return {
        id: w.id, label: w.label || String(w.id).toUpperCase(), iface: w.iface || "", proto: w.proto || "",
        up: Boolean(now?.up ?? w.up),
        state: typeof (now?.state ?? w.state) === "string" ? String(now?.state ?? w.state) : undefined,
        stateReason: typeof w.state_reason === "string" ? w.state_reason : undefined,
        families: Array.isArray(w.families) ? w.families.map(String) : undefined,
        rxBps: num(now?.rx_bps) ?? num(w.rx_bps) ?? 0, txBps: num(now?.tx_bps) ?? num(w.tx_bps) ?? 0,
        dailyRx: num(w.daily_rx_bytes) ?? 0, dailyTx: num(w.daily_tx_bytes) ?? 0,
      };
    });
    const nodes: Json[] = Array.isArray(status.mesh?.nodes) ? status.mesh.nodes : [];
    const nodeBySocket = new Map(nodes.filter((n) => /^eth\d$/.test(n.interface || "")).map((n) => [n.interface, nodeId(n)]));
    const devices = (Array.isArray(deviceList.devices) ? deviceList.devices : []).map((d: Json) => {
      const mapped = mapDevice(d);
      const node = nodeBySocket.get(d.interface);
      if (!node || mapped.uplinkNode !== "router") return mapped;
      // The router sees everything behind a sub-router as the cable to it, and
      // calls it wired. Only which sub-router it is behind is known.
      return { ...mapped, uplinkNode: node, band: mapped.band === "wired" ? undefined : mapped.band };
    });
    const lanPorts: Record<string, string> = {};
    for (const d of deviceList.devices ?? []) {
      if (/^eth\d$/.test(d.interface || "")) lanPorts[String(d.mac).toLowerCase()] = d.interface;
    }

    // Prefer device.ports[].role from /api/v1/capabilities; fall back to system/info + dualwan/state.
    const capPorts = caps.data?.device?.ports;
    const rawPorts: Array<{ name: string; role?: string; link_up?: boolean; max_speed_mbps?: number }> =
      Array.isArray(capPorts) && capPorts.length > 0
        ? capPorts
        : Array.isArray(info?.hardware?.ports)
          ? info!.hardware.ports
          : [];
    const hardware = dw?.sync?.manager?.Hardware;
    const fallbackWan2 = hardware?.Known && hardware.Enabled && hardware.Port ? `eth${hardware.Port}` : "";
    const ports = rawPorts.map((p) => {
      const isWan1 = p.role === "wan";
      const isWan2 = p.role === "wan2" || (!Array.isArray(capPorts) && p.name === fallbackWan2);
      const line = isWan1 ? wans[0] : isWan2 ? wans[1] : undefined;
      const node = nodes.find((n) => n.interface === p.name || n.port === p.name || n.uplink_port === p.name);
      const maxSpeed = num(p.max_speed_mbps);
      const upStatus = p.link_up ? (maxSpeed && maxSpeed < 2000 ? "up-1g" : "up-2.5g") : "down";
      return {
        id: p.name,
        wan: Boolean(line || isWan1 || isWan2),
        wanId: isWan1 ? (1 as const) : isWan2 ? (2 as const) : undefined,
        status: upStatus,
        speedMbps: num(node?.link_mbps) ?? (p.link_up && maxSpeed ? maxSpeed : 0),
        duplex: "--",
        crcErrors: undefined,
        ratesValid: Boolean(line),
        rxMbps: line ? mbps(line.rxBps) : undefined,
        txMbps: line ? mbps(line.txBps) : undefined,
      };
    });

    const memTotal = num(last?.mem_total_bytes);
    const memFree = num(last?.mem_available_bytes);
    const memUsed = memTotal !== undefined && memFree !== undefined ? memTotal - memFree : undefined;
    const adblock = status.adblock;
    const extras: ZteExtras = {
      version: status.version,
      wans,
      downMbps: mbps(last?.rx_bps ?? wan.rx_bps),
      upMbps: mbps(last?.tx_bps ?? wan.tx_bps),
      dualWan: wan.dual_wan
        ? {
            enabled: Boolean(wan.dual_wan.enabled), mode: wan.dual_wan.mode || "", ratio: wan.dual_wan.ratio || "",
            boundIps: wan.dual_wan.bound_ips ?? [],
          }
        : undefined,
      memUsedMb: memUsed === undefined ? undefined : Math.round(memUsed / 1048576),
      memTotalMb: memTotal === undefined ? undefined : Math.round(memTotal / 1048576),
      adblock: adblock
        ? {
            enabled: Boolean(adblock.enabled), paused: Boolean(adblock.paused), blocked: adblock.blocked_today ?? 0,
            allowed: adblock.allowed_today ?? 0, domains: adblock.blocklist_domains ?? 0,
          }
        : undefined,
      plugins: status.plugins ? { installed: status.plugins.installed ?? 0, running: status.plugins.running ?? 0 } : undefined,
      flash: status.storage ? { free: status.storage.plugin_free_bytes ?? 0, total: status.storage.plugin_total_bytes ?? 0 } : undefined,
      runtimeFree: num(status.storage?.runtime_free_bytes),
      alerts: (Array.isArray(status.alerts) ? status.alerts : []).map((a: Json) => ({
        id: String(a.id), level: String(a.level), message: String(a.message), time: String(a.time),
        code: a.code ? String(a.code) : undefined, kind: a.kind ? String(a.kind) : undefined,
        object: a.object ? String(a.object) : undefined, recovers: a.recovers ? String(a.recovers) : undefined,
      })),
      activeAlerts: Array.isArray(status.active_alerts)
        ? status.active_alerts.map((a: Json) => ({
            code: String(a.code ?? ""), kind: String(a.kind || a.code || ""), object: a.object ? String(a.object) : undefined,
            level: String(a.level ?? "warn"), message: String(a.message ?? ""), forS: num(a.for_s), event: Boolean(a.event),
          }))
        : status.active_alerts === undefined && Array.isArray(status.alerts) ? undefined : null,
    };

    return {
      mode: "live",
      timestamp: at,
      zte: extras,
      traffic24h: num(wan.daily_rx_bytes) === undefined ? undefined : { total: wan.daily_rx_bytes + (wan.daily_tx_bytes ?? 0), proxy: 0 },
      wanRates: samples.map((s) => ({ at: Date.parse(s.time), down: (s.rx_bps ?? 0) / 8, up: (s.tx_bps ?? 0) / 8 })),
      apNodes: nodes.map((n) => ({
        id: nodeId(n),
        name: n.name || n.model || n.ip,
        model: n.model || "",
        ip: n.ip || "",
        mac: String(n.mac || "").toUpperCase(),
        backhaul: n.backhaul === "wired" ? tr("有线回程") : n.backhaul === "wifi" || n.backhaul === "wireless" ? tr("无线回程") : "",
        backhaulSpeedMbps: num(n.link_mbps),
        online: n.online !== false,
      })),
      system: {
        host: status.model || "",
        osVersion: `${tr("基座")} ${caps.data?.base?.product_version || status.product_version || caps.data?.base?.version || status.version || ""}`.trim(),
        kernelVersion: String(status.kernel || "").replace(/^Linux\s+/i, ""),
        cpuPct: num(last?.cpu_percent),
        memUsedGb: memUsed === undefined ? undefined : memUsed / 1073741824,
        memTotalGb: memTotal === undefined ? undefined : memTotal / 1073741824,
        uptimeSec: num(status.host_uptime_seconds) || undefined,
        wanProto: wans[0]?.proto?.toLowerCase(),
        wanOnline: wans.length > 0 ? wans.some((w) => w.up) : false,
        conntrackCount: num(last?.conntrack_entries) ?? num(wan.conntrack_entries),
        fan: { available: false },
        hardwareIo: { usb2Slots: [], usb3Slots: [], usbDevices: [], hdmi: "unknown", dp: "unknown", console: "", lanPorts },
      },
      ports,
      clients: devices,
      docker: [],
      disks: [],
    };
  }

  /** Per-device totals. The daemon shares out each WAN's traffic since midnight; it does not meter devices. */
  async function deviceTotals(signal?: AbortSignal | null) {
    const { devices } = await get<{ devices?: Json[] }>("devices", signal);
    const topClients = (devices ?? []).map(mapDevice).map((d) => ({
      key: d.ip || d.mac, mac: d.mac, label: d.alias || d.hostname, down: d.dayDown ?? 0, up: d.dayUp ?? 0,
      total: (d.dayDown ?? 0) + (d.dayUp ?? 0), conns: d.conns ?? 0, isProxy: false,
    }));
    return { ok: true, window: "24h", topClients };
  }

  async function controlStatus(signal?: AbortSignal | null) {
    const { devices } = await get<{ devices?: Json[] }>("devices", signal);
    const now = Date.now() / 1000;
    return {
      available: true,
      armed: true,
      devices: (devices ?? []).map(mapDevice).filter((d) => d.paused).map((d) => ({
        mac: d.mac, name: d.alias || d.hostname || d.ip || d.mac, ip: d.ip, mode: "pause",
        remainingSec: d.pauseUntil ? Math.max(1, Math.round(d.pauseUntil - now)) : undefined,
      })),
      newDevices: [],
      roles: {},
      operator: {},
    };
  }

  const PAUSE_MINUTES: Record<string, number | undefined> = { "15m": 15, "1h": 60 };

  async function handle(path: string, method: string, url: URL, body: Json, signal?: AbortSignal | null): Promise<Response | null> {
    const key = `${method} ${path}`;
    switch (key) {
      case "GET auth/status": {
        const res = await refreshToken();
        if (!res.ok) return res;
        const st = (await res.json()) as Json;
        return json({ enabled: true, authenticated: Boolean(st.authenticated), setupRequired: Boolean(st.setup_required) });
      }
      case "POST auth/login": {
        const res = await realFetch("/api/v1/auth/login", {
          method, credentials: "same-origin", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: body.password || "", remember: "30d" }),
        });
        const data = (await res.json().catch(() => null)) as Json | null;
        if (!res.ok) return json({ ok: false, error: res.status === 401 ? tr("面板密码不对，请重试（不是路由器后台密码）") : zteMessage(data) || `HTTP ${res.status}` }, res.status);
        if (typeof data?.csrf_token === "string") csrfToken = data.csrf_token;
        else await refreshToken();
        return json({ ok: true, authenticated: true });
      }
      case "POST auth/logout": {
        const res = await send("/api/v1/auth/logout", { method });
        csrfToken = "";
        return res;
      }
      case "GET telemetry":
        return json(await telemetry(url, signal));
      case "GET analytics/traffic":
        return url.searchParams.get("window") === "24h" ? json(await deviceTotals(signal)) : unsupported();
      case "GET timeline": {
        const page = await get<HistoryPage>(`home-history${url.search}`, signal);
        return json({ ok: true, entries: page.events.map(historyEntry), next: page.next, recordedSince: page.since });
      }
      case "POST clients/alias":
        await write(`devices/${encodeURIComponent(body.mac)}`, "PATCH", { alias: String(body.alias ?? "") });
        return json({ ok: true });
      case "GET control/status":
        return json(await controlStatus(signal));
      case "POST control/prepare":
        return body.action === "pause" || body.action === "clear" ? json({ ticket: "local" }) : unsupported();
      case "POST control/clear":
        for (const d of (await controlStatus(signal)).devices) {
          await write(`devices/${encodeURIComponent(d.mac)}`, "PATCH", { internet_paused: false });
        }
        return json({ status: await controlStatus(signal) });
      case "POST control/device": {
        if (body.action !== "pause" && body.action !== "release") return unsupported();
        const paused = body.action === "pause";
        const minutes = paused ? PAUSE_MINUTES[body.duration] : undefined;
        await write(`devices/${encodeURIComponent(body.mac)}`, "PATCH", {
          internet_paused: paused,
          ...(minutes ? { pause_minutes: minutes } : {}),
        });
        return json({ status: await controlStatus(signal) });
      }
    }
    return NATIVE.some((p) => path === p || path.startsWith(p.endsWith("/") ? p : p + "/") || path.startsWith(p + "-")) ? null : unsupported();
  }

  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init);
    const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    let body: Json = {};
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body) ?? {};
      } catch {
        /* not JSON: forwarded unchanged below */
      }
    }
    try {
      const path = url.pathname.replace(/^\/api\/v1\//, "");
      const res = await handle(path, method, url, body, init?.signal);
      return res ?? (await send(url.pathname + url.search, init));
    } catch (err) {
      if (!(err instanceof Upstream)) throw err;
      const data = await err.res.clone().json().catch(() => null);
      return json({ ok: false, error: zteMessage(data) || err.message }, err.res.status);
    }
  };
}
