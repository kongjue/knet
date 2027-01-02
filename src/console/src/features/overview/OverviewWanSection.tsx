import { useState } from "react";
import { ProbeVendorLogo } from "../../components/v5/primitives/Charts";
import { useMetrics, type LineSlot } from "../../hooks/useMetrics";
import { clock, useReport, type OverviewActivityMode, type useWanChart } from "./OverviewData";
import { tr } from "../../i18n/index.ts";
import { IspCarrierLogo } from "../../components/IspCarrierLogo";
import { IconSpeed } from "../../components/v5/KubaiIcons";
import type { NetworkSnapshot, SnapshotFreshness } from "../../types/network";
import { SR1010Chassis } from "../../components/SR1010Chassis";
import { OverviewAlertsBody } from "./OverviewAlerts";
import { GenericChassis } from "../../components/GenericChassis";
import { isKnownProxyPluginId, safe } from "../proxy/api";
import {
  activeProxyProvider,
  deviceInfo,
  isSr1010Chassis,
  isSupported,
  portNameByRole,
  useCapabilities,
} from "../../engine/capabilities";
import { dualWanModeLabel, fmtBytesShort } from "../../engine/zteApi.ts";
import { ipv6Only, wanLineState, wanStateReasonText } from "../../engine/wanState.ts";
import { CapsuleSeg, DualAreaChart, fmtGb, fmtMbps, fmtUptimeZh } from "../../components/v5/ConsolePrimitives";

export type OverviewChartSeries = ReturnType<typeof useWanChart>;

export function FreshnessBadge({ freshness }: { freshness: SnapshotFreshness }) {
  if (freshness !== "paused" && freshness !== "stale") return null;
  const isStale = freshness === "stale";
  return (
    <span
      role="status"
      aria-live="polite"
      className={`u5-badge ${
        isStale
          ? "bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]"
          : "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          isStale ? "bg-[var(--u5-warn)]" : "bg-[var(--u5-ink-3)]"
        }`}
      />
      <span>{isStale ? tr("数据已过期") : tr("已暂停")}</span>
    </span>
  );
}

function formatPeakMbps(val: number): string {
  if (!Number.isFinite(val) || val < 0) return "—";
  if (val === 0) return "0 Mbps";
  if (val >= 1000) return `${(val / 1000).toFixed(2)} Gbps`;
  if (val >= 100) return `${val.toFixed(0)} Mbps`;
  if (val >= 1) return `${val.toFixed(1)} Mbps`;
  return `${Math.round(val * 1000)} Kbps`;
}

export function OverviewThroughputPanel({
  snap,
  chartSeries,
  activityMode,
  onActivityModeChange,
  todayGb,
}: {
  snap: NetworkSnapshot;
  chartSeries: OverviewChartSeries;
  activityMode: OverviewActivityMode;
  onActivityModeChange: (mode: OverviewActivityMode) => void;
  todayGb: number;
}) {
  const hasPeak = chartSeries.peakUp >= 0 || chartSeries.peakDown >= 0;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-baseline gap-2">
            <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("网络活动")}</span>
            <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
              {activityMode === "live" ? chartSeries.span : tr("过去 24 小时")}
            </span>
          </span>
          <FreshnessBadge freshness={snap.freshness} />
          <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
            {tr("今日总计")}{" "}<strong className="font-medium text-[var(--u5-ink)]">{fmtGb(todayGb)}</strong>
          </span>
          <span className="u5-mono inline-flex items-center gap-3 text-[length:var(--u5-fs-sm)] font-medium">
            <span className="text-[var(--u5-ink-2)] font-normal">{tr("实时速率")}</span>
            <span className="text-[var(--rate-up)]">↑ {fmtMbps(snap.zte?.upMbps ?? snap.router.wan1UpMbps)}</span>
            <span className="text-[var(--rate-down)]">↓ {fmtMbps(snap.zte?.downMbps ?? snap.router.wan1DownMbps)}</span>
          </span>
        </div>
        <div className="u5-mono flex flex-wrap items-center gap-3 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
          {(chartSeries.notice || chartSeries.coverage) && (
            <span role="status" className="whitespace-nowrap">
              {chartSeries.notice || chartSeries.coverage}
            </span>
          )}
          {hasPeak && (
            <span className="whitespace-nowrap">
              {tr("峰值 ↑ {0} / ↓ {1}", formatPeakMbps(chartSeries.peakUp), formatPeakMbps(chartSeries.peakDown))}
            </span>
          )}
          {activityMode === "24h" && chartSeries.span && <span className="whitespace-nowrap">{chartSeries.span}</span>}
          <CapsuleSeg
            ariaLabel={tr("网络活动视图")}
            value={activityMode}
            onChange={onActivityModeChange}
            options={[
              { id: "live", label: tr("实时") },
              { id: "24h", label: tr("24 小时") },
            ]}
          />
        </div>
      </div>
      <div className="[&_.u5-mono>span:last-child>span:not(:last-child)]:!hidden">
        <DualAreaChart
          stretch={chartSeries.sampleTimeline === "history"}
          sampleTimeline={chartSeries.sampleTimeline}
          downSeries={chartSeries.down}
          upSeries={chartSeries.up}
          timeLabels={chartSeries.times}
          xLabels={chartSeries.labels}
          height={244}
        />
      </div>
    </section>
  );
}

