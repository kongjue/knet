import { zte } from "../../engine/zteApi";
import { activeProxyProvider, getCapabilitiesSnapshot } from "../../engine/capabilities";
import { fmtBytes } from "../../lib/format";

export const PROXY_PLUGIN_ID = "knet-proxy";
export const LEGACY_PROXY_PLUGIN_ID = "zteclash";
export const KNOWN_PROXY_PLUGIN_IDS = new Set([PROXY_PLUGIN_ID, LEGACY_PROXY_PLUGIN_ID]);
export const KNOWN_PROXY_ADAPTERS = new Set(["knet-proxy/1", "zteclash/1"]);
export const base = `rpkg-ui/${PROXY_PLUGIN_ID}/api/`;

export function isKnownProxyPluginId(id?: string): boolean {
  return KNOWN_PROXY_PLUGIN_IDS.has((id ?? "").trim().toLowerCase());
}

export function isKnownProxyAdapter(adapter?: string): boolean {
  return KNOWN_PROXY_ADAPTERS.has((adapter ?? "").trim().toLowerCase());
}

/** Normalize a provider's api_base (e.g. "/api/v1/rpkg-ui/foo/api/") to a path relative to /api/v1/. */
export function normalizeProxyApiBase(apiBase?: string, fallbackId = PROXY_PLUGIN_ID): string {
  const raw = (apiBase ?? "").trim();
  if (!raw) return `rpkg-ui/${encodeURIComponent(fallbackId)}/api/`;
  const trimmed = raw.replace(/^\/?api\/v1\//i, "").replace(/^\/+/, "");
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

export function proxyPluginId(): string {
  const provider = activeProxyProvider(getCapabilitiesSnapshot());
  return provider?.id || PROXY_PLUGIN_ID;
}

export function proxyApiBase(): string {
  const provider = activeProxyProvider(getCapabilitiesSnapshot());
  return normalizeProxyApiBase(provider?.api_base, provider?.id || PROXY_PLUGIN_ID);
}
export interface Status {
  enabled: boolean;
  mode: string;
  active_exit: string;
  upstream_dns: string;
  dns: { fake_ip: boolean; filter_ipv6: boolean };
  rules: { preset: string };
  groups: { name: string; now: string; all: string[]; type: string }[];
  nodes: { name: string; latency: number | null }[];
  sources: {
    interval_hours?: number;
    updated_at?: number;
    id: string;
    title: string;
    node_count: number;
    active: boolean;
    has_url: boolean;
  }[];
}
export interface Flow {
  id: number;
  client: string;
  host: string;
  port: number;
  node: string;
  rule: string;
  up: number;
  down: number;
  age: number; // seconds since it connected
}
export type StatsWindow = "1h" | "6h" | "24h" | "7d" | "30d" | "90d";
/** GET stats?window= : traffic that went through the plugin, kept 90 days (daily sums). Sites
 * reached directly by their real address never enter it and are not counted. */
export interface Stats {
  since: number; // ms, start of the record
  window: StatsWindow;
  up: number;
  down: number;
  conns: number;
  more: number; // hosts left out of the list
  hosts: { h: string; node: string; rule: string; up: number; down: number; n: number; last: number }[]; // by bytes, at most 200
  nodes: { name: string; up: number; down: number; n: number }[]; // "DIRECT" is direct
  rules: { name: string; up: number; down: number; n: number }[];
  clients: { ip: string; up: number; down: number; n: number }[];
  series: { at: number; up: number; down: number }[]; // bytes per 10 min (1h, 6h) or hour
  rate: { at: number; up: number; down: number }[]; // bytes/s every 15 s, the last hour at most
}
export interface Metrics {
  active: number;
  rss: number;
  up_total: number;
  down_total: number;
  history: { up: number; down: number }[];
  connections: Flow[];
  latencies: Record<string, number>;
  dns_proxy: number;
  dns_direct: number;
  dns_failures: number;
}
export interface Preview {
  ticket: string;
  node_count: number;
  group_count: number;
  rule_count: number;
}
export interface Diagnosis {
  dns_ok: boolean;
  dns_ms: number;
  proxy_ok: boolean;
  proxy_ms: number;
}
export interface Lookup {
  rule: string;
  outbound?: string;
  upstream_ips?: string[];
  ms?: number;
}
export function post<T>(path: string, body: unknown) {
  return zte<T>(proxyApiBase() + path, "POST", body, AbortSignal.timeout(60000));
}
export function bytes(n: number) {
  return fmtBytes(n);
}
export const safe = (name: string) => name.replace(/\S*:\/\/\S+/g, "••••");
