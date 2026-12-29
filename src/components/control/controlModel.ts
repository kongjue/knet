import { tr } from "../../i18n/index.ts";
// Shared model for the phase 1 control plane. Pure helpers stay free of React
// so they can be exercised directly by the node test runner.

export type ControlMode = "pause" | "lan" | "guard";
export type ControlDuration = "15m" | "1h" | "forever";
export type Tone = "ok" | "warn" | "bad" | "none";

export interface ControlDevice {
  mac: string;
  name: string;
  ip?: string;
  mode: ControlMode;
  remainingSec?: number;
  emergencySec?: number;
  since?: number;
}
export interface NewDevice {
  mac: string;
  ip?: string;
  name: string;
  ssid?: string;
  randomMac: boolean;
  firstSeen?: number;
}
export interface ControlStatus {
  available: boolean;
  armed: boolean;
  error?: string;
  conntrack?: string;
  devices: ControlDevice[];
  newDevices: NewDevice[];
  roles: Record<string, string>;
  pending?: { name: string; remaining: number; restoring?: boolean; manual?: boolean };
  operator: { ip?: string; mac?: string };
}

export const DURATION_OPTIONS: ReadonlyArray<{ value: ControlDuration; label: string }> = [
  { value: "15m", label: tr("15 分钟") },
  { value: "1h", label: tr("1 小时") },
  { value: "forever", label: tr("永久") },
];
const SAFEOPS_NAMES: Record<string, string> = { dhcp: tr("DHCP 绑定"), sqm: tr("SQM 队列"), nikki: tr("代理规则") };

export const sameMac = (a?: string, b?: string) => Boolean(a && b && a.toUpperCase() === b.toUpperCase());

// A missing or zero value on a permanent entry is not a countdown.
export function formatRemaining(sec?: number): string {
  if (!sec || sec <= 0) return tr("永久");
  if (sec < 60) return tr("不足 1 分钟");
  const minutes = Math.ceil(sec / 60);
  if (minutes < 60) return tr("{0} 分钟", minutes);
  return tr("{0} 小时 {1} 分", Math.floor(minutes / 60), (minutes % 60));
}

// The gateway applies the same rule for "pause" and the older "lan", so both read as paused.
const isPaused = (mode: ControlMode) => mode === "pause" || mode === "lan";

export function modeLabel(mode: ControlMode): string {
  return isPaused(mode) ? tr("已暂停") : tr("管理入口受限");
}

export function deviceControl(status: ControlStatus | null, mac: string): ControlDevice | undefined {
  return Array.isArray(status?.devices) ? status.devices.find(d => sameMac(d.mac, mac)) : undefined;
}

export function durationLabel(duration: ControlDuration): string {
  return DURATION_OPTIONS.find(o => o.value === duration)?.label ?? duration;
}

export interface StatusChip { key: string; text: string; tone: Tone }

// The status bar exists only while something is actually active.
export function statusChips(status: ControlStatus | null): StatusChip[] {
  if (!status) return [];
  const chips: StatusChip[] = [];
  const devices = Array.isArray(status.devices) ? status.devices : [];
  const count = (mode: ControlMode) => devices.filter(d => d.mode === mode && !d.emergencySec).length;
  if (status.error) chips.push({ key: "error", text: status.error, tone: "bad" });
  const paused = count("pause") + count("lan"), guard = count("guard");
  if (paused) chips.push({ key: "pause", text: tr("暂停上网 {0}", paused), tone: "bad" });
  const lifted = devices.filter(d => d.emergencySec);
  if (lifted.length) {
    const left = Math.max(...lifted.map(d => d.emergencySec ?? 0));
    chips.push({ key: "emergency", text: tr("临时放行 {0} / {1}", lifted.length, formatRemaining(left)), tone: "warn" });
  }
  if (guard) chips.push({ key: "guard", text: tr("管理入口受限 {0}", guard), tone: "none" });
  if (status.pending) {
    const name = SAFEOPS_NAMES[status.pending.name] ?? status.pending.name;
    chips.push({
      key: "pending", tone: "warn",
      text: status.pending.manual ? tr("{0}需人工检查", name) : status.pending.restoring ? tr("正在还原{0}", name) : tr("待确认 {0} / {1} 秒", name, status.pending.remaining),
    });
  }
  if (status.newDevices.length) chips.push({ key: "new", text: tr("新设备 {0}", status.newDevices.length), tone: "warn" });
  return chips;
}

export type DeviceControlState = "paused" | "lifted" | "new";

