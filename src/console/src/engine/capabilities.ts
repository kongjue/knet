import { useSyncExternalStore } from "react";
import { tr } from "../i18n/index.ts";
import { emitUnauthorized } from "../lib/http.ts";
import { errText, ZteError, zte } from "./zteApi.ts";

export type CapabilityState = "available" | "disabled" | "unsupported";

export type CapabilityReason =
  | "not_enabled"
  | "not_installed"
  | "stopped"
  | "needs_password"
  | "wrong_password"
  | "starting"
  | "not_checked"
  | "error"
  | "hardware"
  | "firmware"
  | "host"
  | (string & {});

export type CapabilityKey =
  | "dual_wan"
  | "mesh"
  | "wifi_radio"
  | "device_schedule"
  | "device_quota"
  | "device_rate"
  | "device_filter"
  | "diagnose"
  | "home_alerts"
  | "dns_filter"
  | "dns_optimizer"
  | "firewall"
  | "history"
  | "speedtest"
  | "wol"
  | "usb_storage"
  | "ai_mcp"
  | "plugins"
  | "console_ui"
  | "proxy";

export interface CapabilityEntry {
  state: CapabilityState;
  v?: number;
  reason?: CapabilityReason;
  message?: string;
}

export interface ProxyProvider {
  id: string;
  name: string;
  version: string;
  revision?: number;
  adapter: string;
  installed: boolean;
  process: "running" | "starting" | "stopped" | "failed" | (string & {});
  traffic: "active" | "paused" | "inactive" | "unknown" | (string & {});
  health?: string;
  autostart?: boolean;
  api_base?: string;
  open_url?: string;
  error?: string;
}

export interface ProxyCapability extends CapabilityEntry {
  active?: string;
  providers?: ProxyProvider[];
}

export interface DevicePortInfo {
  name: string;
  role: "wan" | "wan2" | "lan" | (string & {});
  max_speed_mbps?: number;
  link_up?: boolean;
}

export interface DeviceInfo {
  model?: string;
  board?: string;
  chassis?: string;
  firmware?: string;
  ports?: DevicePortInfo[];
}

export interface CapabilitiesContract {
  major: number;
  minor: number;
}

export interface CapabilitiesBase {
  name?: string;
  version?: string;
  product_version?: string;
  upstream?: string;
  api_version?: string;
}

export interface CapabilitiesResponse {
  contract?: CapabilitiesContract;
  base?: CapabilitiesBase;
  device?: DeviceInfo;
  capabilities?: Record<string, CapabilityEntry | ProxyCapability>;
}

export type CapabilitiesStatus = "idle" | "loading" | "ready" | "compat" | "error";

export interface CapabilitiesSnapshot {
  status: CapabilitiesStatus;
  data: CapabilitiesResponse | null;
  error: string;
  compat: boolean;
  loadedOnce: boolean;
}

const INITIAL_SNAPSHOT: CapabilitiesSnapshot = {
  status: "idle",
  data: null,
  error: "",
  compat: false,
  loadedOnce: false,
};

const VISIBILITY_THROTTLE_MS = 3_000;

class CapabilitiesStore {
  private snap: CapabilitiesSnapshot = INITIAL_SNAPSHOT;
  private listeners = new Set<() => void>();
  private inFlight: Promise<CapabilitiesSnapshot> | null = null;
  private lastFetchAt = 0;
  private lastTryAt = 0;
  private generation = 0;

  getSnapshot = (): CapabilitiesSnapshot => this.snap;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(next: CapabilitiesSnapshot): void {
    this.snap = next;
    for (const listener of this.listeners) {
      listener();
    }
  }

  reset(): void {
    this.generation++;
    this.inFlight = null;
    this.lastFetchAt = 0;
    if (this.snap !== INITIAL_SNAPSHOT) {
      this.emit(INITIAL_SNAPSHOT);
    }
  }

  /** Refetch when the last answer is older than maxAgeMs; port links and the WAN2 role change while a page stays open. */
  loadIfOlder(maxAgeMs: number): Promise<CapabilitiesSnapshot> {
    const now = Date.now();
    if (!this.snap.loadedOnce || this.snap.compat || now - Math.max(this.lastFetchAt, this.lastTryAt) < maxAgeMs) {
      return Promise.resolve(this.snap);
    }
    this.lastTryAt = now; // a failing endpoint is retried once per maxAgeMs, not every poll
    return this.load(false);
  }

