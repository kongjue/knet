import { tr } from "../../i18n/index.ts";
import { getCapabilitiesSnapshot } from "../../engine/capabilities.ts";

export type Route = "wan1" | "wan2" | "block";
export type Choice = Route | "auto";
export type Mode = "stock" | "device" | "port" | "balance";

export interface DualWanConfig {
  manager: {
    mode: Mode;
    ports: number[];
    ratio: number;
    v4: Record<string, Route>;
    deny6: string[];
    failover: boolean;
    probe: boolean;
  };
  follow_stock_bind: boolean;
  clean_v6_bug: boolean;
  wan2_iface_override: string;
  wan2_devices: string[];
  wan1_devices: string[];
  extra_wan2_macs: string[];
  strict_ula: string;
}

export interface DualWanLink { Ready: boolean; RTT: number; Failures: number; Samples: number; Lost: number }

export interface DualWanDevice {
  mac: string;
  ip: string;
  name: string;
  online: boolean;
  interface: string;
  stock_bound_wan2: boolean;
  is_custom_mac?: boolean;
  mangle_counter?: { packets: number; bytes: number };
}

export interface DualWanState {
  config: DualWanConfig;
  sync: {
    ok: boolean;
    error?: string;
    last_sync_at?: string;
    wan?: { wan1_iface?: string; wan2_iface?: string; wan2_ipv6_addr?: string };
    effective_wan2_macs?: string[];
    v6_bug_rule_count?: number;
    total_bug_cleaned?: number;
    stock_wan2_ip_by_mac?: Record<string, string>;
    manager: {
      Hardware: { Known: boolean; Enabled: boolean; Port: number; Mode: string };
      Links: DualWanLink[] | null;
      Routes: Array<Record<string, string> | null> | null;
      Rules?: {
        Defaults?: string[] | null;
        PortRoutes?: Array<Record<string, string> | null> | null;
        BoundIPs?: string[] | null;
        BoundPorts?: number[] | null;
        Ratio?: string;
      } | null;
      Recovery: string;
      IPv6Switch?: string;
      Changes?: string[] | null;
      PauseUntil: number;
      Pending: number;
      Error?: string;
    };
  };
  devices: DualWanDevice[] | null;
}

export const ROUTE_NAME: Record<string, string> = { wan1: "WAN1", wan2: "WAN2", block: tr("阻断"), paused: tr("WAN2 暂停") };

/** A comparable copy: list order does not count as a change. */
export function cloneConfig(c: DualWanConfig): DualWanConfig {
  const list = (v?: string[] | null) => [...(v ?? [])].sort();
  const m = c.manager;
  return {
    manager: {
      mode: m?.mode || "stock",
      ports: [...(m?.ports ?? [])].sort(),
      ratio: m?.ratio ?? 50,
      v4: Object.fromEntries(Object.entries(m?.v4 ?? {}).sort(([a], [b]) => a.localeCompare(b))),
      deny6: list(m?.deny6),
      failover: Boolean(m?.failover),
      probe: Boolean(m?.probe),
    },
    follow_stock_bind: Boolean(c.follow_stock_bind),
    clean_v6_bug: Boolean(c.clean_v6_bug),
    wan2_iface_override: c.wan2_iface_override || "",
    wan2_devices: list(c.wan2_devices),
    wan1_devices: list(c.wan1_devices),
    extra_wan2_macs: list(c.extra_wan2_macs),
    strict_ula: c.strict_ula || "",
  };
}

export const sameConfig = (a: DualWanConfig, b: DualWanConfig) => JSON.stringify(cloneConfig(a)) === JSON.stringify(cloneConfig(b));

export function choiceOf(c: DualWanConfig, mac: string, family: 0 | 1): Choice {
  if (family === 0) return c.manager.v4[mac] ?? "auto";
  if (c.manager.deny6.includes(mac)) return "block";
  if (c.wan1_devices.includes(mac)) return "wan1";
  if (c.wan2_devices.includes(mac) || c.extra_wan2_macs.includes(mac)) return "wan2";
  return "auto";
}

/** Assigns one device's exit. The IPv6 lists exclude each other. */
export function withChoice(c: DualWanConfig, mac: string, family: 0 | 1, choice: Choice, known: boolean): DualWanConfig {
  const next = cloneConfig(c);
  if (family === 0) {
    if (choice === "auto") delete next.manager.v4[mac];
    else next.manager.v4[mac] = choice;
    return next;
  }
  const without = (list: string[]) => list.filter((x) => x !== mac);
  next.manager.deny6 = without(next.manager.deny6);
  next.wan1_devices = without(next.wan1_devices);
  next.wan2_devices = without(next.wan2_devices);
  next.extra_wan2_macs = without(next.extra_wan2_macs);
  if (choice === "block") next.manager.deny6.push(mac);
  else if (choice === "wan1") next.wan1_devices.push(mac);
  else if (choice === "wan2") (known ? next.wan2_devices : next.extra_wan2_macs).push(mac);
  return next;
}