interface RoutingReport {
  config?: { manager?: { failover?: boolean } };
  sync?: { effective_wan1_macs?: string[]; effective_wan2_macs?: string[]; ok?: boolean };
}

export function Routing({ snap }: { snap: NetworkSnapshot }) {
  const caps = useCapabilities();
  const dualWanSupported = isSupported(caps, "dual_wan");
  const proxySupported = isSupported(caps, "proxy");
  const state = useReport<RoutingReport>(dualWanSupported ? "dualwan/state" : "");
  const packages = useReport<{items: {id: string; running: boolean}[]}>(caps.compat ? "rpkg" : "");
  const provider = activeProxyProvider(caps);
  const legacyProxy = packages?.items?.find(p => isKnownProxyPluginId(p.id) || /^(mihomo|clash|sing-box|openclash)$/i.test(p.id));
  if (!dualWanSupported && !proxySupported) return null;
  const sync = state?.sync;
  const failover = state?.config?.manager?.failover;
  const proxyRow = !proxySupported
    ? null
    : caps.compat
      ? (legacyProxy ? { name: legacyProxy.id, text: legacyProxy.running ? tr("运行中") : tr("已停止") } : null)
      : provider?.installed
        ? {
            name: provider.name || provider.id,
            text:
              provider.process === "running"
                ? tr("运行中")
                : provider.process === "starting"
                  ? tr("启动中")
                  : provider.process === "failed"
                    ? tr("异常")
                    : tr("已停止"),
          }
        : null;
  return <section className={sectionCls}>
    <div className="flex justify-between">
      <span className={headCls}>{tr("智能分流")}</span>
      {dualWanSupported && <a className={linkCls} href="/clients">{dualWanText(snap)}</a>}
    </div>
    {dualWanSupported && sync?.ok && <div className="grid grid-cols-2 gap-2 text-[length:var(--u5-fs-sm)]">
      {[sync.effective_wan1_macs, sync.effective_wan2_macs].map((macs,i) =>
        <span key={i}>WAN{i+1} · {tr("绑定 {0} 台", macs?.length ?? 0)}</span>)}
    </div>}
    {dualWanSupported && typeof failover === "boolean" && <Row label={tr("故障切换")} value={failover ? tr("已开启") : tr("未开启")} />}
    {proxyRow && <Row label={tr("代理")} value={proxyRow.name + " · " + proxyRow.text} />}
  </section>;
}

/** One thin segment per hour of the last day, joined to a rounded strip; grey hours were not sampled. */
function LineHealthBar({ slots }: { slots: LineSlot[] }) {
  return <div className="flex h-[6px] gap-[1.5px] overflow-hidden rounded-full">
    {slots.map(s => {
      const at = clock(Date.parse(s.at));
      const [color, tip] = !s.samples ? ["var(--u5-border)", tr("{0} 无采样", at)]
        : s.offline >= s.samples ? ["var(--u5-bad)", tr("{0} 线路故障 (离线 {1}/{2})", at, s.offline, s.samples)]
        : s.offline > 1 ? ["var(--u5-warn)", tr("{0} 线路波动 (离线 {1}/{2})", at, s.offline, s.samples)]
        : s.offline ? ["var(--u5-ok-soft)", tr("{0} 瞬断 {1} 次 (峰值 {2}ms)", at, s.offline, Math.round(s.peak_ms ?? 0))]
        : ["var(--u5-ok)", tr("{0} 正常 (峰值 {1}ms)", at, Math.round(s.peak_ms ?? 0))];
      return <div key={s.at} className="flex-1" title={tip} style={{ background: color }} />;
    })}
  </div>;
}

