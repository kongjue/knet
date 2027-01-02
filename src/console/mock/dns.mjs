// In-memory only. No URLs, even pasted subscription links, are fetched.
const iso = (offset = 0) => new Date(Date.now() + offset).toISOString();
const domain = (s) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^\|\||\^$/g, "")
    .replace(/^[*+]\./, "")
    .replace(/\.$/, "");
function valid(d) {
  if (!d || d.length > 253 || !d.split(".").every((p) => /^[a-z0-9_-]{1,63}$/.test(p) && !p.startsWith("-") && !p.endsWith("-")))
    throw Error("域名格式无效");
  return d;
}
const manual = {
  whitelist: ["account.example.org", "cdn.example.org"],
  blacklist: ["metrics.example.org", "telemetry.example.net"],
};
const presets = [
  ["awavenue", "秋风广告规则（AWAvenue）", "cn", 977, 7, "精简中文广告和跟踪规则"],
  ["anti_ad", "Anti-AD", "cn", 101300, 731, "中文网站常见广告与追踪域名"],
  ["adguard_dns", "AdGuard DNS Filter", "global", 205600, 1606, "全球网站广告和追踪器"],
  ["oisd_small", "OISD Small", "global", 68800, 553, "精简的通用列表"],
  ["easyprivacy", "EasyPrivacy", "privacy", 43700, 300, "减少跨站跟踪"],
  ["hagezi_apple", "HaGeZi Apple", "device", 98, 1, "Apple 设备遥测"],
].map(([id, name, category, rule_hint, size_hint_kb, description], i) => ({
  id,
  name,
  category,
  rule_hint,
  size_hint_kb,
  description,
  hours: 24,
  recommended: i < 3,
  url: "https://rules.example.org/" + id,
  warning: i === 4 ? "部分统计或登录功能可能受影响" : undefined,
}));
function fromPreset(id) {
  const p = presets.find((item) => item.id === id);
  if (!p) throw Error("未知列表");
  return {
    preset: id,
    url: p.url,
    online: true,
    count: p.rule_hint,
    bytes: p.size_hint_kb * 1024,
    exceptions: 0,
    skipped: 0,
    updated: iso(-7200000),
    hours: 24,
  };
}
const slots = Array.from({ length: 16 }, (_, i) => (i ? "adblock" + (i + 1) : "adblock"));
const empty = () => ({ count: 0, exceptions: 0, skipped: 0, hours: 0 });
let sources = Object.fromEntries(slots.map((k) => [k, empty()]));
sources.adblock = fromPreset("awavenue");
sources.adblock2 = fromPreset("anti_ad");
sources.adblock3 = {
  ...empty(),
  count: 2048,
  exceptions: 3,
  online: true,
  url: "https://family.example.org/lists/example?token=mock-only",
  updated: iso(-88000000),
  hours: 24,
  bytes: 18432,
  error: "上次下载超时，继续使用原规则",
};
const settings = { auto_refresh: true, refresh_hours: 24 };
let undo,
  pending,
  enabled = true,
  pauseUntil = 0;