// What a list row says about this device. Restrictions outrank a pending trust.
export function deviceControlState(status: ControlStatus | null, mac: string): DeviceControlState | undefined {
  const entry = deviceControl(status, mac);
  if (entry?.emergencySec) return "lifted";
  if (entry && isPaused(entry.mode)) return "paused";
  if (status?.newDevices.some(d => sameMac(d.mac, mac))) return "new";
  return undefined;
}

import { expectObject, httpGet, httpPost, HttpError } from "../../lib/http.ts";
import { withTicketConfirm } from "../../lib/confirm.ts";

async function post<T>(path: string, body: unknown): Promise<T> {
  try {
    return await httpPost<T>(path, body as Record<string, unknown>, { timeoutMs: 20_000 });
  } catch (err) {
    if (err instanceof HttpError) {
      throw new Error(err.message && err.message.length < 160 ? err.message : tr("请求失败 {0}", err.status), { cause: err });
    }
    throw err;
  }
}
async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  try {
    const data = await httpGet<T>(path, { signal, timeoutMs: 15_000 });
    signal?.throwIfAborted();
    return data;
  } catch (err) {
    if (err instanceof HttpError) {
      throw new Error(err.message && err.message.length < 160 ? err.message : tr("请求失败 {0}", err.status), { cause: err });
    }
    throw err;
  }
}

export interface ControlIntent {
  action: "pause" | "lan" | "emergency" | "clear" | "upnp-revoke";
  mac?: string;
  duration?: ControlDuration;
  proto?: string;
  extPort?: number;
}
const INTENT_PATH: Record<ControlIntent["action"], string> = {
  pause: "/api/v1/control/device", lan: "/api/v1/control/device", emergency: "/api/v1/control/emergency",
  clear: "/api/v1/control/clear", "upnp-revoke": "/api/v1/control/upnp/revoke",
};

// Step one asks the gateway for a ticket bound to this exact intent.
export async function prepareControl(intent: ControlIntent): Promise<string> {
  const res = await post<unknown>("/api/v1/control/prepare", intent);
  const obj = expectObject(res, tr("控制确认票据"));
  if (typeof obj.ticket !== "string" || !obj.ticket) {
    throw new Error(tr("未收到有效控制确认票据"));
  }
  return obj.ticket;
}
// Step two spends it via the unified ticket confirmation helper.
export async function commitControl<T = { status: ControlStatus }>(
  intent: ControlIntent,
  ticket?: string
): Promise<T> {
  return withTicketConfirm(
    () => prepareControl(intent),
    (resolvedTicket) => post<T>(INTENT_PATH[intent.action], { ...intent, ticket: resolvedTicket }),
    ticket
  );
}

const fetchControlStatus = (signal?: AbortSignal) => get<ControlStatus>("/api/v1/control/status", signal);
export const releaseDevice = (mac: string) => post<{ status: ControlStatus }>("/api/v1/control/device", { action: "release", mac });
export const trustDevice = (mac: string, role = "") => post<{ status: ControlStatus }>("/api/v1/control/trust", { mac, role });

// One shared snapshot so the status bar and the device drawer never disagree.
type Listener = () => void;
let current: ControlStatus | null = null;
const listeners = new Set<Listener>();
let revision = 0;
let pending: { request: AbortController; signal: AbortSignal; done: Promise<void> } | undefined;
export const controlStore = {
  get: () => current,
  set(next: ControlStatus | null) {
    // A successful mutation supersedes every earlier status read.
    revision++;
    pending?.request.abort();
    pending = undefined;
    current = next;
    listeners.forEach(fn => fn());
  },
  subscribe(fn: Listener) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  refresh(caller?: AbortSignal): Promise<void> {
    if (caller?.aborted) return Promise.resolve();
    if (pending && !pending.signal.aborted) return pending.done;
    const version = ++revision;
    const request = new AbortController();
    const signal = caller ? AbortSignal.any([request.signal, caller]) : request.signal;
    const done = fetchControlStatus(signal).then(next => {
      if (version === revision && !signal.aborted) {
        pending = undefined;
        controlStore.set(next);
      }
    }).catch((err: unknown) => {
      if (!signal.aborted && !(err instanceof DOMException && err.name === "AbortError")) {
        console.warn("[controlStore] refresh failed:", err);
      }
    }).finally(() => {
      if (version === revision) pending = undefined;
    });
    pending = { request, signal, done };
    return done;
  },
};

// Arms a destructive button. The second press only counts after 400 ms.
export function armGuard(now: () => number = Date.now) {
  let armedAt = 0;
  return { arm() { armedAt = now(); }, ready: () => armedAt > 0 && now() - armedAt >= 400, reset() { armedAt = 0; } };
}