  load(force = false): Promise<CapabilitiesSnapshot> {
    if (this.inFlight) return this.inFlight;
    if (!force && this.snap.loadedOnce && Date.now() - this.lastFetchAt < VISIBILITY_THROTTLE_MS) {
      return Promise.resolve(this.snap);
    }
    const gen = this.generation;
    if (!this.snap.loadedOnce && this.snap.status !== "loading") {
      this.emit({ ...this.snap, status: "loading", error: "" });
    }
    const run = async (): Promise<CapabilitiesSnapshot> => {
      try {
        const data = await zte<CapabilitiesResponse>("capabilities");
        if (gen !== this.generation) return this.snap;
        this.lastFetchAt = Date.now();
        this.emit({
          status: "ready",
          data,
          error: "",
          compat: false,
          loadedOnce: true,
        });
      } catch (err) {
        if (gen !== this.generation) return this.snap;
        if (err instanceof ZteError) {
          if (err.status === 404) {
            this.lastFetchAt = Date.now();
            this.emit({
              status: "compat",
              data: null,
              error: "",
              compat: true,
              loadedOnce: true,
            });
            return this.snap;
          }
          if (err.status === 401) {
            emitUnauthorized();
            return this.snap;
          }
        }
        const message = errText(err);
        if (this.snap.loadedOnce && (this.snap.data || this.snap.compat)) {
          this.emit({
            ...this.snap,
            error: message,
          });
        } else {
          this.emit({
            status: "error",
            data: null,
            error: message,
            compat: false,
            loadedOnce: false,
          });
        }
      }
      return this.snap;
    };
    const task = run().finally(() => {
      if (this.inFlight === task) {
        this.inFlight = null;
      }
    });
    this.inFlight = task;
    return task;
  }

  start(enabled: boolean): () => void {
    if (!enabled) {
      this.reset();
      return () => {};
    }
    void this.load(true);
    const onVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        void this.load(false);
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }
}

export const capabilitiesStore = new CapabilitiesStore();

export function useCapabilities(): CapabilitiesSnapshot {
  return useSyncExternalStore(capabilitiesStore.subscribe, capabilitiesStore.getSnapshot, capabilitiesStore.getSnapshot);
}

export function getCapabilitiesSnapshot(): CapabilitiesSnapshot {
  return capabilitiesStore.getSnapshot();
}

/** Keeps device.ports (link_up, the wan2 role) from going stale on a page left open. */
export function refreshCapabilitiesIfOlder(maxAgeMs: number): Promise<CapabilitiesSnapshot> {
  return capabilitiesStore.loadIfOlder(maxAgeMs);
}

export function refreshCapabilities(): Promise<CapabilitiesSnapshot> {
  return capabilitiesStore.load(true);
}

const AVAILABLE_ENTRY: CapabilityEntry = { state: "available", v: 1 };
const MISSING_ENTRY: CapabilityEntry = { state: "unsupported", reason: "host", message: "" };

/**
 * Resolve one capability entry according to contract 1.0:
 * - In 404 compat mode, existing features stay available.
 * - Missing keys are treated as unsupported.
 */
export function capOf(snap: CapabilitiesSnapshot, key: CapabilityKey): CapabilityEntry {
  if (snap.compat) return AVAILABLE_ENTRY;
  if (!snap.data) return AVAILABLE_ENTRY;
  const entry = snap.data.capabilities?.[key];
  if (!entry || (entry.state !== "available" && entry.state !== "disabled" && entry.state !== "unsupported")) {
    return MISSING_ENTRY;
  }
  return entry;
}

export function isSupported(snap: CapabilitiesSnapshot, key: CapabilityKey): boolean {
  return capOf(snap, key).state !== "unsupported";
}

export function isAvailable(snap: CapabilitiesSnapshot, key: CapabilityKey): boolean {
  return capOf(snap, key).state === "available";
}

export function isAnySupported(snap: CapabilitiesSnapshot, keys: readonly CapabilityKey[]): boolean {
  return keys.some((key) => isSupported(snap, key));
}

export function proxyCapability(snap: CapabilitiesSnapshot): ProxyCapability | null {
  if (snap.compat || !snap.data) return null;
  const raw = snap.data.capabilities?.proxy;
  if (!raw) return { state: "unsupported", reason: "host", message: "" };
  return raw as ProxyCapability;
}

export function activeProxyProvider(snap: CapabilitiesSnapshot): ProxyProvider | null {
  const proxy = proxyCapability(snap);
  if (!proxy?.providers?.length) return null;
  if (proxy.active) {
    const matched = proxy.providers.find((p) => p.id === proxy.active);
    if (matched) return matched;
  }
  return proxy.providers.find((p) => p.installed) ?? proxy.providers[0] ?? null;
}

export function deviceInfo(snap: CapabilitiesSnapshot): DeviceInfo | null {
  return snap.data?.device ?? null;
}

export function baseDisplayVersion(snap: CapabilitiesSnapshot): string {
  return snap.data?.base?.product_version || snap.data?.base?.version || "";
}

export function baseUpstreamVersion(snap: CapabilitiesSnapshot): string {
  return snap.data?.base?.upstream || "";
}

export function isSr1010Chassis(snap: CapabilitiesSnapshot): boolean {
  if (snap.compat) return true;
  if (!snap.data) return true;
  return snap.data.device?.chassis === "sr1010";
}

export function deviceDisplayName(snap: CapabilitiesSnapshot, fallbackModel?: string): string {
  if (isSr1010Chassis(snap)) return tr("星云 MAX");
  return snap.data?.device?.model || fallbackModel || tr("路由器");
}

export function portNameByRole(snap: CapabilitiesSnapshot, role: "wan" | "wan2"): string | undefined {
  return snap.data?.device?.ports?.find((p) => p.role === role)?.name;
}

