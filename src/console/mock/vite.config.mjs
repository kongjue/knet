// Dev server on recorded data: FIXTURES=<api.json> pnpm exec vite --config mock/vite.config.mjs
// Supported writes only change memory. Nothing here reaches a router.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { dnsMock } from "./dns.mjs";
import { item as proxyItem, proxyMock } from "./proxy.mjs";
import { applyRpkgMock, builtinMock, rpkgMockAction, rpkgMockScene } from "./builtin.mjs";
import { diagnoseMock } from "./diagnose.mjs";
import { alertsMock } from "./alerts.mjs";
import { policyMock } from "./policy.mjs";
import { applyDeviceOverrides, patchDeviceMock } from "./devices.mjs";
import { applyUpdateRpkgOverlay, handleUpdateMock } from "./update.mjs";
import { adaptPayloadForScenario, handleCapabilitiesMock } from "./capabilities.mjs";

const file = process.env.FIXTURES;
const data = () => JSON.parse(readFileSync(file, "utf8"));
const wave = (i, n, k) => Math.max(0, Math.sin((i / n) * 6.3 + k) * 0.5 + 0.6);

// Four days of made-up events for the devices of the recording.
function homeHistory(d, now, query) {
  const devices = (d.devices?.devices ?? []).filter((x) => !x.is_mesh_node && !x.internal);
  const aps = (d.status?.mesh?.nodes ?? []).slice(0, 2).map((n) => ({ ap: n.mac.toLowerCase(), ap_name: n.name }));
  const start = now - 4 * 86_400_000;
  const events = [];
  const add = (ts, e) => events.push({ id: `m${events.length}`, ts, ...e });
  for (let i = 0; i < 160 && devices.length && aps.length; i++) {
    const x = devices[(i * 5) % devices.length];
    const at = aps[i % aps.length], other = aps[(i + 1) % aps.length];
    const wifi = i % 5 !== 0;
    const base = { mac: x.mac, name: x.alias || x.hostname || x.ip, ip: x.ip, ...(wifi ? { ...at, ssid: i % 2 ? "Home_5G" : "Home", band: i % 2 ? "5G" : "2.4G", signal: -42 - (i * 7) % 38 } : { ap: "router", ap_name: "主路由", band: "wired" }) };
    const ts = start + i * 2_140_000 + (i % 7) * 90_000;
    if (i % 4 === 3 && wifi) add(ts, { ...base, kind: "roam", from: other.ap_name, to: at.ap_name });
    else if (i % 31 === 6) add(ts, { ...base, kind: "ip_change", from: "192.0.2.40", to: base.ip });
    else add(ts, { ...base, kind: i % 2 ? "online" : "offline", ...(i % 2 ? {} : { dur: 600 + (i * 977) % 40_000 }) });
  }
  const h = (n) => now - n * 3_600_000;
  add(h(3), { kind: "wan_up", line: "wan1", dur: 190 });
  add(h(3) - 190_000, { kind: "wan_down", line: "wan1" });
  add(h(29), { kind: "wan_ip", line: "wan2", from: "198.51.100.7", to: "198.51.100.90" });
  add(h(30), { kind: "ap_online", ...aps[0], dur: 140 });
  add(h(30) - 140_000, { kind: "ap_offline", ...aps[0] });
  add(h(5), { kind: "op", op: "exit_rules" });
  add(h(6), { kind: "op", op: "device_pause", mac: devices[1]?.mac, name: devices[1]?.hostname || devices[1]?.ip });
  add(h(50), { kind: "op", op: "plugin.start", result: "failed" });
  add(h(52), { kind: "boot" });
  const [since, until, limit] = [Number(query.get("since")) || 0, Number(query.get("until")) || now, Number(query.get("limit")) || 500];
  const mac = (query.get("mac") ?? "").toLowerCase();
  const hits = events.filter((e) => e.ts >= since && e.ts <= until && (!mac || e.mac?.toLowerCase() === mac)).sort((a, b) => b.ts - a.ts);
  return { events: hits.slice(0, limit), next: hits.length > limit ? hits[limit - 1].ts - 1 : 0, since: start };
}