let logs;
const contents = new Map();
function meta() {
  const list = Object.values(sources);
  const active = list.filter((f) => !f.disabled);
  const sum = (key) => active.reduce((s, f) => s + (f[key] || 0), 0);
  const updates = active.filter((f) => f.online && f.updated).map((f) => Date.parse(f.updated) + settings.refresh_hours * 3600000);
  return {
    ...settings,
    max_lists: 16,
    max_rules: 400000,
    max_list_bytes: 8388608,
    merged_rules: sum("count") + sum("exceptions"),
    merged_block: sum("count"),
    merged_allow: sum("exceptions"),
    flash_budget_bytes: 5242880,
    flash_used_bytes: list.reduce((s, f) => s + (f.bytes || 0), 0),
    plugin_free_bytes: 18110976,
    plugin_floor_bytes: 2621440,
    next_refresh:
      settings.auto_refresh && updates.length
        ? new Date(Math.max(Date.now() + 900000, Math.min(...updates))).toISOString()
        : undefined,
    bundles: [
      { id: "minimal", name: "轻量组合", description: "两份中文列表", preset_ids: ["awavenue", "anti_ad"] },
      {
        id: "balanced",
        name: "均衡组合",
        description: "补充全球列表",
        recommended: true,
        preset_ids: ["awavenue", "anti_ad", "adguard_dns"],
      },
    ],
  };
}
function filter() {
  const paused = enabled && pauseUntil > Date.now();
  return {
    enabled,
    paused,
    paused_until: paused ? new Date(pauseUntil).toISOString() : undefined,
    pause_remaining_seconds: paused ? Math.ceil((pauseUntil - Date.now()) / 1000) : 0,
    real_running: true,
    capture_active: true,
    smart_running: false,
    block_mode: "nxdomain",
    anti_dot: config.anti_dot,
    quic_reject: config.quic_reject,
    blocked_today: 1842,
    allowed_today: 21903,
    errors_today: 16,
    recovered_today: 11,
    blocklist_domains: meta().merged_block,
    blacklist_domains: manual.blacklist.length,
    whitelist_domains: manual.whitelist.length,
    lists: [],
  };
}
function lookup(d) {
  const matches = (item) => d === item || d.endsWith("." + item);
  if (!enabled) return { decision: "allowed" };
  if (filter().paused) return { decision: "paused", reason: "global adblock pause" };
  if (manual.whitelist.some(matches)) return { decision: "whitelisted", reason: "user whitelist" };
  if (manual.blacklist.some(matches)) return { decision: "blacklisted", reason: "user blacklist" };
  const result = [];
  for (const [i, k] of slots.entries()) {
    const f = sources[k];
    if (!f.count || f.disabled) continue;
    const rules = contents.get(f.updated);
    if (rules?.allow.some(matches)) return { decision: "whitelisted", reason: "list exception", matches: [i + 1] };
    if (rules?.block.some(matches) || (f.preset && /^(ads|tracker|log|click|stats|report|beacon|pixel)\./.test(d)))
      result.push(i + 1);
  }
  return result.length ? { decision: "blocked", reason: "imported list", matches: result } : { decision: "allowed" };
}
function feeds(k, b) {
  if (!slots.includes(k)) throw Error("未知来源");
  if (!b.action) return { ...sources[k], sources, presets, meta: meta(), undo: !!undo };
  if (b.action === "lookup") return { ...empty(), ...lookup(valid(domain(b.domain))) };
  if (b.action === "preview") {
    let f = { ...empty(), updated: iso() };
    if (b.url) {
      const url = new URL(b.url);
      if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash) throw Error("请填写有效的 HTTPS 地址");
      Object.assign(f, { url: b.url, online: true, hours: settings.refresh_hours, count: 3760, bytes: 28498 });
    } else {
      const rules = { allow: [], block: [] };
      for (const line of (b.text || "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)) {
        try {
          const d = valid(domain(line.replace(/^@@|^(?:0\.0\.0\.0|127\.0\.0\.1|::)\s+/, "")));
          rules[line.startsWith("@@") ? "allow" : "block"].push(d);
        } catch {
          f.skipped++;
        }
      }
      if (!rules.block.length) throw Error("没有可导入的拦截域名");
      f.count = new Set(rules.block).size;
      f.exceptions = new Set(rules.allow).size;
      f.bytes = Buffer.byteLength(b.text);
      contents.set(f.updated, rules);
    }
    pending = { k, f, preview: String(Date.now()), expires: Date.now() + 300000 };
    return {
      ...f,
      preview: pending.preview,
      added: f.count,
      removed: sources[k].count,
      merged: meta().merged_block + f.count - sources[k].count,
    };
  }
  if (b.action === "settings") {
    settings.auto_refresh = b.auto_refresh;
    if (b.hours) settings.refresh_hours = b.hours;
    for (const f of Object.values(sources)) if (f.online) f.hours = settings.refresh_hours;
    return sources[k];
  }
  const previous = structuredClone(sources);
  switch (b.action) {
    case "apply":
      if (pending?.k !== k || b.preview !== pending.preview || Date.now() > pending.expires) throw Error("预览已过期");
      sources[k] = pending.f;
      break;
    case "undo":
      if (!undo) throw Error("没有上一版");
      sources = undo;
      undo = undefined;
      pending = undefined;
      return sources[k];
    case "install_batch": {
      const free = slots.filter((s) => !sources[s].count);
      const missing = [...new Set(b.presets)].filter((id) => !Object.values(sources).some((f) => f.preset === id));
      if (free.length < missing.length) throw Error("空位不足");
      missing.map(fromPreset).forEach((f, i) => (sources[free[i]] = f));
      break;
    }
    case "install":
      sources[k] = fromPreset(b.preset);
      break;
    case "enable":
    case "disable":
      sources[k].disabled = b.action === "disable";
      break;
    case "remove":
      sources[k] = empty();
      break;
    case "refresh":
    case "refresh_all":
      for (const key of b.action === "refresh" ? [k] : slots) {
        const f = sources[key];
        if (f.online && !f.disabled) {
          f.updated = iso();
          delete f.error;
        }
      }
      break;
    default:
      throw Error("未知操作");
  }
  if (meta().merged_rules > meta().max_rules || meta().flash_used_bytes > meta().flash_budget_bytes) {
    sources = previous;
    throw Error("规则超出设备容量");
  }
  pending = undefined;
  undo = previous;
  return sources[k];
}

