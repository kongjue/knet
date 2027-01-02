import { useContext, useEffect, useState, type ReactNode } from "react";
import { DualAreaChart } from "../../components/v5/primitives/Charts";
import { fmtCompactRate } from "../../components/v5/ConsolePrimitives";
import { classifyAppCategory } from "../../engine/appCategory";
import { LiveRefresh, pollVisible } from "../../engine/visiblePolling";
import { zte } from "../../engine/zteApi";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { tr } from "../../i18n";
import { fmtBytes } from "../../lib/format";
import type { EnrichedClient } from "./deviceInfo";

export const card = "u5-m-card shrink-0 p-4 md:border md:border-[var(--u5-hairline)] md:shadow-none";

/** Reads one router answer again and again while the page is visible. Undefined until the first one, or while the path is null. */
export function usePolled<T>(path: string | null, everyMs: number) {
  const live = useContext(LiveRefresh);
  const [got, setGot] = useState<{ path: string; data?: T; failed?: boolean }>();
  useEffect(() => {
    if (!path) return;
    let request: AbortController;
    return pollVisible(async () => {
      request = new AbortController();
      try {
        const data = await zte<T>(path, "GET", undefined, request.signal);
        setGot({ path, data });
      } catch {
        if (!request.signal.aborted) setGot((old) => (old?.path === path && old.data ? old : { path, failed: true }));
      }
    }, () => request?.abort(), everyMs, live);
  }, [path, everyMs, live]);
  return path && got?.path === path ? got : undefined;
}

export type Window = "1h" | "6h" | "24h";
export interface RateHistory { end: string; step_s: number; down_bps: number[]; up_bps: number[] }