// Made-up DNS archive of one device: slots of 10 minutes (1h, 6h) or an hour (24h, 7d), newest first.
const HOSTS = ["www.apple.com", "gateway.icloud.com", "api.openai.com", "github.com", "v.qq.com", "ads.example.com", "weixin.qq.com",
  "nas.example.net", "www.bilibili.com", "www.google.com", "www.youtube.com", "cdn.example.org", "api.example.com", "time.example.net"];
function deviceDomains(now, win) {
  const [secs, n] = { "1h": [600, 6], "6h": [600, 36], "24h": [3600, 24], "7d": [3600, 168] }[win] ?? [600, 6];
  const top = Math.floor(now / (secs * 1000)) * secs * 1000;
  const total = new Map();
  const slots = [];
  for (let i = 0; i < n; i++) {
    if (i % 5 === 3) continue;
    const at = top - i * secs * 1000;
    const domains = HOSTS.filter((_, k) => (i + k) % 3 !== 1).slice(0, 4 + (i % 6)).map((h, k) => {
      const blocked = h.startsWith("ads.");
      const c = 1 + ((i * 7 + k * 13) % (secs === 600 ? 18 : 90));
      return { h, n: c, b: blocked ? c : 0, last: at + Math.min(secs * 1000 - 1000, (k + 1) * 37_000) };
    });
    for (const x of domains) {
      const t = total.get(x.h) ?? { h: x.h, n: 0, b: 0, last: 0 };
      t.n += x.n; t.b += x.b; t.last = Math.max(t.last, x.last);
      total.set(x.h, t);
    }
    slots.push({ at, secs, queries: domains.reduce((s, x) => s + x.n, 0) + (i % 4), blocked: domains.reduce((s, x) => s + x.b, 0), more: i % 4, domains });
  }
  const list = [...total.values()].sort((a, b) => b.n - a.n);
  return { since: now - 3 * 86_400_000, days: 7, count: list.length, queries: slots.reduce((s, x) => s + x.queries, 0),
    blocked: slots.reduce((s, x) => s + x.blocked, 0), slots, domains: list };
}

function deviceConnections() {
  const rows = [
    { proto: "tcp", state: "ESTABLISHED", ip: "203.0.113.9", port: 443, host: "www.apple.com", line: "wan1", count: 3 },
    { proto: "tcp", state: "ESTABLISHED", ip: "203.0.113.24", port: 443, host: "api.openai.com", line: "wan2", count: 2 },
    { proto: "udp", state: "", ip: "198.51.100.53", port: 443, host: "www.youtube.com", line: "wan2", count: 1 },
    { proto: "tcp", state: "TIME_WAIT", ip: "203.0.113.77", port: 80, line: "wan1", count: 4 },
    { proto: "tcp", state: "ESTABLISHED", ip: "192.0.2.20", port: 5000, host: "nas.example.net", count: 1 },
    { proto: "udp", state: "", ip: "198.51.100.123", port: 123, count: 1 },
  ];
  return { total: rows.reduce((s, r) => s + r.count, 0), connections: rows };
}

