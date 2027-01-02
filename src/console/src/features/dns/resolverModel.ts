import { tr } from "../../i18n";

export type Address = { id: string; address: string; role: "domestic" | "overseas"; name: string };
export type Upstream = Address & { enabled: boolean };
export type Preset = Address & { group?: string; provider?: string; note?: string; tags?: string[] };
export type Host = { domain: string; ip: string; note?: string; enabled: boolean };
export type Health = Address & {
  tripped: boolean;
  queries: number;
  errors: number;
  success_rate: number;
  consecutive_fails: number;
  last_ok?: string;
  last_error?: string;
  cooldown_until?: string;
  ewma_ms: number;
  last_rtt_ms: number;
  stock?: boolean;
};
export type Cache = { entries: number; capacity: number; hit_rate: number; hits: number; misses: number };
export type Config = {
  upstreams: Upstream[];
  hosts: Host[];
  strategy: "fastest" | "failover" | "race";
  dual_wan_mode?: "stock" | "auto" | "custom";
  wan2_upstreams?: Upstream[];
  auto_probe_hours: number;
  auto_apply: boolean;
  anti_dot: boolean;
  quic_reject: boolean;
  anti_pollution: boolean;
  stock_fallback: boolean;
  cache_enabled: boolean;
  cache_size: number;
  min_ttl: number;
  max_ttl: number;
};
export type ResolverStatus = {
  running: boolean;
  config: Config;
  cache: Cache;
  presets: Preset[];
  cache_ceiling?: number;
  dns_capture_active: boolean;
  proxy_ready: boolean;
  resolver_active: boolean;
  effective_stock: string;
  upstreams_health: Health[];
  applied_strategy: string;
  last_error?: string;
  auto_probe_running?: boolean;
  next_auto_probe_at?: string;
  last_auto_probe_at?: string;
  last_auto_apply_at?: string;
  last_auto_apply_status?: string;
  last_auto_apply_summary?: string;
  dual_wan_dns?: {
    active: boolean;
    mode: string;
    wan2_active: boolean;
    upstreams_health?: Health[];
    cache?: Cache;
    wan2_bound_count: number;
    wan2_iface?: string;
    wan2_stock_dns?: string[];
  };
};
export type Measurement = Partial<Address> & {
  address: string;
  ok: boolean;
  rtt_ms: number;
  cold_ms?: number;
  error?: string;
  skipped?: boolean;
  stock?: boolean;
};
export type Probe = { results: Measurement[]; recommended_domestic: string[] | null; recommended_domestic_udp: string[] | null };

export const strategies = { fastest: tr("优先低延迟"), race: tr("两路同时查询"), failover: tr("依次尝试") };
export const protocol = (a: string) =>
  a.startsWith("tls://") ? "DoT" : a.startsWith("https://") ? "DoH" : a === "stock" ? tr("运营商") : "UDP";
export const active = (u: Upstream) => u.enabled && u.role === "domestic" && u.address !== "stock";
export const asUpstream = ({ id, name, role, address }: Address): Upstream => ({ id, name, role, address, enabled: true });
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Matches Resolver.tsx: when dual-WAN DNS is active in stock mode, WAN2-bound devices skip local DNS and filtering. */
export function wan2SkipsLocalDns(data?: ResolverStatus): boolean {
  const dw = data?.dual_wan_dns;
  const mode = data?.config.dual_wan_mode ?? dw?.mode ?? "auto";
  return Boolean(dw?.active && mode === "stock");
}
export function difference(base: Config, draft: Config) {
  return Object.fromEntries(
    (Object.keys(draft) as (keyof Config)[]).filter((k) => !same(base[k], draft[k])).map((k) => [k, draft[k]]),
  ) as Partial<Config>;
}

export function checkConfig(c: Config, ceiling: number) {
  if (c.upstreams.length && !c.upstreams.some(active)) return tr("请启用至少一台国内上游，或切换到运营商 DNS。");
  if (!c.upstreams.length && !c.stock_fallback) return tr("没有可用上游，请开启运营商 DNS 回落。");
  if (c.dual_wan_mode === "custom" && !c.wan2_upstreams?.some(active)) return tr("第二条线路需要一台已启用的国内上游。");
  const bounded = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
  if (!bounded(c.cache_size, 256, ceiling)) return tr("缓存容量应在 256 到 {0} 条之间。", ceiling);
  if (!bounded(c.min_ttl, 0, 300) || !bounded(c.max_ttl, 30, 86400) || c.min_ttl > c.max_ttl)
    return tr("请检查缓存时间范围，最短时间不能超过最长时间。");
  if (!bounded(c.auto_probe_hours, 0, 168)) return tr("自动测速可设为 1 到 168 小时，设为 0 关闭。");
  return "";
}

export function unusable(list: Upstream[], health: Health[], probe?: Probe) {
  const enabled = list.filter(active);
  return (
    enabled.length > 0 &&
    enabled.every((u) => {
      const measured = probe?.results.find((m) => m.address === u.address && !m.skipped);
      if (measured) return !measured.ok;
      const state = health.find((h) => h.address === u.address);
      return state && (state.tripped || (state.queries && state.errors >= state.queries));
    })
  );
}

export function validIP(value: string) {
  if (value.includes(":")) {
    if (!/^[\da-f:]+$/i.test(value)) return false;
    try {
      const literal = new URL("http://[" + value + "]/").hostname;
      return literal !== "[::]" && !/^\[(ff[\da-f]{2}:|::ffff:)/.test(literal);
    } catch {
      return false;
    }
  }
  const parts = value.split(".");
  return (
    parts.length === 4 &&
    parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && +p <= 255) &&
    value !== "0.0.0.0" &&
    (+parts[0] < 224 || +parts[0] > 239)
  );
}

export function checkAddress(value: string) {
  const invalid = tr("请填写带路径的 HTTPS 地址、tls:// 主机或 IP 加端口。");
  if (!value || /[\s#@]/.test(value)) return invalid;
  if (value.startsWith("https://") || value.startsWith("tls://")) {
    try {
      const url = new URL(value);
      if (!url.hostname || url.port === "0") return invalid;
      if (url.protocol === "https:" ? url.pathname.length < 2 : url.pathname || url.search) return invalid;
      return "";
    } catch {
      return invalid;
    }
  }
  const match = /^(\[[a-f0-9:]+\]|[\d.]+):(\d{1,5})$/i.exec(value);
  if (!match || +match[2] < 1 || +match[2] > 65535 || !validIP(match[1].replace("[", "").replace("]", ""))) return invalid;
  return "";
}
