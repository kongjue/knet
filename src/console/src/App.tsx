import { tr } from "./i18n/index.ts";
import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useState } from "react";
import { LiveRefresh } from "./engine/visiblePolling";
import { sendLiveClientAlias } from "./engine/liveAdapter";
import {
  activeProxyProvider,
  capabilitiesStore,
  isModuleSupported,
  isTabSupported,
  refreshCapabilities,
  useCapabilities,
} from "./engine/capabilities";
import { useConsoleTrialConfirm } from "./engine/consoleUi";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { StatusPulseDot } from "./components/ui/Primitives";
import { ControlStatusBar } from "./components/control/ControlStatusBar";
import { SR1010Defs } from "./components/SR1010Defs";
import type { SearchTarget } from "./components/GlobalSearch";
import { ConsoleShell, type TopTabItem, type V5Module } from "./components/v5/ConsoleShell";
import { AuthGate } from "./components/v5/AuthGate";
import { useAuth } from "./hooks/useAuth";
import { useTheme } from "./hooks/useTheme";
import { useRouter, type AppRoute, type ClientView } from "./hooks/useRouter";
import { telemetryStore, useTelemetryControl } from "./store/telemetryStore";
import type { ThemePreference } from "./utils/theme";

// Route-level code splitting for every page
const pages = {
  overview: () => import("./components/v5/OverviewV5"),
  topology: () => import("./components/v5/TopologyV5"),
  speed: () => import("./features/speed/SpeedPage"),
  diagnose: () => import("./features/diagnose/DiagnosePage"),
  firewall: () => import("./features/firewall/FirewallPage"),
  policy: () => import("./features/policy/PolicyPage"),
  clients: () => import("./components/v5/ClientsV5"),
  hardware: () => import("./components/v5/HardwareV5"),
  timeline: () => import("./features/timeline/TimelineView"),
  proxy: () => import("./features/proxy/ProxyPage"),
  plugins: () => import("./features/plugins/PluginsView"),
  dns: () => import("./features/dns/DnsPage"),
  tools: () => import("./features/zteplus/ZteplusToolsV5"),
  console: () => import("./components/v5/MobileConsoleV6"),
  settings: () => import("./components/v5/SettingsV5"),
};

const OverviewV5 = lazy(() => pages.overview().then((m) => ({ default: m.OverviewV5 })));
const TopologyV5 = lazy(() => pages.topology().then((m) => ({ default: m.TopologyV5 })));
const HomeFloorplan = lazy(() => import("./components/HomeFloorplan").then((m) => ({ default: m.HomeFloorplan })));
const SpeedPage = lazy(() => pages.speed().then((m) => ({ default: m.SpeedPage })));
const DiagnosePage = lazy(pages.diagnose);
const FirewallPage = lazy(() => pages.firewall().then((m) => ({ default: m.FirewallPage })));
const PolicyPage = lazy(pages.policy);
const ClientsV5 = lazy(() => pages.clients().then((m) => ({ default: m.ClientsV5 })));
const HardwareV5 = lazy(() => pages.hardware().then((m) => ({ default: m.HardwareV5 })));
const TimelineView = lazy(() => pages.timeline().then((m) => ({ default: m.TimelineView })));
const ProxyPage = lazy(() => pages.proxy().then((m) => ({ default: m.ProxyPage })));
const PluginsView = lazy(() => pages.plugins().then((m) => ({ default: m.PluginsView })));
const DnsPage = lazy(() => pages.dns().then((m) => ({ default: m.DnsPage })));
const ZteplusToolsV5 = lazy(() => pages.tools().then((m) => ({ default: m.ZteplusToolsV5 })));
const MobileConsoleV6 = lazy(() => pages.console().then((m) => ({ default: m.MobileConsoleV6 })));
const SettingsV5 = lazy(() => pages.settings().then((m) => ({ default: m.SettingsV5 })));

const MODULE_TABS: Record<V5Module, TopTabItem[]> = {
  overview: [{ id: "dashboard", label: tr("网络概览") }],
  hardware: [
    { id: "ports", label: tr("端口与硬件") },
    { id: "radio", label: tr("射频与信道") },
  ],
  topology: [
    { id: "flow", label: tr("网络拓扑") },
    { id: "floorplan", label: tr("户型图") },
  ],
  speed: [{ id: "main", label: tr("测速") }],
  diagnose: [{ id: "main", label: tr("网络诊断") }],
  firewall: [{ id: "main", label: tr("防火墙") }],
  policy: [
    { id: "device", label: tr("设备管控") },
    { id: "rules", label: tr("策略总表") },
  ],
  clients: [{ id: "list", label: tr("网络终端") }],
  timeline: [{ id: "main", label: tr("时光机") }],
  proxy: [
    { id: "overview", label: tr("全球流向") },
    { id: "policy", label: tr("分流策略") },
    { id: "flows", label: tr("实时连接") },
  ],
  plugins: [{ id: "main", label: tr("插件管理") }],
  dns: [
    { id: "filter", label: tr("过滤总览") },
    { id: "lists", label: tr("规则与名单") },
    { id: "resolver", label: tr("加密 DNS") },
    { id: "log", label: tr("查询记录") },
  ],
  tools: [
    { id: "system", label: tr("存储与维护") },
  ],
  console: [{ id: "main", label: tr("控制台") }],
  settings: [{ id: "main", label: tr("面板设置") }],
};

