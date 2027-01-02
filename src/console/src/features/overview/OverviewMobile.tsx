import { useChannels, type OverviewActivityMode } from "./OverviewData";
import { useMetrics } from "../../hooks/useMetrics";
import {
  deviceDisplayName,
  hasWirelessTelemetry,
  isAnySupported,
  isSupported,
  useCapabilities,
} from "../../engine/capabilities";
import { tr } from "../../i18n/index.ts";
import {
  IconChevronRight as ChevronRight,
  IconTimeMachine as TimeMachine,
  IconContainer as Container,
  IconCpu as Cpu,
  IconShieldCheck as Shield,
  IconLaptop as Laptop,
  IconSearch as Search,
  IconTopology as Topology,
  IconWifi as Wifi,
} from "../../components/v5/KubaiIcons";
import type { ClientDevice, NetworkSnapshot } from "../../types/network";
import {
  DualAreaChart,
  OutlineSeg,
  WifiSignalRuler,
  fmtGb,
  fmtMbps,
  fmtUptimeZh,
} from "../../components/v5/ConsolePrimitives";
import { FreshnessBadge, WanLines, dualWanText, memoryText, type OverviewChartSeries } from "./OverviewWanSection";
import { MobileActiveClientsSection, type SignalDot } from "./OverviewClientsSection";

export interface OverviewMobileProps {
  snap: NetworkSnapshot;
  onlineCount: number;
  activeTiles: ClientDevice[];
  upPorts: number;
  chartSeries: OverviewChartSeries;
  activityMode: OverviewActivityMode;
  onActivityModeChange: (mode: OverviewActivityMode) => void;
  todayGb: number;
  signalDots: SignalDot[];
  weakWifiCount: number;
  clientVolume: (c: ClientDevice) => number;
  volumeText: (c: ClientDevice) => string;
  onOpenClients: () => void;
  onOpenClientDetail: (id: string) => void;
  onOpenTopology: () => void;
  onOpenHardware: () => void;
  onOpenDns: () => void;
  onOpenPlugins: () => void;
  onOpenEvents: () => void;
}

