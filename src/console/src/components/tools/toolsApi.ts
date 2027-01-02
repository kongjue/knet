import { tr } from "../../i18n/index.ts";
import { expectObject, HttpError, httpGet } from "../../lib/http";

export class ToolError extends HttpError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "ToolError";
  }
}

function wrapToolError(err: unknown): never {
  if (err instanceof HttpError) {
    const msg = err.message && err.message.length < 120 ? err.message : err.status === 429 ? tr("正在处理上一个请求") : tr("请求失败");
    throw new ToolError(err.status, msg);
  }
  throw err;
}

function validateJsonShape<T>(raw: unknown, label: string): T {
  if (Array.isArray(raw)) return raw as unknown as T;
  return expectObject(raw, label) as unknown as T;
}

export async function getJSON<T>(url: string, signal?: AbortSignal): Promise<T> {
  try {
    return await httpGet<T>(url, {
      cache: "no-store",
      signal,
      parse: (raw) => validateJsonShape<T>(raw, tr("工具接口响应")),
    });
  } catch (err) {
    wrapToolError(err);
  }
}

export function errorText(e: unknown): string {
  if (e instanceof DOMException && e.name === "AbortError") return tr("已取消");
  return e instanceof Error && e.message ? e.message : tr("请求失败");
}

// ---- audit ----

export type AuditLevel = "info" | "notice" | "warn" | "critical";
export interface AuditEvent {
  id: string;
  ts: number;
  category: string;
  level: AuditLevel;
  summary: string;
  fields?: Record<string, string>;
}
