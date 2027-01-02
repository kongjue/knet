import { useEffect, useMemo, useState } from "react";
import type { ApRadioNode } from "../../types/network";
import { ConnectionLogList } from "../../components/v5/ConnectionLogList";
import { IconRefresh } from "../../components/v5/KubaiIcons";
import { ConsoleSelect } from "../../components/v5/ConsolePrimitives";
import { historyEntry, type HistoryEvent, type HistoryPage } from "../../engine/historyEvents";
import type { LiveClientAuditEvent } from "../../engine/liveAdapter";
import { zte } from "../../engine/zteApi";
import { tr } from "../../i18n";
import { card, usePolled } from "./ClientActivity";
import type { EnrichedClient } from "./deviceInfo";

export type EventWindow = "24h" | "7d" | "30d" | "90d";
type Kind = "all" | "online" | "offline" | "roam" | "ip_change";

const DAY = 86_400_000;
const SPAN: Record<EventWindow, number> = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY, "90d": 90 * DAY };
const PAGE = 200;
const KINDS = new Set(["online", "offline", "roam", "ip_change"]);

const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (ms?: number) => {
  if (!ms || !Number.isFinite(ms)) return "-";
  const d = new Date(ms);
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const dayOf = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Online, offline, roaming and address changes of one device, day by day. */
export function ClientEvents({ client: c, apNodes, win, onWindow }: {
  client: EnrichedClient;
  apNodes: ApRadioNode[];
  win: EventWindow;
  onWindow: (w: EventWindow) => void;
}) {
  const [kind, setKind] = useState<Kind>("all");
  const [limit, setLimit] = useState(100);
  // Fixed per window, so the polled address stays the same between renders.
  const since = useMemo(() => Date.now() - SPAN[win], [win]);
  const path = `home-history?mac=${encodeURIComponent(c.mac)}&since=${since}&limit=${PAGE}`;
  const got = usePolled<HistoryPage>(path, 30000);
  // Older pages, read when the list is expanded past the first one.
  const [older, setOlder] = useState<{ path: string; events: HistoryEvent[]; next: number; busy?: boolean }>();
  const own = older?.path === path ? older : undefined;
  useEffect(() => setLimit(100), [path, kind]);

  const first = got?.data;
  const seen = new Set<string>();
  const all = [...(first?.events ?? []), ...(own?.events ?? [])].filter((e) => KINDS.has(e.kind) && !seen.has(e.id) && !!seen.add(e.id));
  const events = all.filter((e) => kind === "all" || e.kind === kind);
  const next = own ? own.next : first?.next ?? 0;
  const shown = events.slice(0, limit);
  const groups: Array<{ day: string; events: LiveClientAuditEvent[] }> = [];
  for (const e of shown) {
    const ev = historyEntry(e).client!;
    const d = dayOf(e.ts);
    const last = groups[groups.length - 1];
    if (last?.day === d) last.events.push(ev);
    else groups.push({ day: d, events: [ev] });
  }

  const loadMore = async () => {
    setLimit((n) => n + 100);
    if (events.length > limit + 100 || !next || own?.busy) return;
    setOlder({ path, events: own?.events ?? [], next, busy: true });
    try {
      const page = await zte<HistoryPage>(`${path}&until=${next}`);
      setOlder({ path, events: [...(own?.events ?? []), ...(page.events ?? [])], next: page.next });
    } catch {
      setOlder({ path, events: own?.events ?? [], next });
    }
  };

  const firstSeen = c.info?.first_seen ? Date.parse(c.info.first_seen) : undefined;
  const onlineSince = c.online && c.uptimeSec ? Date.now() - c.uptimeSec * 1000 : undefined;
  const left = events.length - limit;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ConsoleSelect<Kind> pill ariaLabel={tr("筛选事件类型")} value={kind} onChange={setKind}
          options={[
            { value: "all", label: tr("全部事件") },
            { value: "online", label: tr("仅看上线") },
            { value: "offline", label: tr("仅看离线") },
            { value: "roam", label: tr("仅看漫游") },
            { value: "ip_change", label: tr("仅看 IP 变更") },
          ]} />
      </div>

      {first && (
        <div className="u5-mono flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
          <span>{[firstSeen ? tr("首次 {0}", stamp(firstSeen)) : "", onlineSince ? tr("本次上线 {0}", stamp(onlineSince)) : c.online ? "" : tr("已离线")].filter(Boolean).join(" / ")}</span>
          <span>{tr("{0} 条记录", events.length)}{next ? "+" : ""}</span>
        </div>
      )}

      {!first && got?.failed ? (
        <div className="u5-m-card bg-[var(--u5-bad-soft)] px-4 py-8 text-center text-[length:var(--u5-fs-base)] text-[var(--u5-bad)]">
          {tr("暂时无法读取设备事件")}
        </div>
      ) : !first ? (
        <div className={`${card} flex items-center justify-center gap-2 py-12 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]`}>
          <IconRefresh size={15} className="animate-spin text-[var(--u5-blue)]" />
          <span>{tr("读取中…")}</span>
        </div>
      ) : events.length === 0 ? (
        <div className={`${card} px-4 py-12 text-center text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]`}>
          <div>{tr("近 {0} 无事件", win)}</div>
          {win !== "90d" && (
            <button type="button" onClick={() => onWindow("90d")} className="mt-2 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline">
              {tr("查看近 {0} →", tr("90 天"))}
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="u5-m-card divide-y divide-[var(--u5-hairline)] px-4 md:border md:border-[var(--u5-hairline)] md:shadow-none">
            {groups.map((g) => (
              <div key={g.day} className="py-4">
                <div className="mb-3 flex items-center justify-between text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-3)]">
                  <span>{g.day}</span>
                  <span className="u5-mono">{tr("{0} 条", g.events.length)}</span>
                </div>
                <ConnectionLogList items={g.events.map((event) => ({ event }))} hideDate apNodes={apNodes} />
              </div>
            ))}
          </div>
          {(left > 0 || next > 0) && (
            <button type="button" disabled={own?.busy} onClick={() => void loadMore()} className="u5-btn u5-btn-secondary mx-auto">
              {left > 0 ? tr("展开更多 ({0})", left) : tr("展开更多")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