export function OverviewMobile({
  snap,
  onlineCount,
  activeTiles,
  upPorts,
  chartSeries,
  activityMode,
  onActivityModeChange,
  todayGb,
  signalDots,
  weakWifiCount,
  clientVolume,
  volumeText,
  onOpenClients,
  onOpenClientDetail,
  onOpenTopology,
  onOpenHardware,
  onOpenDns,
  onOpenPlugins,
  onOpenEvents,
}: OverviewMobileProps) {
  const caps = useCapabilities();
  const dualWanSupported = isSupported(caps, "dual_wan");
  const meshSupported = isSupported(caps, "mesh");
  const wirelessSupported = hasWirelessTelemetry(caps);
  const dnsSupported = isAnySupported(caps, ["dns_filter", "dns_optimizer"]);
  const dnsFilterSupported = isSupported(caps, "dns_filter");
  const pluginsSupported = isSupported(caps, "plugins");
  const historySupported = isSupported(caps, "history");
  const channels = useChannels();
  const temp = useMetrics(true)?.temp_c;
  const zte = snap.zte;
  const shortcuts = [
    { id: "topo", label: tr("拓扑"), icon: Topology, onClick: onOpenTopology },
    ...(dnsSupported ? [{ id: "dns", label: tr("DNS 过滤"), icon: Shield, onClick: onOpenDns }] : []),
    ...(pluginsSupported ? [{ id: "plugins", label: tr("插件"), icon: Container, onClick: onOpenPlugins }] : []),
  ];
  const rows = [
    ...(dualWanSupported ? [{ label: tr("宽带分流"), value: dualWanText(snap), onClick: onOpenClients }] : []),
    ...(dnsFilterSupported ? [{ label: tr("今日 DNS 拦截"), value: zte?.adblock ? zte.adblock.blocked.toLocaleString() : "—", onClick: onOpenDns }] : []),
    {
      label: tr("CPU / 内存"),
      value: `${typeof snap.router.cpuLoadPct === "number" ? `${snap.router.cpuLoadPct.toFixed(0)}%` : "—"}  ${memoryText(snap)}`,
      onClick: onOpenHardware,
    },
    ...(temp != null ? [{ label: tr("温度"), value: `${temp} °C`, onClick: onOpenHardware }] : []),
    { label: tr("运行时间"), value: fmtUptimeZh(snap.router.uptimeSec), onClick: onOpenHardware },
  ];

  const isStale = snap.freshness === "stale";
  const isPaused = snap.freshness === "paused";
  const dotClass = isStale
    ? "bg-[var(--u5-warn)] shadow-[0_0_0_3px_var(--u5-warn-soft)]"
    : isPaused
      ? "bg-[var(--u5-ink-3)]"
      : "bg-[var(--u5-ok)] shadow-[0_0_0_3px_var(--u5-ok-soft)]";

  return (
    <div className="flex flex-col gap-4 bg-[var(--u5-m-bg)] px-4 pt-2 pb-6">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if ("serviceWorker" in navigator) {
                void navigator.serviceWorker
                  .getRegistration()
                  .then((reg) => reg?.update())
                  .catch((err: unknown) => {
                    if (!(err instanceof DOMException && err.name === "AbortError")) {
                      console.warn("[OverviewMobile] SW update failed:", err);
                    }
                  });
              }
              window.location.reload();
            }}
            aria-label={tr("刷新页面")}
            className="u5-glass-pill !px-3.5 !gap-2 active:scale-[0.97]"
          >
            <span className={`h-2.5 w-2.5 rounded-full ${dotClass}`} />
            <span className="text-[length:var(--u5-fs-md)] font-semibold tracking-[-0.01em] text-[var(--u5-ink)]">{deviceDisplayName(caps, snap.router.model)}</span>
          </button>
          <FreshnessBadge freshness={snap.freshness} />
        </div>

        <div className="u5-glass-pill">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("homelab:open-search"))}
            aria-label={tr("全局搜索")}
          >
            <Search size={17} strokeWidth={1.9} />
          </button>
          {historySupported && (
            <button type="button" onClick={onOpenEvents} aria-label={tr("系统与连接日志")}>
              <TimeMachine size={17} strokeWidth={1.9} />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 px-1">
        <button type="button" onClick={onOpenHardware} className="flex min-w-0 items-center gap-2 text-left active:opacity-75">
          <span className="u5-mono truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink-2)]">
            {snap.router.gatewayIp || tr("运行 {0}", fmtUptimeZh(snap.router.uptimeSec))}
          </span>
        </button>

        <div className="u5-mono flex shrink-0 items-center gap-3 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">
          <button type="button" onClick={onOpenHardware} className="inline-flex items-center gap-1 active:opacity-70" aria-label={tr("在线网口")}>
            <Cpu size={14} className="text-[var(--u5-ink-3)]" />
            <span>{upPorts}</span>
          </button>
          {meshSupported && (
            <button type="button" onClick={onOpenTopology} className="inline-flex items-center gap-1 active:opacity-70" aria-label={tr("Mesh 节点")}>
              <Wifi size={14} className="text-[var(--u5-ink-3)]" />
              <span>{snap.apNodes.length}</span>
            </button>
          )}
          <button type="button" onClick={onOpenClients} className="inline-flex items-center gap-1 active:opacity-70" aria-label={tr("在线终端")}>
            <Laptop size={14} className="text-[var(--u5-ink-3)]" />
            <span>{onlineCount}</span>
          </button>
        </div>
      </div>

      <section className="u5-m-card flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <span className="text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{tr("网络活动")}</span>
            <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
              {activityMode === "live" ? chartSeries.span : tr("过去 24 小时")}
            </span>
          </div>
          <OutlineSeg
            ariaLabel={tr("网络活动视图")}
            value={activityMode}
            onChange={onActivityModeChange}
            options={[
              { id: "live", label: tr("实时") },
              { id: "24h", label: tr("24 小时") },
            ]}
          />
        </div>

        <div className="u5-mono flex flex-wrap items-baseline justify-between gap-2 text-[length:var(--u5-fs-md)] font-semibold">
          <div className="inline-flex items-baseline gap-3">
            <span className="text-[length:var(--u5-fs-sm)] font-normal text-[var(--u5-ink-2)]">{tr("实时速率")}</span>
            <span className="text-[var(--rate-up)]">↑ {fmtMbps(snap.zte?.upMbps ?? snap.router.wan1UpMbps)}</span>
            <span className="text-[var(--rate-down)]">↓ {fmtMbps(snap.zte?.downMbps ?? snap.router.wan1DownMbps)}</span>
          </div>
          <span className="text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-2)]">{tr("今日总计")} {fmtGb(todayGb)}</span>
        </div>

        <div className="u5-mono flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
          <span>{activityMode === "24h" ? chartSeries.span : tr("实时采样")}</span>
          {(chartSeries.notice || chartSeries.coverage) && (
            <span role="status">{chartSeries.notice || chartSeries.coverage}</span>
          )}
        </div>

        <DualAreaChart
          stretch={chartSeries.sampleTimeline === "history"}
          sampleTimeline={chartSeries.sampleTimeline}
          downSeries={chartSeries.down}
          upSeries={chartSeries.up}
          timeLabels={chartSeries.times}
          xLabels={chartSeries.labels}
          height={146}
        />
      </section>

      <section className="u5-m-card flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{dualWanSupported ? tr("双宽带") : tr("外网宽带")}</span>
          {dualWanSupported && (
            <button type="button" onClick={onOpenClients} className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-blue)]">
              {dualWanText(snap)}
            </button>
          )}
        </div>
        <WanLines snap={snap} brief />
      </section>

      {wirelessSupported && (
      <section className="u5-m-card flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <span className="text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{tr("无线覆盖")}</span>
            <span className={`text-[length:var(--u5-fs-sm)] font-medium ${signalDots.length === 0 ? "text-[var(--u5-ink-3)]" : weakWifiCount === 0 ? "text-[var(--u5-ok)]" : "text-[var(--u5-warn)]"}`}>
              {signalDots.length === 0 ? tr("暂无信号样本") : weakWifiCount === 0 ? tr("5G 良好") : tr("5G {0} 台弱信号", weakWifiCount)}
            </span>
          </div>
        </div>

        {signalDots.length > 0 && <WifiSignalRuler dots={signalDots} compact />}
        {snap.apNodes.map(ap => channels(ap) && <div key={ap.id} className="text-xs">{ap.name} · {channels(ap)}</div>)}
        <div className="flex justify-between text-sm text-[var(--u5-blue)]">
          <a href="/hardware?tab=radio">{tr("射频")}</a>
          <a href="/topology?tab=floorplan">{tr("户型图")}</a>
        </div>
      </section>
      )}

      <section className={`grid gap-2.5 ${shortcuts.length === 3 ? "grid-cols-3" : shortcuts.length === 2 ? "grid-cols-2" : "grid-cols-1"}`}>
        {shortcuts.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="flex items-center justify-center gap-2 rounded-[var(--u5-r-panel)] bg-[var(--u5-surface)] py-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)] transition active:bg-[var(--u5-hover)] dark:shadow-none"
            >
              <Icon size={17} strokeWidth={1.8} className="text-[var(--u5-ink-2)]" />
              <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">{item.label}</span>
            </button>
          );
        })}
      </section>

      <MobileActiveClientsSection
        activeTiles={activeTiles}
        onlineCount={onlineCount}
        clientVolume={clientVolume}
        volumeText={volumeText}
        onOpenClients={onOpenClients}
        onOpenClientDetail={onOpenClientDetail}
      />

      <section className="u5-m-card divide-y divide-[var(--u5-hairline)] text-[length:var(--u5-fs-base)]">
        {rows.map((r) => (
          <button key={r.label} type="button" onClick={r.onClick} className="flex min-h-[48px] w-full items-center justify-between px-4 py-2.5 text-left active:bg-[var(--u5-hover)]">
            <span className="text-[var(--u5-ink)]">{r.label}</span>
            <span className="u5-mono inline-flex items-center gap-1.5 text-[var(--u5-ink-2)]">
              <span>{r.value}</span>
              <ChevronRight size={14} className="text-[var(--u5-ink-3)]" />
            </span>
          </button>
        ))}
      </section>
    </div>
  );
}
