import { useEffect, useMemo, useRef, useState } from "react";
import { tr, trServer } from "../../i18n";
import { HardwareGlyph } from "../../components/HardwareGlyph";
import { IconCheck, IconChevronDown, IconSearch } from "../../components/v5/KubaiIcons";
import { OutlineSeg } from "../../components/v5/ConsolePrimitives";
import type { V5Module } from "../../components/v5/ConsoleShell";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { isAvailable, isSupported, isTabSupported, useCapabilities } from "../../engine/capabilities";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import type { ClientDevice } from "../../types/network";
import { Banner, ZtePage } from "../zte/ui";
import { FirewallPage } from "../firewall/FirewallPage";
import { gb, policyStore, policySummary, sameMac, stateLabel, stateTone, toneClass, usePolicy, type PolicyDevice, type PolicyStatus } from "./api";
import { PolicyEditor } from "./PolicyEditor";
import { PolicyTable } from "./PolicyTable";
import "./policy.css";

const pickClients = (s: TelemetryState) => ({ clients: s.snap.clients });
const ALL_TABS = [
  { id: "device", label: tr("设备管控") },
  { id: "rules", label: tr("策略总表") },
  { id: "firewall", label: tr("防火墙") },
];

interface Entry {
  client: ClientDevice;
  policy?: PolicyDevice;
}

function entriesOf(clients: ClientDevice[], status: PolicyStatus | null): Entry[] {
  const hidden = new Set((status?.protected ?? []).map((m) => m.toLowerCase()));
  const byMac = new Map((status?.devices ?? []).map((d) => [d.mac.toLowerCase(), d]));
  const name = (c: ClientDevice) => c.alias || c.name;
  return clients
    .filter((c) => c.mac && !hidden.has(c.mac.toLowerCase()))
    .map((client) => ({ client, policy: byMac.get(client.mac.toLowerCase()) }))
    .sort((a, b) => Number(!!b.policy) - Number(!!a.policy) || Number(b.client.online) - Number(a.client.online) || name(a.client).localeCompare(name(b.client), "zh-CN"));
}

function Badge({ d }: { d?: PolicyDevice }) {
  if (!d) return null;
  return <span className={`u5-badge shrink-0 ${toneClass[stateTone(d.state)]}`}>{stateLabel(d.state)}</span>;
}

function Row({ entry, active, onSelect }: { entry: Entry; active: boolean; onSelect: () => void }) {
  const { client: c, policy: p } = entry;
  return (
    <button type="button" onClick={onSelect} aria-pressed={active}
      className={`flex min-h-[52px] w-full items-center justify-between gap-2.5 border-b border-[var(--u5-hairline)] px-4 py-2 text-left transition last:border-b-0 ${active ? "bg-[var(--u5-selected)]" : "hover:bg-[var(--u5-hover)]"}`}>
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <HardwareGlyph kind={c.kind} size="xs" />
        <div className="min-w-0 flex-1">
          <div className={`truncate text-[length:var(--u5-fs-sm)] font-medium ${active ? "text-[var(--u5-blue)]" : "text-[var(--u5-ink)]"}`}>{c.alias || c.name}</div>
          <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
            {p ? [stateLabel(p.state), policySummary(p)].filter(Boolean).join(" / ") : c.ip || c.mac}
          </div>
        </div>
      </div>
      {c.online ? <span aria-label={tr("在线")} className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--u5-ok)]" />
        : <span className="shrink-0 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("离线")}</span>}
    </button>
  );
}

function Header({ entry, status }: { entry: Entry; status: PolicyStatus | null }) {
  const { client: c, policy: p } = entry;
  const usage = status?.usage[c.mac.toLowerCase()] ?? p?.usage;
  const access = p?.access;
  const accessNote = access && (access.ipv4 !== "applied" || access.ipv6 !== "applied")
    ? tr("规则同步：IPv4 {0}，IPv6 {1}", accessText(access.ipv4), accessText(access.ipv6)) : "";
  return (
    <div className="mb-2 flex flex-col gap-1.5">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <HardwareGlyph kind={c.kind} size="sm" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{c.alias || c.name}</span>
              <Badge d={p} />
            </div>
            <div className="u5-mono mt-0.5 break-words text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{[c.ip, c.mac].filter(Boolean).join(" / ")}</div>
          </div>
        </div>
        {usage && (
          <span className="u5-mono shrink-0 text-right text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]" title={trServer(status?.usage_note)}>
            {usage.known ? tr("今日已用 {0} GB", gb(usage.bytes)) : tr("今日至少 {0} GB", gb(usage.bytes))}
          </span>
        )}
      </div>
      {p?.reason && p.state !== "normal" && <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{p.reason}</p>}
      {accessNote && <p className="dp-alert">{accessNote}</p>}
    </div>
  );
}

