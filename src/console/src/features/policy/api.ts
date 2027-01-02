import { useContext, useEffect, useSyncExternalStore } from "react";
import { localizePayload, tr, trServer } from "../../i18n";
import { zteMessage } from "../../engine/zteApi";
import { LiveRefresh, pollVisible } from "../../engine/visiblePolling";

/** One weekly offline window. days: bit 0 = Sunday … bit 6 = Saturday, the day the window starts on. */
export interface Schedule {
  enabled: boolean;
  days: number;
  start: string;
  end: string;
}
export type PolicyState = "normal" | "limited" | "scheduled" | "quota" | "override" | "paused";
export interface RateRule {
  mac: string;
  up_mbps: number;
  down_mbps: number;
  source: "panel" | "stock";
}
export type RateState = "ok" | "unknown" | "no_password" | "bad_password" | "unsupported" | "error";
export interface Rates {
  state: RateState;
  message?: string;
  qos_enabled?: boolean;
  checked_at?: number;
  rules: RateRule[];
}
export interface Usage {
  bytes: number;
  known: boolean;
  lossy?: boolean;
  since?: number;
}
export interface PolicyDevice {
  mac: string;
  schedule?: Schedule;
  quota_gb?: number;
  rate?: RateRule;
  state: PolicyState;
  reason?: string;
  next_change?: number;
  override_until?: number;
  paused?: boolean;
  pause_until?: number;
  usage?: Usage;
  access?: { ipv4: string; ipv6: string };
  random_mac?: boolean;
  updated_at?: number;
}
export interface PolicyStatus {
  now: number;
  clock_ok: boolean;
  time_zone: string;
  operator_mac?: string;
  usage_note: string;
  devices: PolicyDevice[];
  usage: Record<string, Usage>;
  protected: string[];
  rates: Rates;
  error?: string;
}
export interface PolicyRequest {
  schedule?: Schedule;
  quota_gb?: number;
  rate?: { up_mbps: number; down_mbps: number };
  enable_qos?: boolean;
  confirm_self?: boolean;
}

/** A refusal the page can act on: qos_off, self_block, no_password, bad_password, … */
export class PolicyError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function call<T>(path: string, method = "GET", body?: unknown, timeout = 45_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api/v1/" + path, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.timeout(timeout),
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    });
  } catch {
    throw new PolicyError(0, "offline", tr("无法连接路由器"));
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code = data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string" ? (data as { error: string }).error : "";
    const msg = zteMessage(data);
    throw new PolicyError(res.status, code, msg ? trServer(msg) : tr("操作失败"));
  }
  if (data === null) throw new PolicyError(res.status, "bad_answer", tr("路由器返回了无法识别的内容"));
  return localizePayload(data) as T;
}

const enc = encodeURIComponent;

/* ---------- one shared copy for the policy page and the device page ---------- */

let status: PolicyStatus | null = null;
let failed = "";
let ratesBusy = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
let snapshot: { status: PolicyStatus | null; failed: string; ratesBusy: boolean } = { status, failed, ratesBusy };
function publish() {
  snapshot = { status, failed, ratesBusy };
  emit();
}

export const policyStore = {
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  get: () => snapshot,
  set(next: PolicyStatus) {
    status = next;
    failed = "";
    publish();
  },
  async refresh() {
    try {
      policyStore.set(await call<PolicyStatus>("device-policy", "GET", undefined, 15_000));
    } catch (err) {
      failed = err instanceof Error ? err.message : tr("读取失败");
      publish();
    }
  },
  /** Reads the stock rate rules. Each read logs in to the stock admin pages, so it only runs when asked. */
  async loadRates(refresh = false) {
    if (ratesBusy) return;
    ratesBusy = true;
    publish();
    try {
      const rates = await call<Rates>("device-policy/rates" + (refresh ? "?refresh=1" : ""), "POST");
      if (status) status = { ...status, rates };
      await policyStore.refresh();
    } catch (err) {
      failed = err instanceof Error ? err.message : tr("读取失败");
    } finally {
      ratesBusy = false;
      publish();
    }
  },
};

/** The shared policy state without polling. */
export function usePolicyData() {
  return useSyncExternalStore(policyStore.subscribe, policyStore.get);
}

/** Live policy state; polls every 30 s while a page using it is visible. Never logs in to the stock pages. */
export function usePolicy() {
  const live = useContext(LiveRefresh);
  useEffect(() => pollVisible(() => policyStore.refresh(), () => {}, 30_000, live), [live]);
  return usePolicyData();
}

export async function savePolicy(mac: string, req: PolicyRequest) {
  policyStore.set(await call<PolicyStatus>(`device-policy/${enc(mac)}`, "PUT", req));
}
export async function clearPolicy(mac: string, keepRate = false) {
  policyStore.set(await call<PolicyStatus>(`device-policy/${enc(mac)}${keepRate ? "?keep_rate=1" : ""}`, "DELETE"));
}
export async function liftPolicy(mac: string) {
  policyStore.set(await call<PolicyStatus>(`device-policy/${enc(mac)}/override`, "POST"));
}
/** Saves the stock admin password without touching what the AI may do. */
export async function verifyStockPassword(password: string) {
  await call("ai/stock-web/verify", "POST", { password, enable: false });
}

/* ---------- wording ---------- */

export const sameMac = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export function stateLabel(s: PolicyState): string {
  return {
    normal: tr("已启用"),
    limited: tr("限速中"),
    scheduled: tr("定时断网中"),
    quota: tr("配额已用完"),
    override: tr("放行中"),
    paused: tr("已暂停"),
  }[s];
}
export function stateTone(s: PolicyState): "ok" | "warn" | "bad" | "muted" {
  return s === "limited" || s === "override" || s === "normal" ? "ok" : s === "paused" ? "bad" : "warn";
}
export const toneClass = {
  ok: "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]",
  warn: "bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]",
  bad: "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]",
  muted: "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]",
  info: "bg-[var(--u5-selected)] text-[var(--u5-blue)]",
};

export const speed = (n: number) => (n > 0 ? `${n} Mbps` : tr("不限速"));
export const quotaText = (n?: number) => (n && n > 0 ? `${n} GB` : tr("不限额"));
export const gb = (bytes: number) => (bytes / 1e9).toFixed(bytes >= 1e10 ? 1 : 2);

const DAY = [tr("周日"), tr("周一"), tr("周二"), tr("周三"), tr("周四"), tr("周五"), tr("周六")];
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const dayName = (d: number) => DAY[d];

function daysText(days: number): string {
  if ((days & 0x7f) === 0x7f) return tr("每天");
  if (days === 0b0111110) return tr("工作日");
  if (days === 0b1000001) return tr("周末");
  return WEEK_ORDER.filter((d) => days & (1 << d)).map((d) => DAY[d]).join(" ");
}
export function scheduleText(s?: Schedule): string {
  if (!s?.enabled) return tr("关闭##状态");
  return `${daysText(s.days)} ${s.start}–${s.end}`;
}

export function policySummary(d?: PolicyDevice): string {
  if (!d) return "";
  const parts: string[] = [];
  if (d.rate?.up_mbps) parts.push("↑ " + speed(d.rate.up_mbps));
  if (d.rate?.down_mbps) parts.push("↓ " + speed(d.rate.down_mbps));
  if (d.schedule?.enabled) parts.push(tr("断网 {0}", scheduleText(d.schedule)));
  if (d.quota_gb) parts.push(tr("每日 {0} GB", d.quota_gb));
  return parts.join(" / ");
}

export const clock = (unix?: number) =>
  unix ? new Date(unix * 1000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }) : "";