// Both sub-routers on air, a few clients on Wi-Fi, a day of five-minute radio samples.
const MESH_RADIOS = [
  [{ iface: "wlan0", band: "2.4G", channel: 9, width_mhz: 40 }, { iface: "wlan4", band: "5G", channel: 44, width_mhz: 160 }],
  [{ iface: "wlan0", band: "2.4G", channel: 6, width_mhz: 20 }, { iface: "wlan4", band: "5G", channel: 149, width_mhz: 80 }],
];
function meshNodes(d) {
  return (d.status?.mesh?.nodes ?? []).slice(0, 2);
}
function wifiDevices(d) {
  const nodes = meshNodes(d);
  const list = structuredClone(d.devices);
  let k = 0;
  for (const x of list?.devices ?? []) {
    if (x.is_mesh_node || !x.online || x.connection_type !== "wired" || x.interface !== "eth4" || !nodes.length) continue;
    if (k++ % 3 === 2) continue;
    const five = k % 2 === 0;
    Object.assign(x, {
      connection_type: "wifi", wifi_band: five ? "5G" : "2.4G", mesh_parent_mac: nodes[Math.floor(k / 2) % nodes.length].mac,
      signal_dbm: -44 - ((k * 9) % 36), link_mbps: five ? [2882, 1201, 866, 573][k % 4] : [286, 144, 72][k % 3],
    });
  }
  return list;
}
function apReport(d, now) {
  const nodes = meshNodes(d);
  const devs = wifiDevices(d).devices ?? [];
  const on = (mac, band) => devs.filter((x) => x.mesh_parent_mac === mac && x.wifi_band === band);
  const aps = nodes.map((n, i) => ({
    mac: n.mac, ip: n.ip, at: new Date(now - 20_000).toISOString(),
    radios: MESH_RADIOS[i].map((r) => ({ ...r, client_count: on(n.mac, r.band).length })),
    ssids: [{ iface: "wlan0", ssid: "Home", band: "2.4G" }, { iface: "wlan4", ssid: "Home_5G", band: "5G" }],
    stations: on(n.mac, "5G").length + on(n.mac, "2.4G").length,
  }));
  const history = Array.from({ length: 288 }, (_, i) => ({
    at: now - (287 - i) * 300_000,
    radios: nodes.flatMap((n, k) => ["5G", "2.4G"].map((band, b) => {
      const clients = Math.round(wave(i, 288, k + b) * (b ? 4 : 6));
      return { mac: n.mac, band, clients, ...(clients ? { signal: Math.round(-50 - wave(i, 288, k * 2 + b + 1) * 16) } : {}) };
    })),
  }));
  return { aps, history };
}