interface ActiveModuleViewProps {
  route: AppRoute;
  themePref: ThemePreference;
  onChangeThemePref: (pref: ThemePreference) => void;
  onSelectModule: (mod: V5Module, tab?: string, builtin?: string) => void;
  onSelectBuiltin: (id: string | null) => void;
  onSelectTab: (tab: string) => void;
  onOpenClient: (id: string) => void;
  onSelectClientView: (view: ClientView) => void;
  onCloseClient: () => void;
  onOpenTimeline: (mac?: string) => void;
  onOpenPolicy: (mac: string) => void;
}

async function saveAlias(id: string, alias: string): Promise<boolean> {
  const mac = telemetryStore.getSnapshot().clients.find((c) => c.id === id)?.mac;
  if (!mac) return false;
  const ok = await sendLiveClientAlias(mac, alias);
  if (ok) void telemetryStore.refreshNow();
  return ok;
}

const ActiveModuleView = memo(function ActiveModuleView({
  route,
  themePref,
  onChangeThemePref,
  onSelectModule,
  onSelectBuiltin,
  onSelectTab,
  onOpenClient,
  onSelectClientView,
  onCloseClient,
  onOpenTimeline,
  onOpenPolicy,
}: ActiveModuleViewProps) {
  switch (route.module) {
    case "overview":
      return (
        <OverviewV5
          onOpenClients={() => onSelectModule("clients")}
          onOpenClientDetail={onOpenClient}
          onOpenTopology={() => onSelectModule("topology")}
          onOpenHardware={() => onSelectModule("hardware")}
          onOpenDns={() => onSelectModule("dns")}
          onOpenPlugins={() => onSelectModule("plugins")}
          onOpenEvents={() => onOpenTimeline()}
        />
      );
    case "topology":
      return route.tab === "floorplan" ? <HomeFloorplan onSelectTab={onSelectTab} /> : <TopologyV5 onSelectClient={onOpenClient} onSelectTab={onSelectTab} />;
    case "speed":
      return <SpeedPage onOpenProxy={() => onSelectModule("proxy")} />;
    case "diagnose":
      return <DiagnosePage key={route.policyMac} mac={route.policyMac} select={onSelectModule} open={onOpenClient} />;
    case "firewall":
      return <FirewallPage onOpenIPv6={() => onSelectModule("plugins", undefined, "ipv6")} />;
    case "policy":
      return (
        <PolicyPage
          key={route.policyMac}
          tab={route.tab}
          mac={route.policyMac}
          onSelectTab={onSelectTab}
          select={onSelectModule}
          open={onOpenClient}
          focus={onOpenPolicy}
        />
      );
    case "clients":
      return (
        <ClientsV5
          selectedClientId={route.clientId}
          clientView={route.clientView ?? "overview"}
          onSelectClientView={onSelectClientView}
          onSelectClient={onOpenClient}
          onCloseClient={onCloseClient}
          onUpdateAlias={saveAlias}
          onOpenTimeline={() => onOpenTimeline()}
        />
      );
    case "hardware":
      return <HardwareV5 activeTab={route.tab} />;
    case "timeline":
      return (
        <TimelineView
          mac={route.policyMac}
          onSelectMac={onOpenTimeline}
          onSelectClient={onOpenClient}
          onBack={() => onSelectModule("console")}
        />
      );
    case "proxy":
      return <ProxyPage tab={route.tab} onSelectTab={onSelectTab} onSelectClient={onOpenClient} onOpenPlugins={() => onSelectModule("plugins")} />;
    case "plugins":
      return <PluginsView builtin={route.builtin} onSelectBuiltin={onSelectBuiltin} onSelectModule={onSelectModule} />;
    case "dns":
      return <DnsPage tab={route.tab} select={onSelectTab} open={onOpenClient} devices={() => onSelectModule("clients")} plugins={() => onSelectModule("plugins")} />;
    case "tools":
      return <ZteplusToolsV5 />;
    case "console":
      return <MobileConsoleV6 onNavigate={onSelectModule} />;
    case "settings":
      return <SettingsV5 onOpenClient={onOpenClient} onOpenTimeline={onOpenTimeline} section={route.tab} setSection={onSelectTab} themePref={themePref} onChangeThemePref={onChangeThemePref} />;
  }
});

