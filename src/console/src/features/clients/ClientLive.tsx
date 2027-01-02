import { useEffect, useState } from "react";
import { DomainBrandIcon } from "../../components/v5/DomainBrandIcon";
import { IconActivity, IconPause, IconPlay, IconSearch, IconTrash, IconX } from "../../components/v5/KubaiIcons";
import { tr } from "../../i18n";
import { usePolled } from "./ClientActivity";

interface Conn { proto: string; state?: string; ip: string; port: number; host?: string; line?: string; count: number }
interface DnsRow {
  time: string; domain: string; qtype?: number | string; action: string;
  elapsed_ms?: number; cached?: boolean; upstream?: string; answers?: string[] | null;
}

const section = "u5-m-card min-w-0 md:border md:border-[var(--u5-hairline)] md:shadow-none";
const head = "flex flex-wrap items-center justify-between gap-2 border-b border-[var(--u5-hairline)] px-4 py-3";
const pad = (n: number) => String(n).padStart(2, "0");
const clock = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

function result(r: DnsRow): { label: string; cls: string } {
  if (r.action === "blocked" || r.action === "blacklisted") return { label: tr("已拦截"), cls: "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]" };
  if (r.action === "error") return { label: tr("失败"), cls: "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]" };
  if (!r.answers?.length) return { label: tr("空应答"), cls: "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]" };
  if (r.cached) return { label: tr("缓存"), cls: "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]" };
  return { label: tr("转发"), cls: "bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]" };
}

