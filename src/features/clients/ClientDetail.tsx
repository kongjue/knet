import { useEffect, useState, type ReactNode } from "react";
import type { ApRadioNode } from "../../types/network";
import { HardwareGlyph } from "../../components/HardwareGlyph";
import { CopyValue, resolveApLabel } from "../../components/clients/ClientUi";
import { DevicePauseControls } from "../../components/control/DevicePauseControls";
import { Button } from "../../components/ui/Primitives";
import { AliasForm } from "../../components/v5/AliasForm";
import { CapsuleSeg, fmtCompactRate, fmtUptimeZh } from "../../components/v5/ConsolePrimitives";
import { bandText } from "../overview/OverviewClientsSection";
import { DeviceExit, ExitNotices, ExitRulesDialog } from "../dualwan/ExitRules";
import type { DualWan } from "../dualwan/useDualWan";
import { Panel, SettingRow, useAction, ZtePage } from "../zte/ui";

import { tr } from "../../i18n";
import { IconChevronLeft, IconPencil } from "../../components/v5/KubaiIcons";
import { wifiSignalTextClass } from "../../lib/signalTone";
import { zte } from "../../engine/zteApi";
import { capOf, isAnySupported, isSupported, useCapabilities } from "../../engine/capabilities";
import { CapabilityNotice } from "../../components/CapabilityNotice";
import { hostOptions } from "../../engine/hostGroups";
import { shallowEqual, telemetryStore, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { icons, traffic, type EnrichedClient } from "./deviceInfo";
import { useMetrics } from "../../hooks/useMetrics";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { Domains, Throughput, type Window } from "./ClientActivity";
import { PolicyEditor } from "../policy/PolicyEditor";
import { sameMac, stateLabel, stateTone, toneClass, usePolicy } from "../policy/api";
import { ClientDomains, type DomainWindow } from "./ClientDomains";
import { ClientEvents, type EventWindow } from "./ClientEvents";
import { ClientLive } from "./ClientLive";
import { ClientPath } from "./ClientPath";
import { DeviceAdblockRow } from "./DeviceAdblockRow";
import { LatencyTestButton, type Carrier } from "./LatencyTest";

async function wake(mac: string, name: string) {
  type Target = { id: string; mac: string };
  const { devices } = await zte<{ devices: Target[] | null }>("wol");
  const saved = devices?.find(d => d.mac.toLowerCase() === mac.toLowerCase());
  const target = saved ?? await zte<Target>("wol", "POST", { mac, name });
  await zte("wol/" + encodeURIComponent(target.id) + "/wake", "POST");
}

const pickClients = (s: TelemetryState) => ({ clients: s.snap.clients });

type Tab = "overview" | "domains" | "events" | "live";
const TABS: readonly Tab[] = ["overview", "domains", "events", "live"];

// The router rewrites the address before this page is loaded, so the tab asked for comes from the address the browser opened.
const opened = typeof performance === "undefined" ? undefined : (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.name;
const loaded = opened ? new URL(opened).searchParams : undefined;
let pending = loaded?.get("client") ? { client: loaded.get("client")!, view: loaded.get("view") } : undefined;

/** The tab named by ?view= of the address, so a reload stays on it. */
function viewFromUrl(id: string): Tab {
  let v = new URLSearchParams(window.location.search).get("view");
  if (!v && pending?.client === id) v = pending.view;
  return TABS.find(t => t === v) ?? "overview";
}

function keepViewInUrl(tab: Tab) {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("client")) return;
  if (tab === "overview") url.searchParams.delete("view");
  else url.searchParams.set("view", tab);
  const href = url.pathname + url.search + url.hash;
  if (href !== window.location.pathname + window.location.search + window.location.hash) window.history.replaceState(window.history.state, "", href);
}

const OVERVIEW_WINDOWS: Window[] = ["1h", "6h", "24h"];
const DOMAIN_WINDOWS: DomainWindow[] = ["1h", "6h", "24h", "7d"];
const EVENT_WINDOWS: EventWindow[] = ["24h", "7d", "30d", "90d"];

export function ClientDetail({ client: c, apNodes, dw, onBack, onUpdateAlias, updateIcon }: {
  client: EnrichedClient;
  apNodes: ApRadioNode[];
  dw: DualWan;
  onBack: () => void;
  updateIcon: (mac: string, icon: string) => Promise<void>;
  onUpdateAlias: (id: string, alias: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [rules, setRules] = useState(false);
  const [tab, setTab] = useState<Tab>(() => viewFromUrl(c.id));
  const [overviewWin, setOverviewWin] = useState<Window>("1h");
  const [domainWin, setDomainWin] = useState<DomainWindow>("1h");
  const [eventWin, setEventWin] = useState<EventWindow>("7d");
  // The router writes the address once after the first render; ours goes in after it.
  useEffect(() => {
    const t = setTimeout(() => keepViewInUrl(tab), 0);
    return () => clearTimeout(t);
  }, [tab]);
  const action = useAction();
  const compact = useCompactLayout();
  const caps = useCapabilities();
  const dualWanSupported = isSupported(caps, "dual_wan");
  const dualWanCap = capOf(caps, "dual_wan");
  const policySupported = isAnySupported(caps, ["device_rate", "device_schedule", "device_quota"]);
  const filterSupported = isSupported(caps, "device_filter");
  const filterCap = capOf(caps, "device_filter");
  const wolSupported = isSupported(caps, "wol");
  const wolCap = capOf(caps, "wol");
  const diagnoseSupported = isSupported(caps, "diagnose");
  const historySupported = isSupported(caps, "history");
  const dnsSupported = isAnySupported(caps, ["dns_filter", "dns_optimizer"]);
  const metrics = useMetrics();
  const policy = usePolicy();
  const { clients } = useTelemetrySlice(pickClients, shallowEqual);
  const hosts = hostOptions(c, clients);
  const chosen = c.hostChoice && (c.hostChoice === "none" || hosts.some(h => sameMac(h.mac, c.hostChoice))) ? c.hostChoice.toLowerCase() : "";
  const rule = policy.status?.devices.find(d => sameMac(d.mac, c.mac));
  const name = c.alias || c.name;
  const ap = c.uplinkNodeId && c.uplinkNodeId !== "router" ? resolveApLabel(c, apNodes)
    : c.wireless ? tr("子路由") : "";
  const port = c.portLabel || c.info?.interface?.replace(/^eth([1-4])$/, "LAN$1");
  const facts: Array<[string, ReactNode]> = [
    ["MAC", <CopyValue key="mac" value={c.mac} label="MAC" />],
    [tr("厂商"), c.vendor || "—"],
    [tr("主机名"), c.info?.hostname || (c.hostname !== c.ip && c.hostname) || "—"],
    ["IPv4", c.ip ? <CopyValue key="ip" value={c.ip} label="IPv4" /> : "—"],
    [tr("接入方式"), [ap, bandText(c), c.ssid].filter(Boolean).join(" / ")],
    [tr("端口"), port || "—"],
  ];
  if (c.signalDbm != null) facts.push([tr("信号"), c.signalDbm + " dBm"]);
  if (c.linkSpeedMbps) facts.push([tr("协商速率"), c.linkSpeedMbps + " Mbps"]);
  if (c.info?.first_seen) facts.push([tr("首次出现"), new Date(c.info.first_seen).toLocaleString("zh-CN", { hour12: false })]);
  if (c.info?.last_seen && Date.parse(c.info.last_seen) > 0) facts.push([tr("最近出现"), new Date(c.info.last_seen).toLocaleString("zh-CN", { hour12: false })]);
  if (c.online) facts.push([tr("在线时长"), fmtUptimeZh(c.uptimeSec)]);
  for (const ip of c.ipv6 ?? []) facts.push(["IPv6", <CopyValue key={ip} value={ip} label="IPv6" />]);
  const exit = dw.exitOf(c.mac, 0);
  const line = metrics?.lines.find(l => l.id === exit);
  const carrier: Carrier = {
    id: line?.carrier, ip: line?.ipv4,
    name: { mobile: tr("中国移动"), unicom: tr("中国联通"), telecom: tr("中国电信") }[line?.carrier ?? ""],
    ms: line?.probes.find(p => !p.lost)?.latency_ms,
  };
  return <ZtePage title={tr("设备详情")} onBack={onBack}>
    <button className="hidden w-fit items-center gap-1 text-[var(--u5-ink-2)] md:flex" onClick={onBack}>
      <IconChevronLeft size={16} />{tr("返回设备列表")}
    </button>
    <div className="flex flex-wrap items-center gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[var(--u5-r-panel)] bg-[var(--u5-surface)] shadow-[0_1px_3px_rgba(15,23,42,0.05)] md:bg-[var(--u5-subtle)] md:shadow-none dark:shadow-none">
          <HardwareGlyph kind={c.kind} size="md" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setEditing(!editing)} title={tr("点击修改设备备注名")}
              className="group inline-flex min-w-0 max-w-full items-center gap-1.5 text-left text-[length:var(--u5-fs-lg)] font-semibold tracking-[-0.015em] text-[var(--u5-ink)] hover:text-[var(--u5-blue)]">
              <span className="truncate">{name}</span>
              <IconPencil size={13} className="shrink-0 text-[var(--u5-ink-3)] opacity-60 group-hover:opacity-100" />
            </button>
            <span className={`u5-badge shrink-0 ${c.online ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]" : "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]"}`}>{c.online ? tr("在线") : tr("离线")}</span>
            <span className="u5-badge shrink-0 bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">{bandText(c)}</span>
            {c.internetPaused && <span className="u5-badge shrink-0 bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]">{tr("已暂停")}</span>}
            {rule && rule.state !== "paused" && rule.state !== "normal" && <span title={rule.reason} className={`u5-badge shrink-0 ${toneClass[stateTone(rule.state)]}`}>{stateLabel(rule.state)}</span>}
          </div>
          <div className="u5-mono mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
            {c.ip && <span>{c.ip}</span>}
            <span>{c.mac}</span>
            <span>
              {ap || port || tr("主路由")}
              {typeof c.signalDbm === "number" && c.signalDbm < 0 && (
                <span className={`ml-1 font-medium ${wifiSignalTextClass(c.signalDbm)}`}>({c.signalDbm} dBm)</span>
              )}
            </span>
            <span className="flex flex-wrap items-center gap-x-3 font-sans font-medium text-[var(--u5-blue)]">
              <button type="button" className="hover:underline" onClick={() => setEditing(!editing)}>{editing ? tr("收起") : tr("改名与图标")}</button>
              {dualWanSupported && <button type="button" className="hover:underline" onClick={() => setRules(true)}>{tr("宽带出口规则")}</button>}
              <LatencyTestButton client={c} carrier={carrier} className="hover:underline disabled:text-[var(--u5-ink-3)] disabled:no-underline">{tr("测试延迟")}</LatencyTestButton>
              {diagnoseSupported && <a className="hover:underline" href={`/diagnose?mac=${encodeURIComponent(c.mac)}`}>{tr("诊断这台设备")}</a>}
            </span>
          </div>
        </div>
      </div>
      <div className="flex w-full justify-between gap-3 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)] lg:w-auto lg:items-center lg:gap-5 lg:text-right">
        {c.online && <div>{c.info?.rate_source === "wifi" ? tr("实时速率") : tr("实时速率（估算）")}
          <div className="u5-mono mt-0.5 flex flex-col gap-x-2 text-[length:var(--u5-fs-base)] font-semibold xl:flex-row">
            <span className="text-[var(--rate-up)]">↑ {fmtCompactRate(c.txMbps)}</span>
            <span className="text-[var(--rate-down)]">↓ {fmtCompactRate(c.rxMbps)}</span>
          </div>
        </div>}
        <div className="hidden h-7 w-px bg-[var(--u5-hairline)] lg:block" />
        <div>{tr("今日流量（估算）")}<div className="u5-mono mt-0.5 flex flex-col gap-x-2 text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)] xl:flex-row"><span>↑ {traffic(c.totalTxGb)}</span><span>↓ {traffic(c.totalRxGb)}</span></div></div>
        <div className="hidden h-7 w-px bg-[var(--u5-hairline)] lg:block" />
        <div>{tr("连接数")}<div className="u5-mono mt-0.5 text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{c.online ? c.conns ?? "—" : "—"}</div></div>
      </div>
    </div>
    {editing && <div className="flex flex-wrap items-center gap-3">
      <div className="w-full max-w-md"><AliasForm initial={name} save={alias => onUpdateAlias(c.id, alias)} close={() => setEditing(false)} /></div>
      <select aria-label={tr("设备图标")} className="u5-input !w-36" value={c.info?.icon ?? ""} disabled={!!action.busy}
        onChange={e => { const value = e.target.value; void action.run("icon", () => updateIcon(c.mac, value), tr("图标已更新")); }}>
        <option value="">{tr("自动识别")}</option>
        {Object.entries(icons).map(([id, [label]]) => <option key={id} value={id}>{tr(label)}</option>)}
      </select>
    </div>}
    {action.notice}
    {dualWanSupported && <ExitNotices dw={dw} />}
    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:border-b md:border-[var(--u5-hairline)]">
      <div role="tablist" aria-label={tr("设备详情与日志切换")} className="grid auto-cols-fr grid-flow-col border-b border-[var(--u5-hairline)] md:flex md:items-center md:gap-2 md:border-b-0">
        {([
          ["overview", tr("概览与管控")],
          ...(dnsSupported ? [["domains", tr("访问与域名")] as [Tab, string]] : []),
          ...(historySupported ? [["events", tr("上下线与漫游")] as [Tab, string]] : []),
          ...(dnsSupported ? [["live", tr("实时 DNS")] as [Tab, string]] : []),
        ] as Array<[Tab, string]>).map(([id, label]) =>
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { pending = undefined; setTab(id); }}
            className={`relative min-h-11 min-w-0 text-center text-[length:var(--u5-fs-sm)] font-medium transition md:whitespace-nowrap md:px-4 md:py-3 md:text-[length:var(--u5-fs-base)] ${tab === id ? "text-[var(--u5-blue)]" : "text-[var(--u5-ink-3)] hover:text-[var(--u5-ink)]"}`}>
            {label}
            {tab === id && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 mx-auto h-[2px] w-8 rounded-full bg-[var(--u5-blue)] md:inset-x-2 md:w-auto" />}
          </button>)}
      </div>
      {tab !== "live" && <div className="md:pb-2">
        {tab === "overview" ? <WindowSeg value={overviewWin} options={OVERVIEW_WINDOWS} onChange={setOverviewWin} />
          : tab === "domains" ? <WindowSeg value={domainWin} options={DOMAIN_WINDOWS} onChange={setDomainWin} />
          : <WindowSeg value={eventWin} options={EVENT_WINDOWS} onChange={setEventWin} />}
      </div>}
    </div>
    {tab === "domains" && <ClientDomains key={c.mac} mac={c.mac} win={domainWin} />}
    {tab === "live" && <ClientLive key={c.mac} mac={c.mac} />}
    {tab === "events" && <ClientEvents key={c.mac} client={c} apNodes={apNodes} win={eventWin} onWindow={setEventWin} />}
    {tab === "overview" && <>
    <ClientPath client={c} compact={compact} ap={apNodes.find(a => a.id === c.uplinkNodeId)} apName={ap} port={port} exit={exit} carrier={carrier} />
    <Throughput c={c} win={overviewWin} />
    <Domains mac={c.mac} />
    <div className="grid min-w-0 shrink-0 grid-cols-1 gap-3 lg:grid-cols-12 lg:gap-4">
      <div className="min-w-0 lg:col-span-6">
        <Panel fill title={tr("设备管控")}>
          <div className="flex flex-1 flex-col justify-between">
            {dualWanSupported && (
              dualWanCap.state === "disabled" ? (
                <div className="py-2"><CapabilityNotice entry={dualWanCap} /></div>
              ) : (
                <DeviceExit dw={dw} mac={c.mac} />
              )
            )}
            {policySupported && (
              policy.status ? <div className="border-t border-[var(--u5-hairline)] first:border-t-0 [&>.dp-editor>details:first-child]:border-t-0 [&_.dp-actions:last-child:not(:empty)]:pb-3"><PolicyEditor key={c.mac} mac={c.mac} name={name} /></div>
                : policy.failed && <p className="border-t border-[var(--u5-hairline)] py-3 text-[length:var(--u5-fs-sm)] text-[var(--u5-warn)]">{policy.failed}</p>
            )}
            <div className="border-t border-[var(--u5-hairline)] first:border-t-0 py-1 [&_.control-label]:text-[length:var(--u5-fs-base)] [&_.control-label]:font-medium [&_.control-label]:text-[var(--u5-ink)]"><DevicePauseControls mac={c.mac} name={name} /></div>
            {filterSupported && (
              <div className="border-t border-[var(--u5-hairline)]">
                {filterCap.state === "disabled" && filterCap.reason !== "not_enabled" ? (
                  <div className="py-2"><CapabilityNotice entry={filterCap} /></div>
                ) : (
                  <DeviceAdblockRow mac={c.mac} dw={dw} />
                )}
              </div>
            )}
            {(hosts.length > 0 || c.hostChoice) && <SettingRow label={tr("所在主机")} note={c.hostName ? tr("当前：{0}", c.hostName) : tr("虚拟机、容器或接在它后面的设备，会在拓扑图里归到那台主机下")}>
              <select aria-label={tr("所在主机")} className="u5-input !w-[168px]" value={chosen} disabled={!!action.busy}
                onChange={e => { const host = e.target.value; void action.run("host", async () => { await zte("devices/" + encodeURIComponent(c.mac), "PATCH", { host }); await telemetryStore.refreshNow(); }, tr("所在主机已更新")); }}>
                <option value="">{tr("自动识别")}</option>
                <option value="none">{tr("不归到任何主机")}</option>
                {hosts.map(h => <option key={h.id} value={h.mac.toLowerCase()}>{h.alias || h.name}</option>)}
              </select>
            </SettingRow>}
            {wolSupported && (
              wolCap.state === "disabled" ? (
                <div className="border-t border-[var(--u5-hairline)] py-2"><CapabilityNotice entry={wolCap} /></div>
              ) : (
                <SettingRow label={tr("网络唤醒")} note={tr("首次唤醒会将设备加入唤醒列表")}>
                  <Button disabled={!!action.busy} onClick={() => void action.run("wake", () => wake(c.mac, name), tr("唤醒包已发送"))}>{tr("唤醒")}</Button>
                </SettingRow>
              )
            )}
            {policySupported && (
              <a className="flex min-h-10 items-center justify-end border-t border-[var(--u5-hairline)] text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline"
                href={`/policy?tab=device&mac=${encodeURIComponent(c.mac)}`}>{tr("完整管控 →")}</a>
            )}
          </div>
        </Panel>
      </div>
      <div className="min-w-0 lg:col-span-6">
        <Panel fill title={tr("终端档案")}>
          <dl className="grid flex-1 content-start grid-cols-2 gap-x-6">
            {facts.map(([k, v], i) => <div key={i}
              className={`flex min-h-[52px] min-w-0 flex-col justify-center gap-0.5 border-t border-[var(--u5-hairline)] py-2 ${k === "IPv6" ? "col-span-2" : ""} ${i < 2 ? "border-t-0" : ""}`}>
              <dt className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{k}</dt>
              <dd className="min-w-0 break-words text-[length:var(--u5-fs-base)] text-[var(--u5-ink)]">{v}</dd>
            </div>)}
          </dl>
        </Panel>
      </div>
    </div>
    </>}
    {dualWanSupported && <ExitRulesDialog dw={dw} open={rules} onClose={() => setRules(false)} />}
  </ZtePage>;
}

/** Time range of the open tab: one row of its own on a phone. */
function WindowSeg<T extends string>({ value, options, onChange }: { value: T; options: readonly T[]; onChange: (v: T) => void }) {
  return <CapsuleSeg<T> ariaLabel={tr("时间范围")} value={value} onChange={onChange}
    className={`grid w-full md:inline-flex md:w-auto [&>button]:!px-1 md:[&>button]:!px-3 ${options.length === 3 ? "grid-cols-3" : "grid-cols-4"}`}
    options={options.map(id => ({ id, label: id }))} />;
}