function answer(path, query) {
  const d = data();
  const now = Date.now();
  if (path === "metrics") {
    const m = structuredClone(d.metrics);
    if (query.get("history")) {
      m.since = new Date(now - 86_400_000).toISOString();
      m.temps = Array.from({ length: 288 }, (_, i) => ({ at: new Date(now - (288 - i) * 300_000).toISOString(), c: Math.round(68 + wave(i, 288, 1) * 7) }));
      m.ports.forEach((p, k) => {
        p.history = Array.from({ length: 288 }, (_, i) => ({
          at: new Date(now - (288 - i) * 300_000).toISOString(),
          rx_bps: Math.round(wave(i, 288, k) * 9e6), tx_bps: Math.round(wave(i, 288, k + 1) * 4e7),
        }));
      });
    }
    m.lines.forEach((l) => {
      (l.probes ?? []).forEach((p) => { if (p.id === "google" || p.id === "github") Object.assign(p, { via: "日本 东京 01", latency_ms: p.id === "google" ? 372 : 618, lost: false }); });
      l.slots = Array.from({ length: 24 }, (_, i) => ({
        at: new Date(Math.floor(now / 3_600_000 - 23 + i) * 3_600_000).toISOString(),
        samples: i < 5 ? 0 : 60, offline: l.id === "wan2" && i === 7 ? 4 : i === 15 ? 1 : 0, peak_ms: 12 + ((i * 7) % 30),
      }));
    });
    return m;
  }
  if (/^metrics\/device\/[^/]+\/domains$/.test(path)) return deviceDomains(now, query.get("window") ?? "1h");
  if (/^metrics\/device\/[^/]+\/connections$/.test(path)) return deviceConnections();
  if (/^metrics\/device\/[^/]+\/ping$/.test(path)) return { ms: 2 + Math.random() * 3, lost: false };
  if (path.startsWith("metrics/device/")) {
    const [step, n, known] = { "6h": [60, 360, 300], "24h": [300, 288, 150] }[query.get("window")] ?? [10, 360, 200];
    const series = (k, max) => Array.from({ length: n }, (_, i) => (i < n - known ? -1 : Math.round(wave(i, n, k) * max * (1 + Math.sin(i * 1.7)) / 2)));
    return { end: new Date(now).toISOString(), step_s: step, down_bps: series(0, 6e6), up_bps: series(2, 9e5) };
  }
  if (path === "dhcp") {
    const list = (d.devices?.devices ?? []).filter((x) => x.ip && !x.internal);
    return {
      pools: [{ start: "192.0.2.2", end: "192.0.2.254", lease_s: 86400 }],
      leases: list.slice(0, 14).map((x, i) => ({ mac: x.mac.toLowerCase(), ip: x.ip, name: x.hostname, port: "LAN" + (1 + (i % 4)), expires: now + (i + 1) * 3_000_000 })),
      statics: list.slice(0, 5).map((x, i) => ({ mac: x.mac.toLowerCase(), ip: x.ip, name: "Device " + (i + 1), enabled: true })),
    };
  }
  if (/^rpkg\/[^/]+\/logs$/.test(path)) {
    const t = (m) => new Date(now - m * 60_000).toISOString().replace("T", " ").slice(0, 19);
    return { logs: [`${t(600)} 启动完成`, `${t(420)} 检查更新：已是最新`, `${t(65)} 同步记录：没有变化`, `${t(5)} 同步记录：没有变化`].join("\n") };
  }
  if (/^rpkg\/[^/]+\/config$/.test(path)) return { config_files: { "config.json": '{\n  "interval": 300,\n  "log_level": "info"\n}\n' } };
  if (path === "system/snapshots") {
    const day = 86_400_000;
    return { max_count: 10, snapshots: [
      { id: "s3", name: "", source: "manual", pinned: false, created_at: new Date(now - 2 * 3_600_000).toISOString(), size_bytes: 18_432 },
      { id: "s2", name: "改 DNS 之前", source: "ai", pinned: true, created_at: new Date(now - 3 * day).toISOString(), size_bytes: 17_920 },
      { id: "s1", name: "", source: "auto", pinned: false, created_at: new Date(now - 9 * day).toISOString(), size_bytes: 16_384 },
    ] };
  }
  if (path === "firewall" && d.firewall?.forwards && !d.firewall.forwards.rules?.length) {
    const f = structuredClone(d.firewall);
    const rule = (row, Alias, Protocol, ExternPort, InternalClient, InternalPort, Enable, end = "0") =>
      ({ row, fields: { ViewName: `pf${row}`, Alias, Protocol, ExternPort, ExternPortEndRange: end, InternalClient, InternalPort, InternalPortEndRange: end, Enable } });
    f.forwards.rules = [rule(1, "NAS 网页", "TCP", "8443", "192.0.2.20", "443", "1"), rule(2, "游戏机", "BOTH", "30000", "192.0.2.31", "30000", "0", "30010")];
    return f;
  }
  if (path === "home-history") return homeHistory(d, now, query);
  if (path === "ap-report") return apReport(d, now);
  if (path === "devices") return applyDeviceOverrides(wifiDevices(d));
  return d[path];
}