/** Open connections and the latest DNS lookups of one device, refreshed every few seconds. */
export function ClientLive({ mac }: { mac: string }) {
  const id = encodeURIComponent(mac);
  const [paused, setPaused] = useState(false);
  const [filter, setFilter] = useState("");
  const [cleared, setCleared] = useState("");
  const conns = usePolled<{ total: number; connections: Conn[] | null }>(`metrics/device/${id}/connections`, 5000);
  const dns = usePolled<{ entries?: DnsRow[] | null }>(paused ? null : `adblock/logs?limit=500&device=${id}`, 5000);
  // A paused list keeps what it showed last.
  const [rows, setRows] = useState<DnsRow[]>();
  useEffect(() => {
    if (dns?.data) setRows(dns.data.entries ?? []);
  }, [dns?.data]);
  const q = filter.trim().toLowerCase();
  const list = (rows ?? [])
    .filter((r) => !cleared || r.time > cleared)
    .filter((r) => !q || r.domain.toLowerCase().includes(q) || (r.answers ?? []).some((a) => a.toLowerCase().includes(q)))
    .slice(0, 300);
  const flows = conns?.data?.connections ?? [];

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:gap-4">
      <section className={`${section} lg:col-span-5 lg:self-start`}>
        <div className={head}>
          <div className="flex items-center gap-2 text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">
            <IconActivity size={14} variant="line-duo" className="text-[var(--u5-blue)]" />
            <span>{tr("活跃连接流")}</span>
            <span className="u5-mono text-[length:var(--u5-fs-sm)] font-normal text-[var(--u5-ink-3)]">{conns?.data?.total ?? "—"}</span>
          </div>
          {flows.length > 0 && (conns?.data?.total ?? 0) > flows.reduce((n, f) => n + f.count, 0) && (
            <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("仅列出前 {0} 个目标", flows.length)}</span>
          )}
        </div>
        {flows.length === 0 ? (
          <div className="px-4 py-10 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
            {!conns ? tr("连接中…") : conns.failed ? tr("暂时读不到连接") : tr("当前暂无活跃长连接")}
          </div>
        ) : (
          <div className="divide-y divide-[var(--u5-hairline)]">
            {flows.map((f) => (
              <div key={`${f.proto}-${f.ip}-${f.port}`} className="flex items-center justify-between gap-2.5 px-4 py-2.5 text-[length:var(--u5-fs-sm)]">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center"><DomainBrandIcon host={f.host || f.ip} size={15} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="u5-mono truncate font-medium text-[var(--u5-ink)]" title={`${f.host ?? f.ip}:${f.port}`}>{f.host || f.ip}:{f.port}</div>
                    <div className="mt-0.5 flex flex-nowrap items-center gap-2 overflow-hidden text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      <span className="shrink-0 uppercase">{f.proto}</span>
                      {f.line && <span className="shrink-0 whitespace-nowrap font-medium text-[var(--u5-ok)]">{f.line.toUpperCase()}</span>}
                      {f.state && <span className="shrink-0">{f.state}</span>}
                      {f.host && <span className="u5-mono min-w-0 truncate">{f.ip}</span>}
                    </div>
                  </div>
                </div>
                {f.count > 1 && <span className="u5-mono shrink-0 text-[var(--u5-ink-2)]">{tr("{0} 条", f.count)}</span>}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={`${section} lg:col-span-7`}>
        <div className={head}>
          <div className="flex items-center gap-2 text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">
            <span className={`h-2 w-2 rounded-full ${paused ? "bg-[var(--u5-ink-3)]" : "animate-pulse bg-[var(--u5-ok)]"}`} />
            <span>{tr("实时 DNS")}</span>
            <span className="u5-mono text-[length:var(--u5-fs-sm)] font-normal text-[var(--u5-ink-3)]">{list.length}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => setPaused((v) => !v)} className="u5-btn u5-btn-secondary">
              {paused ? <IconPlay size={11.5} variant="fill" /> : <IconPause size={11.5} variant="outline" />}
              <span>{paused ? tr("继续") : tr("暂停##动作")}</span>
            </button>
            {list.length > 0 && (
              <button type="button" onClick={() => setCleared(rows?.[0]?.time ?? "")} title={tr("清空列表")} aria-label={tr("清空 DNS 列表")} className="u5-btn u5-btn-secondary u5-btn-icon">
                <IconTrash size={12.5} />
              </button>
            )}
          </div>
        </div>
        <div className="border-b border-[var(--u5-hairline)] px-4 py-2">
          <div className="flex items-center gap-2 text-[length:var(--u5-fs-sm)]">
            <IconSearch size={14} className="shrink-0 text-[var(--u5-ink-3)]" />
            <input type="text" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={tr("筛选 DNS 域名…")} aria-label={tr("筛选 DNS 域名")}
              className="w-full min-w-0 bg-transparent text-[var(--u5-ink)] outline-none placeholder:text-[var(--u5-ink-3)]" />
            {filter && (
              <button type="button" onClick={() => setFilter("")} aria-label={tr("清空 DNS 筛选")} className="shrink-0 text-[var(--u5-ink-3)]"><IconX size={13} /></button>
            )}
          </div>
        </div>
        {list.length === 0 ? (
          <div className="px-4 py-10 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
            {rows ? (q ? tr("无匹配记录") : tr("等待这台设备的 DNS 请求…")) : dns?.failed ? tr("暂时读不到 DNS 记录") : tr("连接中…")}
          </div>
        ) : (
          <div className="divide-y divide-[var(--u5-hairline)]">
            {list.map((r, i) => {
              const res = result(r);
              const answer = r.answers?.length ? r.answers[0] + (r.answers.length > 1 ? ` +${r.answers.length - 1}` : "") : "";
              return (
                <div key={r.time + r.domain + i} className="flex items-center justify-between gap-2.5 px-4 py-2 text-[length:var(--u5-fs-sm)]">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="u5-mono shrink-0 whitespace-nowrap text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{clock(r.time)}</span>
                    <span className="u5-mono w-9 shrink-0 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{r.qtype === 1 ? "A" : r.qtype === 28 ? "AAAA" : r.qtype ?? "—"}</span>
                    <DomainBrandIcon host={r.domain} size={13} />
                    <span className="u5-mono truncate font-medium text-[var(--u5-ink)]" title={r.domain}>{r.domain}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {answer && (
                      <span className="u5-mono hidden max-w-[160px] truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)] sm:inline" title={(r.answers ?? []).join("\n")}>{answer}</span>
                    )}
                    <span className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[length:var(--u5-fs-xs)] font-medium ${res.cls}`}
                      title={[r.upstream, r.elapsed_ms ? `${r.elapsed_ms} ms` : ""].filter(Boolean).join(" · ") || undefined}>{res.label}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
