import { useState } from "react";
import { DomainBrandIcon, resolveDomainBrand } from "../../components/v5/DomainBrandIcon";
import { IconRefresh, IconSearch, IconX } from "../../components/v5/KubaiIcons";
import { CapsuleSeg } from "../../components/v5/ConsolePrimitives";
import { classifyAppCategory } from "../../engine/appCategory";
import { tr } from "../../i18n";
import { fmtBytesCompact } from "../../lib/format";
import { usePolled, type RateHistory } from "./ClientActivity";

export type DomainWindow = "1h" | "6h" | "24h" | "7d";

interface Hit { h: string; n: number; b: number; last: number }
interface Slot { at: number; secs: number; queries: number; blocked: number; more: number; domains: Hit[] }
interface Archive { since: number; days: number; count: number; queries: number; blocked: number; slots: Slot[]; domains: Hit[] }

const pad = (n: number) => String(n).padStart(2, "0");
const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const day = (d: Date) => `${d.getMonth() + 1}-${pad(d.getDate())}`;

function slotLabel(s: Slot) {
  const from = new Date(s.at), to = new Date(s.at + s.secs * 1000);
  return `${sameDay(from, new Date()) ? "" : day(from) + " "}${clock(from)}–${clock(to)}`;
}

function lastLabel(ms: number) {
  const d = new Date(ms);
  return sameDay(d, new Date()) ? clock(d) : `${day(d)} ${clock(d)}`;
}

/** Bytes the router counted for this device between from and to, or undefined when it has no sample there. */
function bytesBetween(h: RateHistory | undefined, list: "down_bps" | "up_bps", from: number, to: number) {
  if (!h) return undefined;
  const series = h[list], end = Date.parse(h.end), step = h.step_s * 1000;
  let sum = 0, seen = false;
  series.forEach((v, i) => {
    const at = end - (series.length - 1 - i) * step;
    if (at < from || at >= to || v < 0) return;
    seen = true;
    sum += v * h.step_s / 8;
  });
  return seen ? sum : undefined;
}

const bytes = (v: number | undefined) => (v == null ? "—" : fmtBytesCompact(v));