const servers = [
  ["alidns-doh", "阿里 DNS", "https://223.5.5.5/dns-query"],
  ["dnspod-doh", "腾讯 DNSPod", "https://1.12.12.12/dns-query"],
  ["onedns-dot", "OneDNS", "tls://dot.onedns.net:853"],
  ["alidns-dot", "阿里 DNS 备用", "tls://223.6.6.6:853"],
  ["114dns-udp", "114DNS", "114.114.114.114:53"],
  ["dnspod-udp", "腾讯 DNSPod UDP", "119.29.29.29:53"],
].map(([id, name, address], i) => ({
  id,
  name,
  address,
  role: "domestic",
  protocol: i < 2 ? "doh" : i < 4 ? "dot" : "udp",
  group: i < 4 ? "domestic_encrypted" : "domestic_udp",
  tags: i < 2 ? ["推荐"] : [],
  note: i < 4 ? "加密查询" : "明文查询",
}));
const upstream = ({ id, name, address, role }) => ({ id, name, address, role, enabled: true });
const config = {
  strategy: "fastest",
  upstreams: servers.slice(0, 2).map(upstream),
  stock_fallback: true,
  cache_size: 4096,
  cache_enabled: true,
  min_ttl: 30,
  max_ttl: 7200,
  anti_pollution: false,
  anti_dot: false,
  quic_reject: true,
  auto_apply: false,
  auto_probe_hours: 24,
  dual_wan_mode: "auto",
  hosts: [{ domain: "nas.lan", ip: "192.0.2.20", note: "家庭存储", enabled: true }],
};
let entries = [1853, 286];
function resolver() {
  const active = config.upstreams.some((u) => u.enabled);
  const second = config.dual_wan_mode === "custom" ? config.wan2_upstreams : config.upstreams;
  const health = (list, wan) =>
    list
      .filter((u) => u.enabled)
      .map(({ id, name, address, role }, i) => ({
        id,
        name,
        address,
        role,
        queries: 1000,
        errors: i + 1,
        success_rate: (999 - i) / 1000,
        consecutive_fails: 0,
        ewma_ms: 12 + i * 8 + wan * 6,
        last_rtt_ms: 11 + i * 7 + wan * 5,
        tripped: false,
        last_ok: iso(-5000),
      }));
  const capacity = Math.floor(config.cache_size / 2);
  const cache = (wan) =>
    config.cache_enabled
      ? {
          entries: Math.min(entries[wan], capacity),
          capacity,
          hits: wan ? 639 : 7740,
          misses: wan ? 361 : 2260,
          hit_rate: wan ? 0.639 : 0.774,
        }
      : { entries: 0, capacity: 0, hits: 0, misses: 0, hit_rate: 0 };
  return {
    config,
    presets: servers,
    running: true,
    smart_running: false,
    applied_strategy: config.strategy,
    resolver_active: active,
    proxy_ready: false,
    dns_capture_active: true,
    effective_stock: "192.0.2.1:53",
    active_scope: "local_resolver",
    cache: cache(0),
    cache_ceiling: 8192,
    upstreams_health: health(config.upstreams, 0),
    last_auto_probe_at: iso(-3600000),
    last_auto_apply_status: "probed",
    next_auto_probe_at: config.auto_probe_hours ? iso(config.auto_probe_hours * 3600000) : undefined,
    dual_wan_dns: {
      active: true,
      mode: config.dual_wan_mode,
      wan2_iface: "wan2",
      wan2_bound_count: 3,
      wan2_stock_dns: ["192.0.2.2:53"],
      wan2_active: active && config.dual_wan_mode !== "stock",
      upstreams_health: health(second, 1),
      cache: cache(1),
    },
  };
}
function dns(path, method, b) {
  if (path === "dns/probe") {
    const results = (b.upstreams?.length ? b.upstreams : servers).map(({ id, name, address, role }, i) => {
      const ok = !address.includes(".invalid");
      return {
        id,
        name,
        address,
        role,
        ok,
        rtt_ms: ok ? ([18, 14, 28, 23, 9, 16][i] ?? 31) + (b.wan === "wan2" ? 7 : 0) : 0,
        cold_ms: ok ? 46 : 0,
        rcode: ok ? 0 : 2,
        error: ok ? undefined : "timeout",
      };
    });
    const top = (encrypted) =>
      results
        .filter((r) => r.ok && encrypted === r.address.includes("://"))
        .sort((a, b) => a.rtt_ms - b.rtt_ms)
        .slice(0, 2)
        .map((r) => r.id);
    return {
      results,
      proxy_ready: false,
      recommended_domestic: top(true).length ? top(true) : top(false),
      recommended_domestic_udp: top(false),
      recommended_overseas: [],
    };
  }
  if (path === "dns/cache/clear") {
    const cleared = entries[0] + entries[1];
    entries = [0, 0];
    return { ok: true, cleared };
  }
  if (method === "PATCH") {
    const next = { ...config, ...b };
    if (!next.stock_fallback && !next.upstreams.some((u) => u.enabled)) throw Error("请至少保留一台上游");
    if ([...next.upstreams, ...(next.wan2_upstreams ?? [])].some((u) => u.address.startsWith("https://127.")))
      throw Error("加密 DNS 不能使用回环地址");
    Object.assign(config, b);
  }
  return resolver();
}