function accessText(s: string) {
  return { applied: tr("已生效"), failed: tr("失败"), unavailable: tr("不可用"), unknown: tr("未知") }[s] ?? s;
}

function NotifyLink({ select }: { select: (mod: V5Module, tab?: string) => void }) {
  return (
    <button type="button" className="flex min-h-[44px] w-full items-center py-2 text-left text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] hover:text-[var(--u5-blue)] md:min-h-[40px]"
      onClick={() => select("settings", "notifications")}>
      {tr("新设备和私有地址提醒，去通知设置 →")}
    </button>
  );
}

function DeviceTab({ mac, select, compact, nav }: { mac: string; select: (mod: V5Module, tab?: string) => void; compact: boolean; nav: React.ReactNode }) {
  const caps = useCapabilities();
  const alertsSupported = isSupported(caps, "home_alerts");
  const rateAvailable = isAvailable(caps, "device_rate");
  const { clients } = useTelemetrySlice(pickClients, shallowEqual);
  const { status, failed } = usePolicy();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(mac);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  // The page reads the stock rate rules once; the answer is cached for a minute.
  useEffect(() => {
    if (rateAvailable) void policyStore.loadRates();
  }, [rateAvailable]);
  useEffect(() => {
    if (!pickerOpen) return;
    const close = (e: PointerEvent) => !pickerRef.current?.contains(e.target as Node) && setPickerOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [pickerOpen]);

  const entries = useMemo(() => entriesOf(clients, status), [clients, status]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? entries.filter((e) => [e.client.alias, e.client.name, e.client.ip, e.client.mac].some((v) => v?.toLowerCase().includes(q))) : entries;
  }, [entries, query]);
  const current = entries.find((e) => sameMac(e.client.mac, picked)) ?? entries[0];
  const configured = shown.filter((e) => e.policy);
  const others = shown.filter((e) => !e.policy);

  const problems = (
    <>
      {failed && !status && <Banner tone="bad">{failed}</Banner>}
      {status?.error && <Banner tone="bad">{status.error}</Banner>}
    </>
  );
  const editor = !status ? (
    <p className="py-10 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{failed || tr("正在读取设备管控…")}</p>
  ) : current ? (
    <PolicyEditor key={current.client.mac} mac={current.client.mac} name={current.client.alias || current.client.name} />
  ) : (
    <p className="py-10 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("暂无可管控的终端")}</p>
  );

  if (compact) {
    return (
      <ZtePage title={tr("安全防护")}>
        <div className="dp-policy-page flex flex-col gap-4">
          {nav}
          {problems}
          <section className="u5-m-card !overflow-visible p-4">
            {current && (
              <div ref={pickerRef} className="relative mb-2">
                <button type="button" aria-haspopup="listbox" aria-expanded={pickerOpen} aria-label={tr("选择管控终端")}
                  onClick={() => setPickerOpen((v) => !v)}
                  className="-mx-2 flex min-h-[52px] w-[calc(100%+16px)] items-center gap-2 rounded-[var(--u5-r-sm)] px-2 py-1 text-left active:bg-[var(--u5-hover)]">
                  <div className="min-w-0 flex-1"><Header entry={current} status={status} /></div>
                  <IconChevronDown size={16} className={`shrink-0 text-[var(--u5-ink-3)] transition-transform ${pickerOpen ? "rotate-180" : ""}`} />
                </button>
                {pickerOpen && (
                  <div role="listbox" aria-label={tr("可选管控终端")}
                    className="absolute inset-x-0 top-full z-40 mt-1 max-h-[min(320px,55dvh)] overflow-y-auto rounded-[var(--u5-r-panel)] border border-[var(--u5-border)] bg-[var(--u5-surface)] p-1.5 shadow-[var(--u5-shadow-modal)]">
                    {entries.map((e) => {
                      const on = sameMac(e.client.mac, current.client.mac);
                      return (
                        <button key={e.client.mac} type="button" role="option" aria-selected={on}
                          onClick={() => { setPicked(e.client.mac); setPickerOpen(false); }}
                          className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-[var(--u5-r-sm)] px-2.5 py-2 text-left ${on ? "bg-[var(--u5-selected)] text-[var(--u5-blue)]" : "text-[var(--u5-ink)] active:bg-[var(--u5-hover)]"}`}>
                          <HardwareGlyph kind={e.client.kind} size="xs" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[length:var(--u5-fs-sm)] font-medium">{e.client.alias || e.client.name}</div>
                            <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                              {e.policy ? [stateLabel(e.policy.state), policySummary(e.policy)].filter(Boolean).join(" / ") : e.client.ip}
                            </div>
                          </div>
                          {on && <IconCheck size={14} className="shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {editor}
          </section>
          {alertsSupported && <div className="u5-m-card px-4"><NotifyLink select={select} /></div>}
        </div>
      </ZtePage>
    );
  }

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[284px_minmax(0,1fr)] overflow-hidden bg-[var(--u5-canvas)]">
      <aside className="u5-sticky-rail flex min-h-0 flex-col gap-3 !overflow-hidden border-r border-[var(--u5-hairline)] bg-[var(--u5-surface)] p-4 pb-0">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{tr("管控终端")}</span>
          <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("{0} 台已配置", entries.filter((e) => e.policy).length)}</span>
        </div>
        <div className="u5-search w-full">
          <IconSearch size={14} />
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索设备名称或 IP")} aria-label={tr("搜索设备名称或 IP")} />
        </div>
        <div className="-mx-4 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain pb-3">
          {configured.length > 0 && (
            <>
              <div className="px-4 py-1.5 text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-3)]">{tr("已配置 ({0})", configured.length)}</div>
              <div className="border-y border-[var(--u5-hairline)]">
                {configured.map((e) => <Row key={e.client.mac} entry={e} active={e === current} onSelect={() => setPicked(e.client.mac)} />)}
              </div>
            </>
          )}
          {others.length > 0 && (
            <>
              <div className="px-4 pt-3 pb-1.5 text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-3)]">{tr("其他终端 ({0})", others.length)}</div>
              <div className="border-t border-[var(--u5-hairline)]">
                {others.map((e) => <Row key={e.client.mac} entry={e} active={e === current} onSelect={() => setPicked(e.client.mac)} />)}
              </div>
            </>
          )}
          {!shown.length && <p className="px-4 py-8 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("未找到匹配终端")}</p>}
        </div>
        {alertsSupported && <div className="-mx-4 border-t border-[var(--u5-hairline)] px-4"><NotifyLink select={select} /></div>}
      </aside>
      <div className="u5-pane-scroll flex min-h-0 min-w-0 flex-col items-start gap-4 px-6 py-5">
        {problems}
        <div className="w-full max-w-[740px] min-w-0 rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)] p-5">
          {current && status && <Header entry={current} status={status} />}
          {editor}
        </div>
      </div>
    </div>
  );
}

export default function PolicyPage({ tab, mac, onSelectTab, select, open, focus }: {
  tab: string;
  mac: string;
  onSelectTab: (tab: string) => void;
  select: (mod: V5Module, tab?: string, builtin?: string) => void;
  open: (clientId: string) => void;
  /** Opens the device tab on one device. */
  focus: (mac: string) => void;
}) {
  const compact = useCompactLayout();
  const caps = useCapabilities();
  const visibleTabs = ALL_TABS.filter((t) => isTabSupported(caps, "policy", t.id));
  const nav = compact && visibleTabs.length > 1
    ? <OutlineSeg className="dp-nav" ariaLabel={tr("安全防护")} value={tab} onChange={onSelectTab} options={visibleTabs} />
    : null;
  if (tab === "firewall") return <FirewallPage nav={nav} />;
  if (tab === "rules") return <PolicyTable compact={compact} nav={nav} select={select} open={open} focus={focus} />;
  return <DeviceTab mac={mac} select={select} compact={compact} nav={nav} />;
}