/** Rates the router recorded for this device; slots without a sample stay empty. */
export function Throughput({ c, win }: { c: EnrichedClient; win: Window }) {
  const compact = useCompactLayout();
  const got = usePolled<RateHistory>(`metrics/device/${encodeURIComponent(c.mac)}?window=${win}`, win === "1h" ? 10000 : 60000);
  const h = got?.data;
  const mbps = (list?: number[]) => (list ?? []).map((v) => (v < 0 ? -1 : v / 1e6));
  const total = (list?: number[]) => (list ?? []).reduce((n, v) => n + Math.max(0, v), 0) * (h?.step_s ?? 0) / 8;
  // The chart starts at the first sample, so a router that just started still fills the whole width.
  const size = h?.down_bps.length ?? 0;
  const first = Math.max(0, h?.down_bps.findIndex((v, i) => v >= 0 || (h.up_bps[i] ?? -1) >= 0) ?? 0);
  const n = size - first;
  // A short series repeats each sample over several bars instead of leaving wide gaps.
  const wide = n ? Math.ceil((compact ? 60 : 120) / n) : 1;
  const bars = (list?: number[]) => mbps(list).slice(first).flatMap((v) => Array<number>(wide).fill(v));
  const at = (i: number) => new Date(Date.parse(h!.end) - (n - 1 - i) * h!.step_s * 1000).toTimeString().slice(0, win === "1h" ? 8 : 5);
  const times = Array.from({ length: n * wide }, (_, i) => at(Math.floor(i / wide)));
  const labels = n ? [0, 0.25, 0.5, 0.75].filter((f) => !compact || f !== 0.25 && f !== 0.75).map((f) => at(Math.round(f * (n - 1))).slice(0, 5)).concat(tr("现在")) : [];
  const text = (list: number[] | undefined, rate?: number) => `${h ? fmtBytes(total(list)) : "—"} (${c.online ? fmtCompactRate(rate) : "—"})`;
  return (
    <section className={card}>
      <div className="mb-3 flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between">
        <span className="flex items-center gap-2 whitespace-nowrap text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
          {tr("实时与近期吞吐")}
          {c.info?.rate_source !== "wifi" && <span className="u5-badge bg-[var(--u5-subtle)] font-normal text-[var(--u5-ink-2)]">{tr("估算")}</span>}
        </span>
        <span className="u5-mono flex flex-wrap gap-x-4 gap-y-1 text-[length:var(--u5-fs-sm)]">
          <span className="whitespace-nowrap text-[var(--rate-up)]">{tr("上行")} {text(h?.up_bps, c.txMbps)}</span>
          <span className="whitespace-nowrap text-[var(--rate-down)]">{tr("下行")} {text(h?.down_bps, c.rxMbps)}</span>
        </span>
      </div>
      <DualAreaChart downSeries={bars(h?.down_bps)} upSeries={bars(h?.up_bps)} stretch={n > 0 && (!compact || n * wide <= 120)} timeLabels={times} xLabels={labels} height={compact ? 124 : 176} />
      {got?.failed && <p className="mt-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("暂时读不到流量记录")}</p>}
    </section>
  );
}

interface DnsRow { time: string; domain: string; action: string; reason?: string }

const isBlocked = (r: DnsRow) => r.action === "blocked" || r.action === "blacklisted";

const colors = ["var(--u5-blue)", "color-mix(in srgb, var(--u5-blue) 62%, var(--u5-ok))", "var(--u5-ok)", "var(--u5-warn)", "var(--u5-ink-3)"];

function List({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className={`${card} flex min-w-0 flex-col`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{title}</span>
        <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{note}</span>
      </div>
      {children}
    </section>
  );
}

/** What the device asked the router's DNS for. Traffic per site is not known here, so shares count queries. */
export function Domains({ mac }: { mac: string }) {
  const got = usePolled<{ entries?: DnsRow[] | null }>(`adblock/logs?limit=500&device=${encodeURIComponent(mac)}`, 10000);
  const rows = got?.data?.entries ?? [];
  const apps = new Map<string, { label: string; count: number }>();
  const hosts = new Map<string, { count: number; blocked: boolean; time: string }>();
  for (const r of rows) {
    const app = classifyAppCategory(r.domain);
    const a = apps.get(app.id) ?? { label: app.label, count: 0 };
    a.count++;
    apps.set(app.id, a);
    const h = hosts.get(r.domain) ?? { count: 0, blocked: isBlocked(r), time: r.time };
    h.count++;
    hosts.set(r.domain, h);
  }
  const top = [...apps.values()].sort((a, b) => b.count - a.count).slice(0, 5);
  const recent = [...hosts].slice(0, 8);
  if (!rows.length) {
    return <List title={tr("访问的域名")} note="">
      <p className="text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">{!got ? tr("正在读取…") : got.failed ? tr("暂时读不到 DNS 记录") : tr("最近没有这台设备的 DNS 查询")}</p>
    </List>;
  }
  return (
    <div className="grid shrink-0 grid-cols-1 gap-3 lg:grid-cols-12 lg:gap-4">
      <div className="grid lg:col-span-5">
        <List title={tr("应用分布")} note={tr("按最近 {0} 次 DNS 查询", rows.length)}>
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--u5-subtle)]">
            {top.map((a, i) => <span key={a.label} style={{ width: `${a.count * 100 / rows.length}%`, background: colors[i] }} />)}
          </div>
          <div className="mt-2 flex flex-1 flex-col">
            {top.map((a, i) => (
              <div key={a.label} className="flex min-h-9 max-h-14 flex-1 items-center justify-between text-[length:var(--u5-fs-base)]">
                <span className="flex items-center gap-2 text-[var(--u5-ink)]"><span className="h-2 w-2 rounded-full" style={{ background: colors[i] }} />{a.label}</span>
                <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{tr("{0} 次", a.count)} ({(a.count * 100 / rows.length).toFixed(0)}%)</span>
              </div>
            ))}
          </div>
        </List>
      </div>
      <div className="grid min-w-0 lg:col-span-7">
        <List title={tr("最近访问的域名")} note={tr("来自路由器的 DNS 记录")}>
          <div className="divide-y divide-[var(--u5-hairline)]">
            {recent.map(([host, h]) => (
              <div key={host} className="flex min-h-8 items-center gap-3 text-[length:var(--u5-fs-sm)]">
                <time className="u5-mono shrink-0 text-[var(--u5-ink-3)]">{new Date(h.time).toTimeString().slice(0, 8)}</time>
                <span className="min-w-0 flex-1 truncate text-[var(--u5-ink)]" title={host}>{host}</span>
                <span className="shrink-0 text-[var(--u5-ink-3)]">{classifyAppCategory(host).label}</span>
                <span className={`u5-mono shrink-0 ${h.blocked ? "text-[var(--u5-bad)]" : "text-[var(--u5-ink-2)]"}`}>{h.blocked ? tr("已拦截") : tr("{0} 次", h.count)}</span>
              </div>
            ))}
          </div>
        </List>
      </div>
    </div>
  );
}