/** `brief` is the phone's card: carrier, health, latency and the speed test, nothing about the router itself. */
export function WanLines({ snap, brief }: { snap: NetworkSnapshot; brief?: boolean }) {
  const caps = useCapabilities();
  const speedSupported = isSupported(caps, "speedtest");
  const metrics = useMetrics();
  const history = useMetrics(true);
  const [id, setId] = useState("wan1");
  const wans = snap.zte?.wans ?? [];
  const options = wans.length ? wans : metrics?.lines ?? [];
  const selected = options.find(w => w.id === id) ?? options[0];
  const line = metrics?.lines.find(l => l.id === selected?.id);
  const w = wans.find(w => w.id === selected?.id);
  const isWan2 = selected?.id === "wan2";
  const portName =
    portNameByRole(caps, isWan2 ? "wan2" : "wan") ??
    snap.ports.find((p) => p.role === (isWan2 ? "WAN2" : "WAN1"))?.id.toLowerCase() ??
    (isWan2 ? "eth1" : "eth0");
  const past = history?.ports.find(p => p.name === portName)?.history ?? [];
  const live = metrics?.ports.find(p => p.name === portName && p.rates_valid);
  // The physical port's link is live; a pulled cable is the clearest "down".
  const portLink = metrics?.ports.find(p => p.name === portName)?.link;
  const lineState = selected ? wanLineState(w ?? line ?? selected, portLink) : undefined;
  const reasonKey = portLink === false ? "no_carrier" : w?.stateReason;
  const reasonTip = wanStateReasonText(reasonKey) ? tr(wanStateReasonText(reasonKey)!) : undefined;
  const carrier = { mobile: tr("中国移动"), unicom: tr("中国联通"), telecom: tr("中国电信") }[line?.carrier ?? ""];
  const slots = line?.slots ?? [];
  const count = slots.reduce((n,s) => n+s.samples,0);
  const lost = slots.reduce((n,s) => n+s.offline,0);
  const rate = (tx: number, rx: number) => "↑ " + fmtMbps(tx/1e6) + "  ↓ " + fmtMbps(rx/1e6);
  return <>
    <div className="flex flex-col gap-1">
      {selected && <CapsuleSeg className="w-full [&>button]:flex-1" ariaLabel={tr("选择宽带")} value={selected.id} onChange={setId}
        options={options.map(o => ({id:o.id,label:o.id.toUpperCase()}))} />}
      {!brief && <div>
        {line?.ipv4 && <Row label="WAN IPv4" value={line.ipv4 + (line.public ? "" : /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(line.ipv4) ? " · CGNAT" : " · " + tr("内网地址"))} />}
        {line?.ipv6 && <Row label="IPv6" value={line.ipv6} />}
        {w && <Row label={tr("接入方式")} value={[w.proto.toUpperCase(),w.iface].filter(Boolean).join(" / ")} />}
        <Row label={tr("CPU / 内存")} value={[snap.router.cpuLoadPct?.toFixed(1) && snap.router.cpuLoadPct.toFixed(1)+"%", memoryText(snap)].filter(Boolean).join(" · ")} />
        {metrics?.temp_c != null && <Row label={tr("温度")} value={metrics.temp_c+" °C"} />}
      </div>}
    </div>
    <section className={brief ? "flex flex-col gap-2.5" : sectionCls}>
      <div className="flex items-center justify-between gap-3">
        <span className={"flex min-w-0 items-center gap-2 " + headCls}>
          <IspCarrierLogo carrierId={line?.carrier} size={20} />
          <span className="truncate">{carrier || tr("互联网")}</span>
          {lineState === "down" && <span className="font-medium text-[var(--u5-bad)]" title={reasonTip}>{tr("未连接")}</span>}
          {lineState === "unknown" && <span className="font-medium text-[var(--u5-ink-3)]" title={reasonTip ?? tr("基座没有读到这条线路的状态，不代表已断开")}>{tr("状态未知")}</span>}
          {lineState === "up" && ipv6Only(w?.families) && <span className="font-medium text-[var(--u5-warn)]" title={tr("这条线路只看到 IPv6 地址或路由，没有 IPv4")}>{tr("仅 IPv6")}</span>}
        </span>
        {brief ? <span className="u5-mono truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{line?.ipv4}</span>
          : speedSupported ? <a href="/speed" className={linkCls}>{tr("测速")}</a> : null}
      </div>
      <div>
        {w && <Row label={tr("今日流量")} value={"↑ "+fmtBytesShort(w.dailyTx)+"  ↓ "+fmtBytesShort(w.dailyRx)} />}
        {(live || w) && <Row label={tr("实时速率")} value={rate(live?.tx_bps ?? w!.txBps,live?.rx_bps ?? w!.rxBps)} />}
        {!brief && !!past.length && <Row label={tr("峰值带宽")} value={rate(Math.max(...past.map(p=>p.tx_bps)),Math.max(...past.map(p=>p.rx_bps)))} />}
      </div>
      {line && <div className="flex flex-col gap-1.5 pt-0.5">
        <div className="flex items-center justify-between text-[length:var(--u5-fs-xs)]">
          <span className="text-[var(--u5-ink-2)]">{tr("24h 线路健康")}{" "}
            <span className="u5-mono font-semibold text-[var(--u5-ok)]">{count ? ((count-lost)*100/count).toFixed(2)+"%" : "—"}</span>
          </span>
          <span className="u5-mono text-[var(--u5-ink-3)]">{tr("重连 {0} 次",line.reconnects)}</span>
        </div>
        <LineHealthBar slots={slots} />
      </div>}
      <div className="grid auto-cols-fr grid-flow-col gap-1 pt-1.5" aria-label={tr("线路延迟探针")}>
        {line?.probes?.map(p => {
          const ms = p.latency_ms;
          // Opening a page through a node takes several round trips, a ping one.
          const [good, fair] = p.via ? [800, 1500] : [250, 400];
          const color = p.lost ? "var(--u5-bad)" : ms == null ? "var(--u5-ink-3)"
            : ms < good ? "var(--u5-ok)" : ms < fair ? "var(--u5-warn)" : "var(--u5-bad)";
          const title = p.via ? tr("{0}：经代理打开网页的耗时 · {1}", p.label, safe(p.via))
            : p.skipped ? tr("{0}：线路状态未知，本轮未探测", p.label)
            : tr("{0}：直连 ping（{1}）", p.label, p.host);
          return <div key={p.id} title={title} className="flex min-w-0 flex-col items-center justify-center gap-1 py-0.5">
            <div className="inline-flex h-[17px] items-center justify-center gap-0.5">
              <ProbeVendorLogo id={p.id} size={15} />
              {p.via && <span className="whitespace-nowrap rounded-[3px] bg-[var(--u5-blue-soft)] px-[2.5px] text-[8.5px] leading-[12px] text-[var(--u5-blue)]">{tr("代理")}</span>}
            </div>
            <span className="u5-mono text-[length:var(--u5-fs-xs)] font-medium leading-none" style={{color}}>
              {p.lost ? tr("超时") : ms == null ? "—" : (ms < 10 ? ms.toFixed(1) : Math.round(ms)) + "ms"}
            </span>
          </div>;
        })}
      </div>
      {brief && speedSupported && <a href="/speed" className="mt-1 flex h-10 items-center justify-center gap-2 rounded-[var(--u5-r-panel)] bg-[var(--u5-subtle)] text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-blue)] active:opacity-75">
        <IconSpeed size={16} />{tr("一键测速")}
      </a>}
    </section>
  </>;
}

