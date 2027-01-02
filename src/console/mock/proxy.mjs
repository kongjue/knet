// Made-up answers of the ZTEClash plugin, see docs in src/features/proxy/api.ts.
const NODES = [["日本东京｜01", 372], ["日本东京｜02", 418], ["新加坡｜01", 512], ["美国硅谷｜01", 1260], ["香港｜01", -1]];
let NODES_NOW = NODES;
const names = NODES.map(([n]) => n);
const HOSTS = [["rr3.googlevideo.com", 0], ["github.com", 3], ["www.youtube.com", 0], ["api.openai.com", 3], ["www.google.com", 0], ["registry.npmjs.org", 3], ["imap.gmail.com", 0],
  ["web.telegram.org", 2], ["www.netflix.com", 2], ["api.nintendo.com", 1], ["objects.githubusercontent.com", 3], ["cdn.example.org", 0], ["www.icloud.com", -1], ["store.example.com", -1]];
// RuleConfig of plugins/zteclash/src/config.rs, only in the full status.
const RULES_CONFIG = { preset: "community", builtin_proxy_list: true, direct_games: false, proxy_telegram_ip: true, app_groups: { ai: "美国硅谷｜01", media: "PROXY", games: "DIRECT" },
  extra_proxy: ["example-proxy.com", "openai.com"], extra_direct: ["example-direct.cn"], custom_rules: [], providers: [] };