/** Which sites the device looked up, slot by slot, from the router's DNS archive. Counts are queries, not traffic. */
export function ClientDomains({ mac, win }: { mac: string; win: DomainWindow }) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"slots" | "domains">("slots");
  const [limit, setLimit] = useState(30);
  const id = encodeURIComponent(mac);
  const got = usePolled<Archive>(`metrics/device/${id}/domains?window=${win}`, win === "1h" ? 30000 : 60000);
  // The rate history covers 24 hours at most, so a week shows no traffic.
  const rates = usePolled<RateHistory>(win === "7d" ? null : `metrics/device/${id}?window=${win}`, 60000)?.data;
  const a = got?.data;
  const q = query.trim().toLowerCase();
  const match = (d: Hit) => !q || d.h.toLowerCase().includes(q);
  const slots = (a?.slots ?? []).map((s) => ({ ...s, domains: s.domains.filter(match) })).filter((s) => !q || s.domains.length);
  const ranked = (a?.domains ?? []).filter(match);
  const total = (list: "down_bps" | "up_bps") => bytesBetween(rates, list, 0, Infinity);
  const top = Math.max(1, ranked[0]?.n ?? 1);
  const shownSlots = slots.slice(0, limit);
  const shownDomains = ranked.slice(0, limit);
  const empty = "rounded-[var(--u5-r-panel)] border border-[var(--u5-border)] bg-[var(--u5-surface)] py-12 text-center text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]";
  const more = (left: number) => left > 0 && (
    <button type="button" onClick={() => setLimit((n) => n + 30)} className="u5-btn u5-btn-secondary mx-auto">
      {tr("展开更多 ({0})", left)}
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-w-0 items-center gap-2 lg:justify-end">
        <div className="u5-search min-w-0 flex-1 lg:w-[240px] lg:flex-initial">
          <IconSearch size={15} className="shrink-0 text-[var(--u5-ink-3)]" />
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜域名")} aria-label={tr("筛选访问域名")} />
          {query && (
            <button type="button" aria-label={tr("清空筛选")} onClick={() => setQuery("")} className="shrink-0 text-[var(--u5-ink-3)] hover:text-[var(--u5-ink)]">
              <IconX size={13} />
            </button>
          )}
        </div>
        <CapsuleSeg<"slots" | "domains"> className="shrink-0 [&>button]:!px-3" value={view} onChange={(v) => { setView(v); setLimit(30); }}
          options={[{ id: "slots", label: tr("时间线") }, { id: "domains", label: tr("域名排行") }]} />
      </div>

      <div className="u5-m-card grid grid-cols-2 gap-y-3 py-3 text-center sm:grid-cols-4 md:border md:border-[var(--u5-hairline)] md:shadow-none">
        {([
          [tr("窗口下行"), a ? bytes(total("down_bps")) : "—", "text-[var(--rate-down)]"],
          [tr("窗口上行"), a ? bytes(total("up_bps")) : "—", "text-[var(--rate-up)]"],
          [tr("拦截次数"), a ? tr("{0} 次", a.blocked) : "—", a?.blocked ? "text-[var(--u5-bad)]" : "text-[var(--u5-ink)]"],
          [tr("命中域名 / 归档"), a ? <><span className="whitespace-nowrap">{tr("{0} 个", a.count)}</span> / <span className="whitespace-nowrap">{tr("{0} 天", a.days)}</span></> : "—", "text-[var(--u5-ink)]"],
        ] as const).map(([label, value, tone]) => (
          <div key={label} className="px-1.5">
            <div className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{label}</div>
            <div className={`u5-mono mt-0.5 text-[length:var(--u5-fs-md)] font-semibold [text-wrap:balance] ${tone}`}>{value}</div>
          </div>
        ))}
      </div>

      {!a && got?.failed ? (
        <div className="rounded-[var(--u5-r-panel)] border border-[var(--u5-bad)]/25 bg-[var(--u5-bad-soft)] px-4 py-8 text-center text-[length:var(--u5-fs-base)] text-[var(--u5-bad)]">
          {tr("暂时读不到访问记录")}
        </div>
      ) : !a ? (
        <div className="flex items-center justify-center gap-2 py-16 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">
          <IconRefresh size={15} className="animate-spin text-[var(--u5-blue)]" />
          <span>{tr("正在读取 {0} 访问归档…", win)}</span>
        </div>
      ) : view === "slots" ? (
        slots.length === 0 ? (
          <div className={empty}>{q ? tr("近 {0} 无「{1}」记录", win, query.trim()) : tr("近 {0} 无访问记录", win)}</div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="u5-m-card divide-y divide-[var(--u5-hairline)] overflow-hidden md:border md:border-[var(--u5-hairline)] md:shadow-none">
              {shownSlots.map((slot) => {
                const end = slot.at + slot.secs * 1000;
                return (
                  <div key={slot.at} className="flex flex-col gap-2 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--u5-fs-sm)]">
                      <div className="flex items-center gap-2">
                        <span className="u5-mono font-semibold text-[var(--u5-ink)]">{slotLabel(slot)}</span>
                        <span className="u5-badge bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]">{slot.secs < 3600 ? tr("10 分钟片") : tr("小时片")}</span>
                        <span className="u5-mono text-[var(--u5-ink-3)]">{tr("{0} 次查询", slot.queries)}</span>
                        {slot.blocked > 0 && <span className="u5-mono text-[var(--u5-bad)]">{tr("拦截 {0}", slot.blocked)}</span>}
                      </div>
                      <div className="u5-mono flex items-center gap-3">
                        <span className="text-[var(--rate-up)]">↑ {bytes(bytesBetween(rates, "up_bps", slot.at, end))}</span>
                        <span className="text-[var(--rate-down)]">↓ {bytes(bytesBetween(rates, "down_bps", slot.at, end))}</span>
                      </div>
                    </div>
                    {slot.domains.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {slot.domains.map((d) => {
                          const brand = resolveDomainBrand(d.h);
                          const blocked = d.b > 0 && d.b >= d.n;
                          return (
                            <button key={d.h} type="button" onClick={() => setQuery(d.h)}
                              title={`${brand ? `${brand.name} / ` : ""}${d.h} (${tr("{0} 次", d.n)}${d.b ? ` / ${tr("拦截 {0}", d.b)}` : ""})`}
                              className="inline-flex max-w-full items-center gap-1.5 rounded-[var(--u5-r-xs)] border border-[var(--u5-border)] bg-[var(--u5-subtle)]/55 px-2.5 py-1 text-[length:var(--u5-fs-sm)] transition hover:border-[var(--u5-blue)]/50 hover:bg-[var(--u5-selected)]/40">
                              <DomainBrandIcon host={d.h} size={14} />
                              <span className={`u5-mono max-w-[260px] truncate ${blocked ? "text-[var(--u5-bad)] line-through decoration-[var(--u5-bad)]/50" : "text-[var(--u5-ink)]"}`}>{d.h}</span>
                              <span className="u5-mono shrink-0 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{d.n}</span>
                            </button>
                          );
                        })}
                        {!q && slot.more > 0 && (
                          <span className="inline-flex items-center px-1.5 py-1 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("另 {0} 个域名", slot.more)}</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {more(slots.length - limit)}
          </div>
        )
      ) : ranked.length === 0 ? (
        <div className={empty}>{q ? tr("近 {0} 无「{1}」记录", win, query.trim()) : tr("暂无域名统计记录")}</div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="divide-y divide-[var(--u5-hairline)] overflow-hidden rounded-[var(--u5-r-panel)] border border-[var(--u5-border)] bg-[var(--u5-surface)]">
            {shownDomains.map((d) => {
              const pct = Math.max(2, Math.round((d.n / top) * 100));
              const brand = resolveDomainBrand(d.h);
              const blocked = d.b > 0 && d.b >= d.n;
              return (
                <div key={d.h} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[length:var(--u5-fs-sm)] transition hover:bg-[var(--u5-hover)]/50">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center"><DomainBrandIcon host={d.h} size={16} /></span>
                    <div className="min-w-0 flex-1">
                      <div className="u5-mono truncate font-medium text-[var(--u5-ink)]" title={d.h}>{d.h}</div>
                      <div className="mt-0.5 flex flex-nowrap items-center gap-2 overflow-hidden text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                        <span className="shrink-0 whitespace-nowrap font-medium text-[var(--u5-ink-2)]">{brand?.name ?? classifyAppCategory(d.h).label}</span>
                        {blocked && <span className="u5-badge shrink-0 bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]">{tr("已拦截")}</span>}
                        <span className="u5-mono shrink-0 whitespace-nowrap">{lastLabel(d.last)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="hidden w-[160px] shrink-0 md:block">
                    <div className="h-[5px] w-full overflow-hidden rounded-full bg-[var(--u5-subtle)]">
                      <div className={`h-full rounded-full ${blocked ? "bg-[var(--u5-bad)]" : "bg-[var(--u5-ok)]"}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <div className="u5-mono shrink-0 whitespace-nowrap text-right">
                    <div className={`font-semibold ${blocked ? "text-[var(--u5-bad)]" : "text-[var(--u5-ink)]"}`}>{tr("{0} 次", d.n)}</div>
                    {d.b > 0 && !blocked && <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-bad)]">{tr("拦截 {0}", d.b)}</div>}
                  </div>
                </div>
              );
            })}
          </div>
          {more(ranked.length - limit)}
        </div>
      )}
    </div>
  );
}