export function dualWanText(snap: NetworkSnapshot): string {
  const d = snap.zte?.dualWan;
  if (!d) return "—";
  if (!d.enabled) return tr("未开启");
  return dualWanModeLabel(d.mode) + (d.mode === "load_balance" && d.ratio ? ` ${d.ratio}` : "");
}

export function memoryText(snap: NetworkSnapshot): string {
  const { memUsedMb: used, memTotalMb: total } = snap.zte ?? {};
  return used !== undefined && total ? `${used} / ${total} MB` : "—";
}

function Row({ label, value, onClick }: { label: string; value: string; onClick?: () => void }) {
  const cls = "u5-mono break-all text-right font-medium";
  return (
    <div className="flex items-center justify-between gap-3 py-[3px] text-[length:var(--u5-fs-sm)]">
      <span className="shrink-0 whitespace-nowrap text-[var(--u5-ink-2)]">{label}</span>
      {onClick ? (
        <button type="button" onClick={onClick} className={`${cls} text-[var(--u5-blue)] hover:underline`}>{value}</button>
      ) : (
        <span className={`${cls} text-[var(--u5-ink)]`}>{value}</span>
      )}
    </div>
  );
}

const sectionCls = "flex flex-col gap-2 border-t border-[var(--u5-hairline)] pt-3.5";
const headCls = "text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-ink)]";
const linkCls = "text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline";