function sample(devices) {
  const list = devices.filter((d) => d.ip && d.mac && !d.internal && !d.is_mesh_node).slice(0, 14);
  const ads = [
    "ads.example.org",
    "tracker.example.net",
    "log.example.org",
    "pixel.example.com",
    "beacon.example.net",
    "stats.example.com",
    "report.example.org",
  ];
  const names = [
    "www.apple.com",
    "github.com",
    "api.openai.com",
    "v.qq.com",
    "www.bilibili.com",
    "nas.lan",
    "weixin.qq.com",
    "gateway.icloud.com",
  ];
  return Array.from({ length: 500 }, (_, i) => {
    const d = list[(i * i + Math.floor(i / 7)) % list.length];
    const action =
      i % 5 === 0
        ? "blocked"
        : i % 19 === 0
          ? "blacklisted"
          : i % 17 === 0
            ? "whitelisted"
            : i % 23 === 0
              ? "error"
              : i % 43 === 0
                ? "paused"
                : "allowed";
    const blocked = action === "blocked" || action === "blacklisted";
    return {
      domain: action === "blacklisted" ? "metrics.example.org" : blocked ? ads[(i % 17) % ads.length] : names[i % names.length],
      time: iso(-i * 2300),
      client: d?.ip ?? "192.0.2.10",
      device_mac: d?.mac.toLowerCase(),
      action,
      qtype: i % 3 ? 1 : 28,
      rcode: blocked || i % 31 === 0 ? 3 : action === "error" ? 2 : 0,
      answers:
        blocked || i % 31 === 0 || action === "error"
          ? undefined
          : [i % 3 ? "203.0.113." + ((i % 200) + 1) : "2001:db8::" + (1 + (i % 99))],
      reason: blocked ? (action === "blacklisted" ? "user blacklist" : "imported list") : undefined,
      cached: !blocked && i % 3 === 1,
      elapsed_ms: blocked ? undefined : 13 + (i % 19),
      retried: i % 37 === 1,
    };
  }).reverse();
}
export function dnsMock(path, method, query, b, recording) {
  if (path.startsWith("feeds/")) return feeds(path.slice(6), b);
  if (path.startsWith("dns")) return dns(path, method, b);
  if (path === "status") return { ...recording.status, adblock: filter() };
  if (path === "adblock/logs") {
    if (method === "DELETE") logs = [];
    logs ??= sample(recording.devices.devices);
    const device = query.get("device")?.toLowerCase(),
      action = query.get("action");
    const entries = logs
      .filter((e) => (!device || e.device_mac === device) && (!action || e.action === action))
      .slice(-Math.min(500, Number(query.get("limit") || 100)));
    return {
      entries: device
        ? entries.map((e) => ({
            ...e,
            policy: {
              filtering: true,
              action: e.action,
              reason: e.reason,
              list: e.action === "blocked" ? { slot: 1, generation: 2 } : undefined,
            },
          }))
        : entries,
    };
  }
  if (path === "adblock/manual") return manual;
  if (path === "adblock" && method === "PATCH") {
    enabled = b.enabled;
    pauseUntil = 0;
  }
  if (path === "adblock/pause" || path === "adblock/resume") {
    pauseUntil = path.endsWith("pause") ? Date.now() + b.minutes * 60000 : 0;
    return { paused: filter().paused, remaining_seconds: filter().pause_remaining_seconds, adblock: filter() };
  }
  const [, list, item] = path.split("/");
  if (list === "whitelist" || list === "blacklist") {
    const other = list === "whitelist" ? "blacklist" : "whitelist";
    if (method === "DELETE") manual[list] = manual[list].filter((d) => d !== decodeURIComponent(item));
    else {
      const names = (b.domains ?? [b.domain]).map(domain).map(valid);
      manual[list] = [...new Set([...manual[list], ...names])];
      manual[other] = manual[other].filter((d) => !names.includes(d));
    }
  }
  return filter();
}
