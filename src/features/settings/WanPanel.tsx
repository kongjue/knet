import type React from "react";
import { useMetrics } from "../../hooks/useMetrics";
import type { HistoryEvent, HistoryPage } from "../../engine/historyEvents";
import { zte } from "../../engine/zteApi.ts";
import { tr } from "../../i18n";
import { fmtUptimeZh } from "../../components/v5/ConsolePrimitives";
import { IspCarrierLogo } from "../../components/IspCarrierLogo";
import { wanLineState } from "../../engine/wanState.ts";
import { Empty, Section, useRouterData } from "../zte/ui";

const time = (ms: number) => new Date(ms).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const START = new Set(["wan_down", "wan_cut"]);
const END: Record<string, string> = { wan_up: "wan_down", wan_reach: "wan_cut" };

interface Entry { id: string; line: string; kind: string; start: number; end?: number; from?: string; to?: string }

/** Joins the start and the end of each outage; newest first. */
function outages(events: HistoryEvent[]): Entry[] {
  const out: Entry[] = [];
  const open = new Map<string, Entry>();
  for (const e of [...events].sort((a, b) => a.ts - b.ts)) {
    if (!e.kind.startsWith("wan_")) continue;
    const line = e.line ?? "";
    if (START.has(e.kind)) {
      const entry = { id: e.id, line, kind: e.kind, start: e.ts };
      open.set(line + e.kind, entry);
      out.push(entry);
    } else if (END[e.kind]) {
      const key = line + END[e.kind];
      const began = open.get(key);
      if (began) began.end = e.ts;
      else out.push({ id: e.id, line, kind: END[e.kind], start: e.dur ? e.ts - e.dur * 1000 : e.ts, end: e.ts });
      open.delete(key);
    } else out.push({ id: e.id, line, kind: e.kind, start: e.ts, from: e.from, to: e.to });
  }
  return out.reverse();
}

async function load(): Promise<{ events: HistoryEvent[]; since: number }> {
  const since = Date.now() - 90 * 86_400_000;
  const events: HistoryEvent[] = [];
  let until = 0;
  let first = 0;
  // Device events fill most of a page, so a few pages are read.
  for (let i = 0; i < 6; i++) {
    const page = await zte<HistoryPage>(`home-history?limit=500&since=${since}${until ? `&until=${until}` : ""}`);
    events.push(...page.events.filter((e) => e.kind.startsWith("wan_")));
    first = page.since;
    if (!page.next) break;
    until = page.next;
  }
  return { events, since: first };
}

export function WanPanel() {
  const metrics = useMetrics();
  const { data, error } = useRouterData(load, 60_000);
  const kinds: Record<string, string> = { wan_down: tr("宽带断开"), wan_cut: tr("连着但上不了网"), wan_ip: tr("公网地址变化") };
  const carriers: Record<string, string> = { mobile: tr("中国移动"), unicom: tr("中国联通"), telecom: tr("中国电信") };
  const list = outages(data?.events ?? []);
  const kv = (label: string, value: React.ReactNode, note?: string, cls = "") => (
    <div className="flex min-w-0 items-start justify-between gap-3">
      <span className="shrink-0 text-[var(--u5-ink-3)]">{label}</span>
      <span className="min-w-0 text-right">
        <span className={`block font-medium [overflow-wrap:anywhere] ${cls || "text-[var(--u5-ink)]"}`}>{value}</span>
        {note && <span className="block text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{note}</span>}
      </span>
    </div>
  );
  return <>
    {!metrics && <Section flatFrom="md" title={tr("外网宽带")}><Empty>{tr("正在读取…")}</Empty></Section>}
    {metrics?.lines.map((l) => (
      <Section
        flatFrom="md"
        key={l.id}
        title={<span className="flex items-center gap-2"><IspCarrierLogo carrierId={l.carrier} size={18} />{l.id.toUpperCase()} · {carriers[l.carrier ?? ""] ?? tr("互联网")}</span>}
        actions={
          (() => {
            const st = wanLineState(l);
            const cls = st === "up" ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]" : st === "down" ? "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]" : "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]";
            return <span className={`u5-badge ${cls}`}>{st === "up" ? tr("已连接") : st === "down" ? tr("未连接") : tr("状态未知")}</span>;
          })()
        }
      >
        <div className="grid grid-cols-1 gap-x-8 gap-y-2.5 py-1 text-[length:var(--u5-fs-sm)] sm:grid-cols-2">
          {kv("IPv4", <span className="u5-mono">{l.ipv4 || "—"}</span>, l.ipv4 && !l.public ? tr("运营商内网地址，外网不能直接访问") : undefined)}
          {kv("IPv6", <span className="u5-mono">{l.ipv6 || "—"}</span>)}
        </div>
      </Section>
    ))}
    <Section flatFrom="md" title={tr("断线与变化")} meta={list.length ? tr("{0} 条", list.length) : undefined}
      actions={data?.since ? <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("记录自 {0}", time(data.since))}</span> : undefined}>
      <div className="divide-y divide-[var(--u5-hairline)] border-t border-[var(--u5-hairline)]">
        {list.map((e) => (
          <div key={e.id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2.5">
            <span className={`text-[length:var(--u5-fs-base)] font-medium ${e.kind === "wan_ip" ? "text-[var(--u5-ink)]" : "text-[var(--u5-bad)]"}`}>{e.line.toUpperCase()} {kinds[e.kind] ?? e.kind}</span>
            <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
              {time(e.start)}
              {e.kind === "wan_ip" ? ` · ${e.from || "—"} → ${e.to || "—"}` : e.end ? ` · ${tr("持续 {0}", fmtUptimeZh(Math.max(1, Math.round((e.end - e.start) / 1000))))} · ${tr("已恢复")}` : ` · ${tr("未恢复")}`}
            </span>
          </div>
        ))}
        {!list.length && <Empty>{error ? tr("暂时读不到断线记录") : data ? tr("没有断线记录") : tr("正在读取…")}</Empty>}
      </div>
    </Section>
  </>;
}
