import { zte } from "../zteApi.ts";
import { tr } from "../../i18n/index.ts";
import { expectObject, httpRaw, isRecord } from "../../lib/http.ts";
import {
  parseFloorplanLayout,
  parsePinsRecord,
  type FloorplanLayoutConfig,
} from "../../features/topology/floorplan/floorplanCalc.ts";

function warnNonAbort(scope: string, err: unknown): void {
  if (err instanceof DOMException && err.name === "AbortError") return;
  if (err instanceof Error && err.name === "AbortError") return;
  console.warn(`[${scope}]`, err);
}

async function parseActionOk(res: Response): Promise<boolean> {
  if (!res.ok) return false;
  try {
    const raw: unknown = await res.json();
    return isRecord(raw) && raw.ok === true;
  } catch (err) {
    warnNonAbort("parseActionOk", err);
    return false;
  }
}

export async function sendLiveClientAlias(mac: string, alias: string): Promise<boolean> {
  try {
    const res = await httpRaw("/api/v1/clients/alias", {
      signal: AbortSignal.timeout(10000),
      method: "POST",
      body: { mac, alias },
    });
    return await parseActionOk(res);
  } catch (err) {
    warnNonAbort("sendLiveClientAlias", err);
    return false;
  }
}

export interface SpeedSample {
  ms: number;
  mbps: number;
}

export interface LiveSpeedHistoryItem {
  downSamples?: SpeedSample[];
  upSamples?: SpeedSample[];
  id: string;
  type: "lan" | "wan" | "proxy";
  timestamp: string;
  tsMs?: number;
  downMbps: number;
  upMbps: number | null;
  /** Data the test itself used; absent on older records. */
  downBytes?: number;
  upBytes?: number;
  latencyMs: number;
  jitterMs: number;
  target: string;
  room?: string;
  pointX?: number;
  pointY?: number;
  device?: string;
  note?: string;
  source?: string;
}

export type FloorplanPinsPayload = Record<string, { x: number; y: number }>;

/** The router keeps the plan, so that every phone and computer shows the same one. */
export interface FloorplanDocument {
  layout: FloorplanLayoutConfig | null;
  pins: FloorplanPinsPayload;
}

export async function fetchFloorplan(): Promise<FloorplanDocument> {
  const data = await zte<{ layout?: unknown; pins?: unknown }>("floorplan");
  return { layout: parseFloorplanLayout(data.layout), pins: parsePinsRecord(data.pins) };
}

export async function saveFloorplan(doc: FloorplanDocument): Promise<void> {
  await zte("floorplan", "PUT", { ...(doc.layout ? { layout: doc.layout } : {}), pins: doc.pins });
}

export interface SpeedHistoryResponse {
  ok: boolean;
  items?: LiveSpeedHistoryItem[];
  error?: string;
}

export async function fetchSpeedHistory(): Promise<SpeedHistoryResponse> {
  try {
    const res = await httpRaw("/api/v1/speed-history", { cache: "no-store" });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = expectObject(await res.json(), tr("测速历史"));
    return { ok: true, items: Array.isArray(data.items) ? (data.items as LiveSpeedHistoryItem[]) : [] };
  } catch (e) {
    warnNonAbort("fetchSpeedHistory", e);
    return { ok: false, error: e instanceof Error ? e.message : tr("网络请求失败") };
  }
}

export async function addSpeedHistory(
  item: Omit<LiveSpeedHistoryItem, "id" | "timestamp" | "tsMs">
): Promise<SpeedHistoryResponse> {
  try {
    const res = await httpRaw("/api/v1/speed-history", {
      method: "POST",
      body: item as Record<string, unknown>,
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = expectObject(await res.json(), tr("保存测速历史"));
    return { ok: true, items: Array.isArray(data.items) ? (data.items as LiveSpeedHistoryItem[]) : [] };
  } catch (e) {
    warnNonAbort("addSpeedHistory", e);
    return { ok: false, error: e instanceof Error ? e.message : tr("保存失败") };
  }
}

export async function deleteSpeedHistory(id?: string, clearAll = false): Promise<SpeedHistoryResponse> {
  try {
    const url = id
      ? `/api/v1/speed-history?id=${encodeURIComponent(id)}`
      : clearAll
        ? "/api/v1/speed-history?all=1"
        : "";
    if (!url) return { ok: false, error: tr("缺少删除参数") };
    const res = await httpRaw(url, { method: "DELETE" });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = expectObject(await res.json(), tr("删除测速历史"));
    return { ok: true, items: Array.isArray(data.items) ? (data.items as LiveSpeedHistoryItem[]) : [] };
  } catch (e) {
    warnNonAbort("deleteSpeedHistory", e);
    return { ok: false, error: e instanceof Error ? e.message : tr("删除失败") };
  }
}