const mock = {
  name: "recorded-api",
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const url = new URL(req.url, "http://mock");
      if (!url.pathname.startsWith("/api/v1/")) return next();
      const path = url.pathname.slice(8).replace(/\/$/, "");
      const send = (code, body) => {
        res.statusCode = code;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(body));
      };
      if (path === "telemetry/stream") {
        res.setHeader("content-type", "text/event-stream");
        const push = () => res.write(`event: sample\ndata: ${JSON.stringify(data()["telemetry/live"])}\n\n`);
        push();
        const t = setInterval(push, 2000);
        return req.on("close", () => clearInterval(t));
      }
      const input = async () => {
        if (req._cachedMockBody !== undefined) return req._cachedMockBody;
        let raw = "";
        for await (const part of req) raw += part;
        const parsed = raw ? JSON.parse(raw) : {};
        req._cachedMockBody = parsed;
        return parsed;
      };
      if (await handleCapabilitiesMock(path, req, url.searchParams, input, send)) return;
      if (path === "notifications" || path === "notifications/test") return alertsMock(path, req, input, send, data);
      if (/^device-policy(\/|$)/.test(path)) return policyMock(path, req.method, url.searchParams, input, data()).then((b) => send(200, b), (e) => send(e.status ?? 400, { error: e.error ?? "mock_error", message: e.message }));
      if (req.method === "PATCH" && /^devices\/[^/]+$/.test(path)) {
        req.setEncoding("utf8");
        return patchDeviceMock(path.slice(8), await input(), applyDeviceOverrides(wifiDevices(data())).devices, send);
      }
      if (path === "diagnose") return diagnoseMock(req, res, input, send, wifiDevices(data()).devices);
      if (/^(adblock|dns|feeds)(\/|$)/.test(path) || (req.method === "GET" && path === "status")) {
        try {
          req.setEncoding("utf8");
          const result = dnsMock(path, req.method, url.searchParams, await input(), data());
          return send(200, path === "status" ? adaptPayloadForScenario("status", result) : result);
        } catch (err) {
          return send(400, { error: { code: "invalid_request", message: err.message } });
        }
      }
      if (/^(sidestore|wol|ipv6|ai|vendors|security)(\/|$)/.test(path) || ["system/ha-token", "ha/token", "system/doctor"].includes(path)) {
        try {
          req.setEncoding("utf8");
          const body = await builtinMock(path, req.method, req.method === "GET" ? {} : await input(), data());
          if (body !== undefined) return send(200, body);
        } catch (err) {
          return send(err.status ?? 400, { error: { code: "mock_error", message: err.message } });
        }
      }
      const extra = file && join(dirname(file), `${path.replaceAll("/", "_")}.json`);
      if (req.method === "GET" && extra && existsSync(extra)) return send(200, JSON.parse(readFileSync(extra, "utf8")));
      if (req.method === "PUT" && path === "rpkg/zteclash/config") {
        Object.assign(proxyItem.network_config, (await input()).network);
        return send(200, proxyItem);
      }
      if (path.startsWith("rpkg-ui/zteclash/api/")) {
        const body = proxyMock(path.slice(21), req.method, url.searchParams, (data().devices?.devices ?? []).filter((x) => /iphone|apple tv/i.test(x.alias || x.hostname || "")), req.method === "POST" ? await input() : {});
        return body === undefined ? send(503, { error: "mock_read_only", message: "测试环境只读" }) : send(200, body);
      }
      if (req.method === "POST" && path === "rpkg/mock-scene") return send(200, rpkgMockScene(await input()));
      if (await handleUpdateMock(path, req, res, input, send)) return;
      const rpkgAct = req.method === "POST" ? /^rpkg\/([^/]+)\/(start|stop|restart)$/.exec(path) : null;
      if (rpkgAct) return send(200, rpkgMockAction(decodeURIComponent(rpkgAct[1]), rpkgAct[2]));
      if (req.method === "GET" && path === "rpkg") {
        return send(200, applyUpdateRpkgOverlay(applyRpkgMock(data().rpkg, proxyItem)));
      }
      if (req.method !== "GET") return send(503, { error: "mock_read_only", message: "测试环境只读" });
      const body = adaptPayloadForScenario(path, answer(path, url.searchParams));
      return body === undefined ? send(404, { error: "not_recorded" }) : send(200, body);
    });
  },
};

export default defineConfig({
  root: join(import.meta.dirname, ".."),
  cacheDir: "node_modules/.vite-mock",
  plugins: [mock, react(), tailwindcss()],
  server: { host: "127.0.0.1", port: 5180, strictPort: true },
});
