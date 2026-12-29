import { tr } from "../../i18n/index.ts";
import {
  IconBell as Bell, IconChevronRight as ChevronRight, IconContainer, IconCpu, IconGlobe, IconHardDrive, IconRadio, IconSearch as Search, IconLock, IconSettings, IconShield,
  IconShieldCheck, IconSpeed, IconTimeMachine, IconTopology, IconWifi, type UIIconProps,
  IconActivity, IconCircleCheck,
} from "./KubaiIcons";
import { alertsView, issueLabel, issueAge } from "../../engine/activeAlerts.ts";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { isModuleSupported, isTabSupported, useCapabilities } from "../../engine/capabilities";
import { fmtBytesShort } from "../../engine/zteApi.ts";
import { useMetrics } from "../../hooks/useMetrics";
import { MobileGlassHeader } from "./ConsolePrimitives";
import type { V5Module } from "./ConsoleShell";

interface Entry {
  module: V5Module;
  tab?: string;
  title: string;
  value?: string;
  icon: React.ComponentType<UIIconProps>;
}

const select = (s: TelemetryState) => ({
  zte: s.snap.zte,
  freshness: s.snap.freshness,
  nodes: s.snap.apNodes.length,
  ports: s.snap.ports.filter((p) => p.status !== "down").length,
  wireless: s.snap.clients.filter((c) => c.online && c.band !== "wired").length,
});