export interface OverviewWanSidebarProps {
  snap: NetworkSnapshot;
  upPorts: number;
  onlineCount: number;
  onOpenHardware: () => void;
  onOpenTopology: () => void;
  onOpenClients: () => void;
  onOpenPlugins: () => void;
  onOpenDns: () => void;
  onOpenEvents: () => void;
}

export function OverviewWanSection({
  snap,
  upPorts,
  onlineCount,
  onOpenHardware,
  onOpenTopology,
  onOpenClients,
  onOpenPlugins,
  onOpenDns,
  onOpenEvents,
}: OverviewWanSidebarProps) {
  const caps = useCapabilities();
  const sr1010 = isSr1010Chassis(caps);
  const dev = deviceInfo(caps);
  const meshSupported = isSupported(caps, "mesh");
  const pluginsSupported = isSupported(caps, "plugins");
  const dnsSupported = isSupported(caps, "dns_filter");
  const historySupported = isSupported(caps, "history");
  const zte = snap.zte;
  const counts = [
    { label: tr("口"), value: `${upPorts}/${snap.ports.length}`, onClick: onOpenHardware },
    ...(meshSupported ? [{ label: "Mesh", value: snap.apNodes.length, onClick: onOpenTopology }] : []),
    { label: tr("终端"), value: onlineCount, onClick: onOpenClients },
    ...(pluginsSupported ? [{ label: tr("插件##数量"), value: zte?.plugins?.running ?? "—", onClick: onOpenPlugins }] : []),
  ];
  return (
    <aside className="u5-sticky-rail u5-pane-scroll flex min-h-0 flex-col justify-start gap-4 border-r border-[var(--u5-hairline)] bg-[var(--u5-canvas)] px-5 py-4">
      <section className="flex flex-col gap-2.5">
        <button
          type="button"
          onClick={onOpenHardware}
          className="group flex flex-col items-center gap-1 pt-0.5 text-center"
          title={tr("查看硬件与物理网口")}
        >
          <div className="flex h-[122px] w-full items-center justify-center">
            {sr1010 ? (
              <SR1010Chassis size={212} leads ports={snap.ports} />
            ) : (
              <GenericChassis size={240} model={dev?.model || snap.router.model} devicePorts={dev?.ports} ports={snap.ports} />
            )}
          </div>
          <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
            {tr("运行 {0}", fmtUptimeZh(snap.router.uptimeSec))}
          </span>
        </button>

        <div className={`u5-mono grid gap-1 rounded-[var(--u5-r-sm)] bg-[var(--u5-subtle)] px-2 py-1.5 text-center text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)] ${counts.length === 4 ? "grid-cols-4" : counts.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
          {counts.map((c) => (
            <button key={c.label} type="button" onClick={c.onClick} className="hover:text-[var(--u5-blue)]">
              <span className="font-semibold text-[var(--u5-ink)]">{c.value}</span> {c.label}
            </button>
          ))}
        </div>

        <WanLines snap={snap} />
      </section>

      <Routing snap={snap} />

      <section className={sectionCls}>
        <span className={headCls}>{tr("服务与存储")}</span>
        <div className="flex flex-col">
          {dnsSupported && (
            <Row
              label={tr("DNS 过滤")}
              value={!zte?.adblock ? "—" : zte.adblock.paused ? tr("已暂停") : zte.adblock.enabled ? tr("运行中") : tr("未开启")}
              onClick={onOpenDns}
            />
          )}
          {pluginsSupported && (
            <Row
              label={tr("插件")}
              value={zte?.plugins ? tr("{0} / {1} 运行中", zte.plugins.running, zte.plugins.installed) : "—"}
              onClick={onOpenPlugins}
            />
          )}
          <Row label={tr("闪存剩余")} value={zte?.flash ? `${fmtBytesShort(zte.flash.free)} / ${fmtBytesShort(zte.flash.total)}` : "—"} />
        </div>
      </section>

      <section className={sectionCls}>
        <div className="flex items-center justify-between">
          <span className={headCls}>{tr("告警")}</span>
          {historySupported && <button type="button" onClick={onOpenEvents} className={linkCls}>{tr("全部事件")}</button>}
        </div>
        <OverviewAlertsBody zte={zte} freshness={snap.freshness} />
      </section>
    </aside>
  );
}
