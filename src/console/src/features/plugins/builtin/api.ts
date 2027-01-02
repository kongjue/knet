// Wire types of the built-in features, written from the Go structs:
// server/ai.go, server/backend.go, server/doctor.go, stewards/*.go, config/config.go.
import { ZteError, zte } from "../../../engine/zteApi.ts";

/** GET/PATCH sidestore (stewards.SideStoreStatus). */
export interface SideStore {
  enabled: boolean;
  running: boolean;
  supported: boolean;
  iface: string;
  target_ip: string;
  packets_reflected: number;
  bytes_reflected: number;
  last_active?: string;
  error?: string;
}

/** One entry of GET wol (config.WOLDevice). */
export interface WolDevice {
  id: string;
  name: string;
  mac: string;
  broadcast?: string;
  port?: number;
}

/** One entry of GET ipv6 (config.IPv6Rule). */
export interface IPv6Rule {
  id: string;
  name: string;
  suffix: string;
  ports: number[];
  proto: "tcp" | "udp" | "both";
  enabled: boolean;
}

/** GET/POST system/ha-token (server.HATokenStatus); token only in the answer of POST. */
export interface HAToken {
  configured: boolean;
  masked?: string;
  token?: string;
}

interface VendorProcess {
  detected: boolean;
  running: boolean;
  pids?: number[];
  ports?: number[];
  state: string;
}
/** GET vendors (stewards.VendorStatus). */
export interface Vendors {
  uu: VendorProcess;
  wanchen: VendorProcess;
  uu_ports: number[];
  conflict: boolean;
  recommended_action?: string;
}

/** GET security (stewards.SecurityStatus). */
export interface Security {
  sec_guard: boolean;
  protected_ports: number[];
  lan_cidr: string;
  silent_upgrade: {
    known: boolean;
    auto_upgrade: number;
    scheduled_upgrade: number;
    timer_switch: number;
    upgrade_user_cfg_en: number;
    random_upgrade?: number;
    zlink_auto_upgrade?: number;
    all_locked: boolean;
    read_only: boolean;
    error?: string;
  };
  last_check: string;
}

/** POST system/doctor (server.DoctorReport). */
export interface DoctorCheck {
  id: string;
  label: string;
  status: "ok" | "warn" | "fail";
  summary: string;
  detail?: string;
  suggestion?: string;
  latency_ms?: number;
}
export interface DoctorReport {
  checked_at: string;
  overall: "ok" | "warn" | "fail";
  duration_ms: number;
  checks: DoctorCheck[];
}

/** One entry of AIStatus.tools (server.AIToolItem). */
export interface AITool {
  name: string;
  category: string;
  label: string;
  description: string;
  write: boolean;
  stock_tuning?: boolean;
  stock_web?: boolean;
  update?: boolean;
  enabled: boolean;
}
/** GET/PATCH ai (server.AIStatus). `token` is the plain key: keep it in memory only. */
export interface AIStatus {
  enabled: boolean;
  allow_write: boolean;
  allow_stock_tuning: boolean;
  allow_stock_web: boolean;
  allow_update?: boolean;
  configured: boolean;
  token?: string;
  masked_token?: string;
  endpoint_path: string;
  tool_count: number;
  update_tools?: number;
  enabled_tool_count: number;
  enabled_read_tools: number;
  enabled_write_tools: number;
  disabled_tools: string[];
  tools: AITool[];
  stock_tuning?: { pending?: { summary: string; remaining_seconds: number } | null; journal_error?: string };
  stock_web?: { supported: boolean; enabled: boolean; credential_saved: boolean; verified_at?: string; last_error?: string };
  last_used_at?: string;
  last_client_ip?: string;
  total_calls: number;
  write_calls: number;
}

/** What the page knows of one endpoint. */
export const UNSUPPORTED = { unsupported: true } as const;
export type Loaded<T> = T | typeof UNSUPPORTED;
export const isUnsupported = <T,>(v: Loaded<T> | null | undefined): v is typeof UNSUPPORTED => v === UNSUPPORTED;
export const valueOf = <T,>(v: Loaded<T> | null | undefined): T | undefined => (v == null || isUnsupported(v) ? undefined : v);

/** Reads one endpoint; a router without it (404, 501) answers UNSUPPORTED instead of failing. */
export async function load<T>(path: string): Promise<Loaded<T>> {
  try {
    return await zte<T>(path);
  } catch (err) {
    if (err instanceof ZteError && (err.status === 404 || err.status === 501)) return UNSUPPORTED;
    throw err;
  }
}