const RULES = ["GEOSITE,proxy", "应用分组:ai", "应用分组:media", "GEOSITE,cn", "GEOIP,TELEGRAM"];
export const item = {
  id: "zteclash", manifest: { id: "zteclash", name: "ZTEClash", version: "1.0.5", revision: 17, kind: "service", arch: "arm64", description: "透明代理与智能分流" },
  state: "running", running: true, autostart: true, rss_bytes: 5_200_000, disk_bytes: 2_160_000, etag: "mock",
  network_config: { dns_scope: "devices", redirect_scope: "devices", devices: ["02:00:00:00:00:1d", "02:00:00:00:00:22"] },
  network_status: { dns_active: true, dns_answered: 470, dns_fallback: 0, redirect_active: true, ipv6_nat: false },
};
const state = { interval: 12, geo: { source: "builtin", updated_at: 0, checked_at: 0, auto: true, until: 0 }, enabled: true, mode: "rule", picked: "⚡ 当前订阅优选", closed: new Set() };
const status = () => { const names = NODES_NOW.map(([n]) => n); return {
  enabled: state.enabled, mode: state.mode, active_exit: state.mode === "direct" ? "DIRECT" : names.includes(state.picked) ? state.picked : names[0], upstream_dns: "127.0.0.1:37019", dns: { fake_ip: true, filter_ipv6: true }, rules: { preset: "community" },
  groups: [
    { name: "PROXY", type: "select", now: state.picked, all: ["⚡ 当前订阅优选", "AUTO", "FALLBACK", ...names, "DIRECT"] },
    { name: "⚡ 当前订阅优选", type: "url-test", now: names[0], all: names },
    { name: "AUTO", type: "url-test", now: names[0], all: names },
    { name: "FALLBACK", type: "fallback", now: names[0], all: names },
  ],
  nodes: NODES_NOW.map(([name, latency]) => ({ name, latency })),
  sources: [{ id: "src1", title: "示例订阅", node_count: names.length, active: true, has_url: true, interval_hours: state.interval, updated_at: Math.floor(Date.now() / 1000) - 7200 }],
}; };
const row = ([h, n], i, scale) => {
  const node = n < 0 ? "DIRECT" : names[n];
  const down = Math.round((9e8 / (i + 1.4)) * scale), up = Math.round(down / (6 + i));
  return { h, node, rule: n < 0 ? "GEOSITE,cn" : RULES[i % 3], up, down, n: Math.round((900 / (i + 1)) * scale) + 1, last: Date.now() - i * 95_000 };
};
function stats(win) {
  const hours = { "1h": 1, "6h": 6, "24h": 24, "7d": 168, "30d": 720, "90d": 2160 }[win] ?? 24, scale = hours / 24;
  const hosts = HOSTS.map((x, i) => row(x, i, scale));
  const by = (key, label) => Object.values(hosts.reduce((m, h) => { const k = key(h); const o = (m[k] ??= { [label]: k, up: 0, down: 0, n: 0 }); o.up += h.up; o.down += h.down; o.n += h.n; return m; }, {})).sort((a, b) => b.down + b.up - a.down - a.up);
  const sum = (k) => hosts.reduce((s, h) => s + h[k], 0);
  const step = hours <= 6 ? 600 : 3600, now = Date.now(), wave = (i, k) => Math.max(0, Math.sin(i / 7 + k) * 0.5 + 0.55 + Math.sin(i * 1.7 + k) * 0.25);
  return {
    since: now - 5 * 86_400_000, window: win, up: sum("up"), down: sum("down"), conns: sum("n"), more: 0, hosts,
    nodes: by((h) => h.node, "name"), rules: by((h) => h.rule, "name"),
    clients: [["192.0.2.29", 0.7], ["192.0.2.34", 0.3]].map(([ip, k]) => ({ ip, up: Math.round(sum("up") * k), down: Math.round(sum("down") * k), n: Math.round(sum("n") * k) })),
    series: Array.from({ length: (hours * 3600) / step }, (_, i, a = (hours * 3600) / step) => ({ at: (Math.floor(now / step / 1000) - a + 1 + i) * step * 1000, up: Math.round(wave(i, 1) * 4e6), down: Math.round(wave(i, 2) * 4e7) })),
    rate: Array.from({ length: 240 }, (_, i) => ({ at: now - (239 - i) * 15_000, up: Math.round(wave(i, 1) * 9e5), down: Math.round(wave(i, 3) * 7e6) })),
  };
}
function metrics(devices) {
  const grow = (Date.now() / 1000) % 3600; // counters keep growing, so the page can compute speeds
  const ips = devices.slice(0, 2).map((d) => d.ip);
  return {
    active: 11, rss: 5_200_000, up_total: 6.1e8, down_total: 5.4e9, dns_proxy: 261, dns_direct: 220, dns_failures: 1,
    history: Array.from({ length: 150 }, (_, i) => ({ up: Math.round((Math.sin(i / 9) * 0.5 + 0.6) * 6e5), down: Math.round((Math.sin(i / 6 + 2) * 0.5 + 0.6) * 5e6) })),
    latencies: Object.fromEntries(NODES_NOW),
    connections: HOSTS.slice(0, 11).map(([host, n], i) => ({ id: 100 - i, client: ips[i % 2] ?? "192.0.2.29", host, port: i === 6 ? 993 : 443, node: n < 0 ? "DIRECT" : names[n],
      rule: (n < 0 ? "GEOSITE,cn → DIRECT" : `${RULES[i % 3]} → PROXY → ⚡ 当前订阅优选 → ${names[n]}`), via: "redirect", up: Math.round(4e4 * (i + 1) + grow * 900 * (11 - i)), down: Math.round(9e7 / (i + 1) + grow * 9e3 * (11 - i) * (i % 3 + 1)), age: 12 + i * 47 + Math.floor(grow % 900) })).filter((c) => !state.closed.has(c.id)),
  };
}
/** Answers rpkg-ui/zteclash/api/*, or undefined. */
export function proxyMock(path, method, query, devices, body = {}) {
  if (path === "status") return query.get("view") === "console" ? status() : { ...status(), version: "1.0.5", default_group: "PROXY", rules: RULES_CONFIG };
  if (path.startsWith("rules/geo")) {
    const now = Math.floor(Date.now() / 1000), geo = state.geo;
    if (geo.until && now >= geo.until) Object.assign(geo, { until: 0, source: "cloud", updated_at: now, checked_at: now });
    if (path.endsWith("/update")) geo.until = now + 4;
    if (path.endsWith("/auto")) geo.auto = body.enabled;
    if (path.endsWith("/reset")) Object.assign(geo, { source: "builtin", updated_at: 0, checked_at: 0, auto: false });
    return { date: "2026-12-24T10:59:54Z", sets: { cn: { count: 108733 }, proxy: { count: 5017 } }, error: "", ...geo, updating: !!geo.until };
  }
  if (path === "metrics") return metrics(devices);
  if (path === "stats") { const s = stats(query.get("window") ?? "24h"); s.clients.forEach((c, i) => { c.ip = devices[i]?.ip ?? c.ip; }); return s; }
  if (path === "events") return { detail_remaining: 0, events: [{ id: 1, ts: Math.floor(Date.now() / 1000) - 900, level: "切换", stage: "策略组测速", message: `AUTO → ${names[0]}` }] };
  if (method !== "POST") return undefined;
  // Mock only: POST mock/small {on} switches to a home with 3 nodes and no app routing.
  if (path === "mock/small") {
    NODES_NOW = body.on ? NODES.slice(0, 3) : NODES;
    if (body.on) RULES_CONFIG.app_groups = {};
    return { ok: true };
  }
  if (path === "nodes/probe") return { millis: 380, connect_millis: 160 };
  if (path === "groups/test") return { results: Object.fromEntries(NODES_NOW), selected: names[0] };
  if (path === "diagnose") return { dns_ok: true, dns_ms: 12, proxy_ok: true, proxy_ms: 381, exit: names[0] };
  if (path === "sources/options") return (state.interval = body.interval_hours), { ok: true };
  if (path === "rules/check") return { rule: "GEOSITE,proxy", target: "PROXY", is_proxy: true, chain: ["PROXY", "⚡ 当前订阅优选", names[0]], outbound: names[0] };
  if (path === "diag/dns") return { domain: "github.com", rule: "GEOSITE,proxy", target: "PROXY", is_proxy: true, will_fake_ip: true, host_override: null, upstream_ips: ["192.0.2.80"], upstream_error: "", ms: 18 };
  if (path === "toggle") return (state.enabled = body.enabled), { ok: true };
  if (path === "mode") return (state.mode = body.mode), { ok: true };
  if (path === "groups/select") return (state.picked = body.member), { ok: true };
  if (path === "rules/save") return Object.assign(RULES_CONFIG, body.rules ?? body), { ok: true };
  if (path === "connections/close") return state.closed.add(body.id), { ok: true };
  if (["sources/refresh", "sources/delete", "sources/commit"].includes(path)) return { ok: true };
  if (path === "sources/preview") return { ticket: "t", node_count: 5, group_count: 3, rule_count: 120 };
  return undefined;
}