export function App() {
  const { authState, unlock, retry } = useAuth(true);
  const caps = useCapabilities();
  const [compatDismissed, setCompatDismissed] = useState(false);
  const { route, routeKey, navigate, selectModule, selectTab, openClient, selectClientView, closeClient, openTimeline } = useRouter();
  const openPolicy = useCallback((mac: string) => navigate({ module: "policy", tab: "device", policyMac: mac }), [navigate]);
  const selectBuiltin = useCallback((id: string | null) => navigate({ module: "plugins", builtin: id ?? undefined }, { replace: true }), [navigate]);
  const { liveReady, liveOffline, live, pausedForSpeed, freshness } = useTelemetryControl();

  const capsResolved = caps.status === "ready" || caps.status === "compat";
  const effectiveModule: V5Module = capsResolved && !isModuleSupported(caps, route.module) ? "overview" : route.module;
  const visibleTabs = useMemo<TopTabItem[]>(() => {
    if (effectiveModule === "proxy") {
      const provider = activeProxyProvider(caps);
      if (provider?.installed && provider.adapter && provider.adapter !== "zteclash/1") {
        return [{ id: "overview", label: tr("代理") }];
      }
    }
    const filtered = MODULE_TABS[effectiveModule].filter((t) => isTabSupported(caps, effectiveModule, t.id));
    return filtered.length ? filtered : [MODULE_TABS[effectiveModule][0]];
  }, [caps, effectiveModule]);
  const effectiveTab =
    effectiveModule === "settings"
      ? route.tab
      : visibleTabs.some((t) => t.id === route.tab)
        ? route.tab
        : visibleTabs[0].id;
  const effectiveRoute = useMemo<AppRoute>(
    () =>
      effectiveModule === route.module && effectiveTab === route.tab
        ? route
        : { ...route, module: effectiveModule, tab: effectiveTab },
    [route, effectiveModule, effectiveTab],
  );

  const activeModule = effectiveRoute.module;
  const { themePref, setThemePref, dark, toggleTheme } = useTheme();

  useEffect(() => {
    return capabilitiesStore.start(authState === "authenticated");
  }, [authState]);

  useEffect(() => {
    if (!capsResolved) return;
    if (effectiveModule !== route.module || effectiveTab !== route.tab) {
      navigate({ module: effectiveModule, tab: effectiveTab }, { replace: true });
    }
  }, [capsResolved, effectiveModule, effectiveTab, route.module, route.tab, navigate]);

  useEffect(() => {
    return telemetryStore.startPolling(authState === "authenticated" && capsResolved && live && !pausedForSpeed);
  }, [authState, capsResolved, live, pausedForSpeed]);

  const trialConfirm = useConsoleTrialConfirm(authState === "authenticated" && caps.status === "ready" && liveReady);

  useEffect(() => {
    if (authState !== "authenticated" || !capsResolved) return;
    const preload = async () => {
      try {
        await pages[activeModule]();
      } catch (err) {
        void err;
      }
    };
    void preload();
  }, [authState, capsResolved, activeModule]);

  const goToSearchTarget = useCallback(
    (target: SearchTarget) => {
      if (target.kind === "device") {
        openClient(target.clientId);
        return;
      }
      selectModule(target.module, target.tab, target.builtin);
    },
    [openClient, selectModule],
  );

  const handleOpenDeviceByMac = useCallback(
    (mac: string) => {
      const hit = telemetryStore
        .getSnapshot()
        .clients.find((c) => c.mac.toUpperCase() === mac.toUpperCase());
      if (!hit) return false;
      openClient(hit.id);
      return true;
    },
    [openClient],
  );

  if (authState === "checking") {
    return <div className="min-h-dvh w-full bg-[var(--u5-canvas)]" />;
  }
  if (authState === "locked") {
    return <AuthGate onUnlocked={unlock} />;
  }
  if (authState === "offline") {
    return (
      <div className="flex min-h-dvh w-full flex-col items-center justify-center gap-3 bg-[var(--u5-canvas)] px-6 text-center text-[var(--u5-ink)]">
        <div className="text-[length:var(--u5-fs-md)] font-semibold">{tr("无法连接网关")}</div>
        <button type="button" onClick={retry} className="u5-btn u5-btn-primary">
          {tr("重试连接")}
        </button>
      </div>
    );
  }

  // Wait for the initial capabilities response so navigation never flickers.
  if (caps.status === "idle" || caps.status === "loading") {
    return <div className="min-h-dvh w-full bg-[var(--u5-canvas)]" />;
  }
  if (caps.status === "error" && !caps.loadedOnce) {
    return (
      <div className="flex min-h-dvh w-full flex-col items-center justify-center gap-3 bg-[var(--u5-canvas)] px-6 text-center text-[var(--u5-ink)]">
        <div className="text-[length:var(--u5-fs-md)] font-semibold">{tr("无法读取路由器能力")}</div>
        {caps.error && <div className="max-w-sm text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{caps.error}</div>}
        <button type="button" onClick={() => void refreshCapabilities()} className="u5-btn u5-btn-primary">
          {tr("重试")}
        </button>
      </div>
    );
  }

  const liveActive = live && !liveOffline && !pausedForSpeed;

  const notices = (
    <>
      {caps.compat && !compatDismissed && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-center gap-3 border-b border-[var(--u5-hairline)] bg-[var(--u5-subtle)] px-4 py-1.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]"
        >
          <span>{tr("当前基座较旧，部分功能可能不可用")}</span>
          <button
            type="button"
            onClick={() => setCompatDismissed(true)}
            className="text-[var(--u5-ink-3)] hover:text-[var(--u5-ink)]"
          >
            {tr("知道了")}
          </button>
        </div>
      )}
      {caps.error && caps.loadedOnce && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-center gap-2.5 border-b border-[var(--u5-hairline)] bg-[var(--u5-warn-soft)] px-4 py-1.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-warn)]"
        >
          <span>{tr("能力状态刷新失败：{0}", caps.error)}</span>
          <button
            type="button"
            onClick={() => void refreshCapabilities()}
            className="underline"
          >
            {tr("重试")}
          </button>
        </div>
      )}
      {trialConfirm.error && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-center gap-3 border-b border-[var(--u5-hairline)] bg-[var(--u5-warn-soft)] px-4 py-1.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-warn)]"
        >
          <span>{tr("新界面试用确认失败：{0}", trialConfirm.error)}</span>
          <button type="button" onClick={trialConfirm.dismiss} className="underline">
            {tr("关闭")}
          </button>
        </div>
      )}
    </>
  );

  return (
    <>
      <SR1010Defs />
      <ConsoleShell
        activeModule={activeModule}
        onSelectModule={(mod) => selectModule(mod)}
        tabs={visibleTabs}
        activeTab={visibleTabs.length === 1 ? visibleTabs[0].id : effectiveRoute.tab}
        onSelectTab={(tab) => selectTab(tab)}
        live={live}
        liveOffline={liveOffline}
        freshness={freshness}
        pausedForSpeed={pausedForSpeed}
        onToggleLive={telemetryStore.toggleLive}
        dark={dark}
        onToggleTheme={toggleTheme}
        onSearchGo={goToSearchTarget}
        topNotice={notices}
        statusBar={<ControlStatusBar onOpenDevice={handleOpenDeviceByMac} />}
      >
        {!liveReady ? (
          <div className="flex min-h-[60vh] flex-col items-center justify-center gap-2 p-8 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">
            <StatusPulseDot tone={liveOffline ? "amber" : "green"} pulse={!liveOffline} />
            <span>{liveOffline ? tr("无法连接主路由，正在重试…") : tr("正在读取实时遥测…")}</span>
          </div>
        ) : (
          <LiveRefresh.Provider value={liveActive}>
            <ErrorBoundary key={activeModule} resetKey={routeKey}>
              <Suspense
                fallback={
                  <div className="flex min-h-[40vh] items-center justify-center text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">
                    {tr("加载中…")}
                  </div>
                }
              >
                <div
                  role="tabpanel"
                  aria-label={visibleTabs.find((t) => t.id === effectiveRoute.tab)?.label ?? visibleTabs[0].label}
                  className="flex min-h-0 min-w-0 flex-1 flex-col"
                >
                  <ActiveModuleView
                    route={effectiveRoute}
                    themePref={themePref}
                    onChangeThemePref={setThemePref}
                    onSelectModule={selectModule}
                    onSelectBuiltin={selectBuiltin}
                    onSelectTab={selectTab}
                    onOpenClient={openClient}
                    onSelectClientView={selectClientView}
                    onCloseClient={closeClient}
                    onOpenTimeline={openTimeline}
                    onOpenPolicy={openPolicy}
                  />
                </div>
              </Suspense>
            </ErrorBoundary>
          </LiveRefresh.Provider>
        )}
      </ConsoleShell>
    </>
  );
}

export default App;