function portOf(d: DualWanDevice): string | undefined {
  const iface = (d.interface || "").trim().toLowerCase();
  if (!iface) return undefined;
  const capPorts = getCapabilitiesSnapshot().data?.device?.ports;
  if (Array.isArray(capPorts) && capPorts.length > 0) {
    const matched = capPorts.find((p) => p.name.toLowerCase() === iface);
    if (matched) {
      if (matched.role !== "lan" && matched.role !== "wan2") return undefined;
      const num = /(\d+)$/.exec(matched.name)?.[1];
      if (num) return num;
    }
  }
  return /^eth([1-4])$/.exec(iface)?.[1];
}

/** The exit the rules on the router give a device now; empty when they do not name one. */
export function appliedRoute(s: DualWanState, d: DualWanDevice, family: 0 | 1): string {
  if (!s.sync.ok) return "";
  const m = s.sync.manager;
  const port = portOf(d);
  let out = m.Routes?.[family]?.[d.mac] || (port && m.Rules?.PortRoutes?.[family]?.[port]) || m.Rules?.Defaults?.[family] || "";
  if (!out && s.config.manager.mode === "stock") {
    if (family === 1 && s.sync.effective_wan2_macs?.includes(d.mac)) out = "wan2";
    else if (family === 0 && d.stock_bound_wan2) out = "wan2";
    else if (m.Hardware.Mode === "端口绑定" && port && m.Rules?.BoundPorts?.includes(Number(port))) out = "wan2";
  }
  return out === "wan2" && m.PauseUntil ? "paused" : out;
}

/** What "automatic" leads to: the live rule, or what the edited draft would give. */
export function autoRoute(s: DualWanState, draft: DualWanConfig, dirty: boolean, d: DualWanDevice, family: 0 | 1): string {
  if (!dirty) {
    const now = appliedRoute(s, d, family);
    if (now) return now;
  }
  const m = draft.manager;
  if (m.mode === "stock") return d.stock_bound_wan2 && (family === 0 || draft.follow_stock_bind) ? "wan2" : "";
  if (m.mode === "device") return "wan1";
  if (m.mode === "balance") return dirty ? "" : s.sync.manager.Routes?.[family]?.[d.mac] || "";
  const port = portOf(d);
  return port ? (m.ports.includes(Number(port)) ? "wan2" : "wan1") : "";
}

export const MODE_LABEL: Record<Mode, string> = {
  stock: tr("跟随原厂设置"),
  device: tr("按设备指定"),
  port: tr("按网口分流"),
  balance: tr("按设备加权"),
};

export const MODE_HINT: Record<Mode, string> = {
  stock: tr("保留原厂默认路线，可为单台设备指定出口。"),
  device: tr("未指定的设备默认走 WAN1。"),
  port: tr("选中网口下的所有设备走 WAN2，其他网口走 WAN1。"),
  balance: tr("按设备稳定分配出口，未识别的设备走 WAN1。比例指设备数，不代表流量占比。"),
};

export function recoveryText(s: DualWanState): string {
  const m = s.sync.manager;
  const text: Record<string, string> = {
    off: tr("WAN2 总开关已关闭。重新开启后请核对 IPv6。"),
    waiting: tr("WAN2 已开启，但 IPv4 和 IPv6 都未就绪，请检查接线和地址获取状态。"),
    v6disabled: tr("WAN2 的 IPv6 开关已关闭。可在原厂页面「网络 → IPv6 配置 → WAN2（次要）」中启用 IPv6（WAN）。"),
    v4only:
      m.IPv6Switch === "on"
        ? tr("WAN2 的 IPv6 已开启但尚未就绪，请检查地址、默认路由和探测结果。")
        : tr("WAN2 仅 IPv4 就绪，请在原厂页面检查「网络 → IPv6 配置 → WAN2（次要）→ IPv6（WAN）」。"),
    v6only: tr("WAN2 仅 IPv6 就绪，请检查 IPv4 地址和默认路由。"),
  };
  const changed = m.Changes?.length ? tr("与关闭前不同，请复核{0}。", m.Changes.join(tr("、"))) : "";
  return changed + (text[m.Recovery] ?? "");
}

export function linkText(q?: DualWanLink): string {
  if (!q?.Ready) return tr("不可用");
  if (q.RTT) return `${q.RTT} ms`;
  return q.Failures ? tr("探测失败 {0} 次", q.Failures) : tr("路由就绪");
}
