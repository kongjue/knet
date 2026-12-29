import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { LiveRefresh, pollVisible } from "../../engine/visiblePolling";
import { errText, zte } from "../../engine/zteApi";
import { tr, localeTag } from "../../i18n";

export interface Filter {
  enabled: boolean;
  paused: boolean;
  paused_until?: string;
  pause_remaining_seconds: number;
  capture_active: boolean;
  real_running: boolean;
  last_error?: string;
  blocked_today: number;
  allowed_today: number;
  errors_today: number;
  recovered_today: number;
  blocklist_domains: number;
  blacklist_domains: number;
  whitelist_domains: number;
}
export type Status = { safe_mode: boolean; recovery?: { safe_mode: boolean }; adblock: Filter };
export type ListName = "whitelist" | "blacklist";
export type Manual = Record<ListName, string[] | null>;
export interface Entry {
  time: string;
  domain: string;
  client: string;
  device_mac?: string;
  action: string;
  qtype: number;
  rcode: number;
  reason?: string;
  elapsed_ms?: number;
  cached?: boolean;
  retried?: boolean;
  policy?: {
    filtering: boolean;
    action: string;
    reason?: string;
    list?: { generation: number; sources?: number; slot?: number; updated?: string };
  };
}
export interface Feed {
  count: number;
  exceptions: number;
  skipped: number;
  hours: number;
  updated?: string;
  next_refresh?: string;
  online?: boolean;
  disabled?: boolean;
  preset?: string;
  url?: string;
  bytes?: number;
  error?: string;
  decision?: string;
  reason?: string;
  matches?: number[];
  preview?: string;
  added?: number;
  removed?: number;
  merged?: number;
}
export interface Feeds extends Feed {
  undo?: boolean;
  sources: Record<string, Feed>;
  presets: Array<{
    id: string;
    name?: string;
    description?: string;
    recommended?: boolean;
    category?: string;
    rule_hint?: number;
    size_hint_kb?: number;
    tags?: string[];
    warning?: string;
    homepage?: string;
    url: string;
  }>;
  meta: {
    auto_refresh: boolean;
    refresh_hours: number;
    next_refresh?: string;
    max_lists: number;
    max_rules: number;
    max_list_bytes: number;
    merged_rules: number;
    merged_block: number;
    merged_allow: number;
    flash_used_bytes: number;
    flash_budget_bytes: number;
    plugin_free_bytes?: number;
    plugin_floor_bytes?: number;
    busy?: boolean;
    progress?: string;
    bundles?: Array<{
      id: string;
      name: string;
      description: string;
      preset_ids: string[];
      recommended?: boolean;
      rule_hint?: number;
    }>;
  };
}

export function hostOnly(url?: string) {
  try {
    return new URL(url ?? "").hostname;
  } catch {
    return "";
  }
}
export function safe(text = "") {
  return text.replace(/https?:\/\/[^\s"'<>]+/gi, (raw) => hostOnly(raw) || tr("订阅地址已隐藏"));
}
export const stamp = (iso: string) =>
  new Date(iso).toLocaleString(localeTag(), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
export const count = (n: number) => n.toLocaleString(localeTag());
export const pct = (n: number) => (100 * n).toFixed(1) + "%";
export function clean(input: string) {
  const value = input.toLowerCase().trim();
  return value.endsWith(".") && !value.endsWith("..") ? value.slice(0, -1) : value;
}
export const isBlock = (action: string) => action === "blocked" || action === "blacklisted";
export const reasons: Record<string, string> = {
  "user whitelist": tr("在白名单里"),
  "user blacklist": tr("在黑名单里"),
  "list exception": tr("规则里的例外"),
  "imported list": tr("规则列表"),
  "global adblock pause": tr("过滤已暂停"),
  "list match": tr("基础列表"),
  "lan host": tr("本地解析"),
};

export async function request<T>(path: string, method = "GET", body?: unknown) {
  try {
    // Downloads and multi-server probes can take longer than a normal panel read.
    return await zte<T>(path, method, body, method === "POST" ? AbortSignal.timeout(120_000) : undefined);
  } catch (err) {
    throw new Error(safe(errText(err)), { cause: err });
  }
}

export function addDomains(list: ListName, domains: string[]) {
  return request("adblock/" + list, "POST", domains.length === 1 ? { domain: domains[0] } : { domains });
}

// One visible read loop per endpoint. Pausing interaction must not trigger a new
// read or shift a log row under the pointer. Writes invalidate older responses.
export function useRead<T>(path: string, interval = 30_000, paused = false) {
  const live = useContext(LiveRefresh);
  const [response, setResponse] = useState<{ path: string; value: T }>();
  const [error, setError] = useState("");
  const version = useRef(0);
  const last = useRef({ path: "", at: 0 });
  const put = useCallback(
    (value: T) => {
      version.current++;
      setResponse({ path, value });
      setError("");
    },
    [path],
  );
  const refresh = useCallback(async () => {
    const id = ++version.current;
    last.current = { path, at: Date.now() };
    try {
      const value = await request<T>(path);
      if (id === version.current) put(value);
    } catch (e) {
      if (id === version.current) setError(errText(e));
    }
  }, [path, put]);

  useEffect(() => {
    const stop = pollVisible(
      async () => {
        if (last.current.path === path && (paused || Date.now() - last.current.at < interval)) return;
        await refresh();
      },
      () => {},
      interval,
      live && !paused,
    );
    return stop;
  }, [path, interval, live, paused, refresh]);
  useEffect(
    () => () => {
      version.current++;
      last.current.path = "";
    },
    [path],
  );
  return { data: response?.path === path ? response.value : undefined, error, refresh, put };
}