/** Phone index: four large tiles for what is used most, the rest in two groups. */
export function MobileConsoleV6({ onNavigate }: { onNavigate: (module: V5Module, tab?: string) => void }) {
  const caps = useCapabilities();
  const { zte, freshness, nodes, ports, wireless } = useTelemetrySlice(select, shallowEqual);
  const temp = useMetrics(true)?.temp_c;
  const alerts = alertsView(zte, freshness);
  const allow = (e: Entry) => (e.tab ? isTabSupported(caps, e.module, e.tab) : isModuleSupported(caps, e.module));
  const rawTiles: Entry[] = [
    { module: "speed", title: tr("即时测速"), value: zte?.wans.length ? tr("{0} 条宽带", zte.wans.length) : undefined, icon: IconSpeed },
    { module: "topology", tab: "floorplan", title: tr("户型与信号"), value: nodes ? tr("{0} 个子路由", nodes) : undefined, icon: IconWifi },
    { module: "hardware", title: tr("硬件与网口"), value: [temp != null ? `${temp}°C` : "", tr("{0} 口", ports)].filter(Boolean).join(" / "), icon: IconCpu },
    { module: "hardware", tab: "radio", title: tr("无线与射频"), value: wireless ? tr("{0} 终端", wireless) : undefined, icon: IconRadio },
  ];
  const tiles = rawTiles.filter(allow);
  const rawGroups: Array<[string, Entry[]]> = [
    [tr("网络与安全"), [
      { module: "diagnose", title: tr("网络诊断"), icon: IconActivity },
      { module: "topology", title: tr("网络拓扑"), icon: IconTopology },
      { module: "policy", title: tr("安全防护"), icon: IconLock },
      { module: "firewall", title: tr("防火墙"), icon: IconShield },
      { module: "dns", tab: "filter", title: tr("DNS 与过滤"), value: zte?.adblock ? tr("今日拦截 {0}", zte.adblock.blocked) : undefined, icon: IconShieldCheck },
      { module: "proxy", title: tr("代理"), icon: IconGlobe },
    ]],
    [tr("服务与系统"), [
      { module: "timeline", title: tr("时光机"), icon: IconTimeMachine },
      { module: "plugins", title: tr("插件管理"), value: zte?.plugins ? `${zte.plugins.running}/${zte.plugins.installed}` : undefined, icon: IconContainer },
      { module: "tools", tab: "system", title: tr("存储与维护"), value: zte?.flash ? tr("剩余 {0}", fmtBytesShort(zte.flash.free)) : undefined, icon: IconHardDrive },
      { module: "settings", title: tr("面板设置"), icon: IconSettings },
    ]],
  ];
  const groups: Array<[string, Entry[]]> = rawGroups
    .map(([label, rows]): [string, Entry[]] => [label, rows.filter(allow)])
    .filter(([, rows]) => rows.length > 0);
  const mark = "flex shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]";
  return (
    <div className="flex flex-col gap-5 px-4 pt-2 pb-6">
      <MobileGlassHeader
        title={tr("控制台")}
        right={
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("homelab:open-search"))} aria-label={tr("全局搜索")} className="u5-glass-btn">
            <Search size={17} strokeWidth={1.9} />
          </button>
        }
      />
      <div className="flex flex-col gap-3">
        {alerts.state === "issues" && (
          <section className="u5-m-card flex flex-col gap-2 border border-[var(--u5-warn)]/35 bg-[var(--u5-warn-soft)] px-4 py-3 text-[length:var(--u5-fs-base)] text-[var(--u5-warn)]">
            {alerts.issues.map((a) => (
              <div key={a.key} className={`flex items-start gap-2 ${a.severity === "critical" ? "text-[var(--u5-bad)]" : ""}`}>
                <Bell size={16} className="mt-0.5 shrink-0" />
                <span className="min-w-0 flex-1 break-words">{issueLabel(a)}</span>
                {issueAge(a.forS) && <span className="u5-mono shrink-0 text-[length:var(--u5-fs-sm)] opacity-80">{issueAge(a.forS)}</span>}
              </div>
            ))}
            {alerts.stale && <span className="text-[length:var(--u5-fs-sm)]">{tr("告警状态可能不是最新")}</span>}
          </section>
        )}
        {(alerts.state === "checking" || alerts.state === "unavailable") && (
          <div className="px-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
            {alerts.state === "checking" ? tr("正在读取告警…") : tr("暂时读不到告警状态")}
          </div>
        )}
        {alerts.state === "ok" && (
          <section className="u5-m-card flex items-center gap-2 border border-[var(--u5-ok)]/30 bg-[var(--u5-ok-soft)] px-4 py-3 text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ok)]">
            <IconCircleCheck size={16} className="shrink-0" />
            {tr("系统运行正常")}
          </section>
        )}
        <section className="grid grid-cols-2 gap-3">
          {tiles.map(({ icon: Icon, ...e }) => (
            <button key={e.title} type="button" onClick={() => onNavigate(e.module, e.tab)} className="u5-m-card flex flex-col gap-3 p-4 text-left transition active:bg-[var(--u5-hover)]">
              <span className="flex items-center justify-between gap-2">
                <span className={`${mark} h-9 w-9`}><Icon size={18} strokeWidth={1.9} variant="line-duo" /></span>
                <span className="u5-mono truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-3)]">{e.value}</span>
              </span>
              <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{e.title}</span>
            </button>
          ))}
        </section>
      </div>
      {groups.map(([label, rows]) => (
        <section key={label} className="flex flex-col gap-2">
          <h2 className="px-1 text-[length:var(--u5-fs-sm)] font-medium tracking-wide text-[var(--u5-ink-3)]">{label}</h2>
          <div className="u5-m-card divide-y divide-[var(--u5-hairline)] overflow-hidden">
            {rows.map(({ icon: Icon, ...e }) => (
              <button key={e.title} type="button" onClick={() => onNavigate(e.module, e.tab)} className="flex min-h-[48px] w-full items-center justify-between px-4 py-3 text-left active:bg-[var(--u5-hover)]">
                <span className="flex min-w-0 items-center gap-3">
                  <span className={`${mark} h-8 w-8`}><Icon size={17} strokeWidth={1.85} variant="line-duo" /></span>
                  <span className="truncate text-[length:var(--u5-fs-md)] font-medium text-[var(--u5-ink)]">{e.title}</span>
                </span>
                <span className="u5-mono inline-flex shrink-0 items-center gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{e.value}<ChevronRight size={14} /></span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
