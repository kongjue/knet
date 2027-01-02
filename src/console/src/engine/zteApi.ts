import { tr } from "../i18n/index.ts";
import type { ZteActiveAlert, ZteAlert } from "./activeAlerts.ts";

/** Typed access to the ZTEPlus daemon. Every call either returns router data or throws. */

export class ZteError extends Error {
  readonly status: number;
  readonly data?: unknown;
  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.name = "ZteError";
    this.status = status;
    this.data = data;
  }
}

export async function zte<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api/v1/" + path, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      signal: signal ?? AbortSignal.timeout(20_000),
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ZteError(0, tr("无法连接路由器"));
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* handled below */
  }
  if (!res.ok) throw new ZteError(res.status, zteMessage(data) || `HTTP ${res.status}`, data);
  if (data === null) throw new ZteError(res.status, tr("路由器返回了无法识别的内容"));
  return data as T;
}

/** ZTEPlus answers {error:{code,message}} or {error:"text"} or {code,message}. */
export function zteMessage(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const { error, message } = data as { error?: unknown; message?: unknown };
  if (typeof message === "string" && message) return message;
  if (typeof error === "string") return error;
  return error ? zteMessage(error) : "";
}

export const errText = (err: unknown): string => (err instanceof Error ? err.message : tr("操作失败"));

export interface ZteWan {
  id: string;
  label: string;
  iface: string;
  proto: string;
  up: boolean;
  /** up | down | unknown from bases that report it; absent on older ones. */
  state?: string;
  /** Why: no_address, no_carrier, iface_missing, iface_unconfirmed, read_failed, … */
  stateReason?: string;
  /** "ipv4"/"ipv6" seen on the line; absent on older bases. */
  families?: string[];
  rxBps: number;
  txBps: number;
  dailyRx: number;
  dailyTx: number;
}

/** Router facts that the original console has no field for. Absent means not reported. */
export interface ZteExtras {
  version?: string;
  wans: ZteWan[];
  downMbps?: number;
  upMbps?: number;
  dualWan?: { enabled: boolean; mode: string; ratio: string; boundIps: string[] };
  memUsedMb?: number;
  memTotalMb?: number;
  adblock?: { enabled: boolean; paused: boolean; blocked: number; allowed: number; domains: number };
  plugins?: { installed: number; running: number };
  flash?: { free: number; total: number };
  runtimeFree?: number;
  alerts: ZteAlert[];
  /** Faults still open, as the base judges them. undefined: old base; null: not checked yet. */
  activeAlerts?: ZteActiveAlert[] | null;
}

export function fmtBytesShort(n?: number): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "—";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n;
  let i = -1;
  do {
    v /= 1024;
    i++;
  } while (v >= 1024 && i < units.length - 1);
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function dualWanModeLabel(mode: string): string {
  switch (mode) {
    case "policy_bind": return tr("设备绑定");
    case "port_bind": return tr("端口绑定");
    case "load_balance": return tr("负载均衡");
    case "failover": return tr("故障转移");
    default: return mode;
  }
}