export function lanPortsOf(snap: CapabilitiesSnapshot): DevicePortInfo[] {
  return snap.data?.device?.ports?.filter((p) => p.role === "lan") ?? [];
}

/** Format port counts grouped by max speed, e.g. "5 × 2.5G" or "1 × 2.5G + 3 × 1G". */
export function formatPortsSpec(ports?: DevicePortInfo[]): string {
  if (!ports?.length) return "";
  const groups = new Map<number, number>();
  let unknown = 0;
  for (const p of ports) {
    const speed = typeof p.max_speed_mbps === "number" && p.max_speed_mbps > 0 ? p.max_speed_mbps : 0;
    if (!speed) unknown++;
    else groups.set(speed, (groups.get(speed) ?? 0) + 1);
  }
  if (!groups.size) return tr("{0} 口", ports.length);
  const fmtSpeed = (mbps: number) =>
    mbps >= 1000
      ? `${mbps % 1000 === 0 ? mbps / 1000 : Number((mbps / 1000).toFixed(1))}G`
      : `${mbps}M`;
  const parts = [...groups.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([mbps, count]) => `${count} × ${fmtSpeed(mbps)}`);
  if (unknown > 0) parts.push(tr("{0} 口", unknown));
  return parts.join(" + ");
}

export type ReasonActionKind = "setup" | "password" | "preparing" | "error" | "unsupported" | "unknown";

export function reasonKind(reason?: string): ReasonActionKind {
  switch (reason) {
    case "not_enabled":
    case "not_installed":
    case "stopped":
      return "setup";
    case "needs_password":
    case "wrong_password":
      return "password";
    case "starting":
    case "not_checked":
      return "preparing";
    case "error":
      return "error";
    case "hardware":
    case "firmware":
    case "host":
      return "unsupported";
    default:
      return "unknown";
  }
}

export function defaultReasonMessage(entry: CapabilityEntry): string {
  if (entry.message) return entry.message;
  switch (reasonKind(entry.reason)) {
    case "preparing":
      return tr("正在准备");
    case "password":
      return entry.reason === "wrong_password" ? tr("原厂后台密码不正确，请重新填写") : tr("需要先填写原厂后台密码");
    case "setup":
      return entry.reason === "not_installed"
        ? tr("尚未安装所需组件")
        : entry.reason === "stopped"
          ? tr("服务已停止")
          : tr("该功能尚未开启");
    case "error":
      return tr("读取功能状态失败，请重试");
    default:
      return "";
  }
}

export function hasWirelessTelemetry(snap: CapabilitiesSnapshot): boolean {
  return isAnySupported(snap, ["mesh", "wifi_radio"]);
}

export function isModuleSupported(snap: CapabilitiesSnapshot, mod: string): boolean {
  switch (mod) {
    case "timeline":
      return isSupported(snap, "history");
    case "proxy":
      return isSupported(snap, "proxy");
    case "plugins":
      return isSupported(snap, "plugins");
    case "dns":
      return isAnySupported(snap, ["dns_filter", "dns_optimizer"]);
    case "policy":
      return isAnySupported(snap, ["device_schedule", "device_quota", "device_rate", "device_filter", "firewall"]);
    case "firewall":
      return isSupported(snap, "firewall");
    case "speed":
      return isSupported(snap, "speedtest");
    case "diagnose":
      return isSupported(snap, "diagnose");
    default:
      return true;
  }
}

export function isTabSupported(snap: CapabilitiesSnapshot, mod: string, tab: string): boolean {
  if (!isModuleSupported(snap, mod)) return false;
  if (mod === "hardware" && tab === "radio") return hasWirelessTelemetry(snap);
  if (mod === "topology" && tab === "floorplan") return hasWirelessTelemetry(snap);
  if (mod === "policy") {
    if (tab === "firewall") return isSupported(snap, "firewall");
    return isAnySupported(snap, ["device_schedule", "device_quota", "device_rate", "device_filter"]);
  }
  if (mod === "dns") {
    if (tab === "filter" || tab === "lists") return isSupported(snap, "dns_filter");
    if (tab === "resolver") return isSupported(snap, "dns_optimizer");
  }
  if (mod === "settings" && tab === "notifications") return isSupported(snap, "home_alerts");
  if (mod === "settings" && tab === "ai") return isSupported(snap, "ai_mcp");
  if (mod === "proxy") {
    const provider = activeProxyProvider(snap);
    if (provider?.installed && provider.adapter && provider.adapter !== "knet-proxy/1" && provider.adapter !== "zteclash/1") {
      return tab === "overview";
    }
  }
  return true;
}

export function isBuiltinSupported(snap: CapabilitiesSnapshot, builtinId: string): boolean {
  switch (builtinId) {
    case "wol":
      return isSupported(snap, "wol");
    case "ipv6":
      return isSupported(snap, "firewall");
    case "ai":
      return isSupported(snap, "ai_mcp");
    case "dns":
      return isSupported(snap, "dns_filter");
    case "dualwan":
      return isSupported(snap, "dual_wan");
    case "proxy":
      return isSupported(snap, "proxy");
    default:
      return true;
  }
}
