import { useCallback, useState } from "react";
import { tr } from "../../i18n";
import { zte } from "../../engine/zteApi";
import {
  activeProxyProvider,
  proxyCapability,
  reasonKind,
  refreshCapabilities,
  useCapabilities,
  type ProxyProvider,
} from "../../engine/capabilities";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { IconExternalLink } from "../../components/v5/KubaiIcons";
import { MobileGlassHeader, OutlineSeg } from "../../components/v5/ConsolePrimitives";
import { CapabilityNotice } from "../../components/CapabilityNotice";
import { PluginMarket } from "../plugins/PluginActions";
import { Banner, Panel, SettingRow, ZtePage, useAction, useRouterData } from "../zte/ui";
import { isKnownProxyAdapter, normalizeProxyApiBase, PROXY_PLUGIN_ID, type Metrics, type Status } from "./api";
import type { NetworkScope, ProxyTabProps } from "./shared";
import { ProxyOverviewTab } from "./ProxyOverviewTab";
import { ProxyPolicyTab } from "./ProxyPolicyTab";
import { ProxyFlowsTab } from "./ProxyFlowsTab";
import "./proxy.css";

interface Item {
  id: string;
  running: boolean;
  manifest: { version?: string };
  network_config?: NetworkScope;
}

export interface ProxyPageProps {
  tab: string; // overview | policy | flows
  onSelectTab: (tab: string) => void;
  onSelectClient: (id: string) => void;
  onOpenPlugins: () => void;
}

const NO_SCOPE: NetworkScope = { dns_scope: "off", redirect_scope: "off", devices: [] };

const PROCESS_LABELS: Record<string, { label: string; tone: string }> = {
  running: { label: tr("运行中"), tone: "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]" },
  starting: { label: tr("启动中"), tone: "bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]" },
  stopped: { label: tr("已停止"), tone: "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]" },
  failed: { label: tr("启动失败"), tone: "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]" },
};

const TRAFFIC_LABELS: Record<string, string> = {
  active: tr("正在代理流量"),
  paused: tr("代理已暂停"),
  inactive: tr("未接管流量"),
  unknown: tr("未知"),
};

function UnknownAdapterProxyView({
  provider,
  onAfterAction,
}: {
  provider: ProxyProvider;
  onAfterAction: () => Promise<unknown>;
}) {
  const { busy, run, notice } = useAction();
  const proc = PROCESS_LABELS[provider.process] ?? {
    label: provider.process || tr("未知"),
    tone: "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]",
  };
  const running = provider.process === "running";
  const act = (action: "start" | "stop" | "restart") => {
    const done = { start: tr("已启动"), stop: tr("已停止"), restart: tr("已重启") }[action];
    void run(
      action,
      async () => {
        try {
          await zte(`rpkg/${encodeURIComponent(provider.id)}/${action}`, "POST", undefined, AbortSignal.timeout(50_000));
        } finally {
          await onAfterAction();
        }
      },
      `${provider.name || provider.id} ${done}`,
    );
  };

  return (
    <ZtePage title={tr("代理")}>
      <div className="px-console">
        {notice}
        {provider.error && <Banner tone="bad">{provider.error}</Banner>}
        <Panel
          title={provider.name || provider.id}
          actions={<span className={`u5-badge ${proc.tone}`}>{proc.label}</span>}
        >
          <div className="flex flex-col">
            <SettingRow label={tr("名称")}>
              <span className="font-medium text-[var(--u5-ink)]">{provider.name || provider.id}</span>
            </SettingRow>
            <SettingRow label={tr("版本")}>
              <span className="u5-mono text-[var(--u5-ink-2)]">
                {provider.version ? `v${provider.version}` : "—"}
              </span>
            </SettingRow>
            <SettingRow label={tr("状态")}>
              <span className="text-[var(--u5-ink-2)]">
                {[proc.label, TRAFFIC_LABELS[provider.traffic] ?? ""].filter(Boolean).join(" · ")}
              </span>
            </SettingRow>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--u5-hairline)] pt-4">
            {running ? (
              <>
                <button type="button" disabled={!!busy} className="u5-btn u5-btn-secondary" onClick={() => act("restart")}>
                  {busy === "restart" ? tr("重启中…") : tr("重启")}
                </button>
                <button type="button" disabled={!!busy} className="u5-btn u5-btn-danger" onClick={() => act("stop")}>
                  {busy === "stop" ? tr("停止中…") : tr("停止")}
                </button>
              </>
            ) : (
              <button type="button" disabled={!!busy} className="u5-btn u5-btn-primary" onClick={() => act("start")}>
                {busy === "start" ? tr("启动中…") : tr("启动")}
              </button>
            )}
            {provider.open_url && (
              <a
                href={provider.open_url}
                target="_blank"
                rel="noreferrer"
                className={`u5-btn ${running ? "u5-btn-primary" : "u5-btn-secondary"}`}
              >
                <IconExternalLink size={13} />
                <span>{tr("打开插件页面")}</span>
              </a>
            )}
          </div>
        </Panel>
      </div>
    </ZtePage>
  );
}

export function ProxyPage({ tab, onSelectTab, onSelectClient, onOpenPlugins }: ProxyPageProps) {
  const caps = useCapabilities();
  const [market, setMarket] = useState(false);
  const proxyCap = proxyCapability(caps);
  const provider = activeProxyProvider(caps);
  const useCapProxy = !caps.compat && proxyCap !== null;
  const targetPluginId = provider?.id || PROXY_PLUGIN_ID;

  // Unknown adapters do not need KNet Proxy scope polling, only capabilities + start/stop.
  const isUnknownAdapter = Boolean(
    useCapProxy && provider?.installed && provider.adapter && !isKnownProxyAdapter(provider.adapter),
  );
  const rpkg = useRouterData(
    () => (isUnknownAdapter ? Promise.resolve({ items: [] as Item[] }) : zte<{ items: Item[] | null }>("rpkg")),
    isUnknownAdapter ? 0 : 15000,
  );
  const refreshAll = useCallback(
    () => Promise.all([refreshCapabilities(), rpkg.refresh()]),
    [rpkg.refresh],
  );
  const plugin = rpkg.data?.items?.find((p) => p.id === targetPluginId);
  const { busy: startBusy, run: runStart, notice: startNotice } = useAction();

  if (isUnknownAdapter && provider) {
    return <UnknownAdapterProxyView provider={provider} onAfterAction={refreshAll} />;
  }

  const installed = useCapProxy ? Boolean(provider?.installed) : Boolean(plugin);
  const running = useCapProxy
    ? Boolean(provider?.installed && provider.process === "running")
    : Boolean(plugin?.running);
  const apiBase = normalizeProxyApiBase(provider?.api_base, targetPluginId);

  if (installed && running) {
    return (
      <Console
        tab={tab}
        apiBase={apiBase}
        version={provider?.version || plugin?.manifest.version}
        scope={plugin?.network_config ?? NO_SCOPE}
        scopeError={rpkg.error}
        refreshScope={rpkg.refresh}
        onSelectTab={onSelectTab}
        onSelectClient={onSelectClient}
      />
    );
  }

  const capKind = proxyCap?.state === "disabled" ? reasonKind(proxyCap.reason) : null;
  const showCapBanner =
    useCapProxy &&
    proxyCap?.state === "disabled" &&
    !installed &&
    (capKind === "preparing" || capKind === "error" || capKind === "password" || capKind === "unknown");

  return (
    <ZtePage title={tr("代理与连接")}>
      <div className="px-console">
        {startNotice}
        {showCapBanner && proxyCap && <CapabilityNotice entry={proxyCap} onRetry={() => void refreshAll()} />}
        {!useCapProxy && rpkg.error && !rpkg.data ? (
          <Banner tone="bad">
            {tr("无法读取插件状态")}{" "}
            <button type="button" className="underline" onClick={() => void rpkg.refresh()}>
              {tr("重试")}
            </button>
          </Banner>
        ) : !useCapProxy && !rpkg.data ? (
          <p>{tr("正在读取插件状态…")}</p>
        ) : (
          <Panel>
            <div className="px-empty">
              <svg viewBox="0 0 96 64" width="96" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M15 32H36L60 12H80M36 32L60 52H80M36 32H80" />
                {[
                  [12, 32],
                  [36, 32],
                  [82, 12],
                  [82, 32],
                  [82, 52],
                ].map(([x, y]) => (
                  <circle key={x + "-" + y} cx={x} cy={y} r="6" fill="var(--u5-surface)" />
                ))}
              </svg>
              <h2>
                {installed
                  ? provider?.process === "starting"
                    ? tr("代理正在启动")
                    : tr("代理已停止")
                  : tr("启用代理")}
              </h2>
              <p>
                {installed
                  ? provider?.error ||
                    (provider?.process === "starting"
                      ? tr("代理组件正在启动，请稍候刷新查看状态。")
                      : tr("代理组件当前未运行，可以在这里直接启动，或前往插件管理查看详情。"))
                  : proxyCap?.message ||
                    tr("需要先安装代理插件（KNet Proxy，GPL-3.0）。安装后可让接管名单里的设备按规则分流，选择出口节点，查看实时连接和流量去向。")}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {installed && provider?.process !== "starting" && (
                  <button
                    type="button"
                    disabled={!!startBusy}
                    className="u5-btn u5-btn-primary"
                    onClick={() =>
                      void runStart(
                        "start",
                        async () => {
                          try {
                            await zte(
                              `rpkg/${encodeURIComponent(targetPluginId)}/start`,
                              "POST",
                              undefined,
                              AbortSignal.timeout(50_000),
                            );
                          } finally {
                            await refreshAll();
                          }
                        },
                        tr("代理已启动"),
                      )
                    }
                  >
                    {startBusy ? tr("启动中…") : tr("启动代理")}
                  </button>
                )}
                {!installed && (
                  <button type="button" className="u5-btn u5-btn-primary" onClick={() => setMarket(true)}>
                    {tr("打开插件市场")}
                  </button>
                )}
                <button
                  type="button"
                  className={`u5-btn ${installed && provider?.process === "starting" ? "u5-btn-primary" : "u5-btn-secondary"}`}
                  onClick={onOpenPlugins}
                >
                  {tr("去插件管理")}
                </button>
              </div>
            </div>
          </Panel>
        )}
      </div>
      {market && <PluginMarket close={() => setMarket(false)} refresh={async () => { await refreshAll(); }} />}
    </ZtePage>
  );
}

const MOBILE_TABS = [
  { id: "overview", label: tr("流向") },
  { id: "policy", label: tr("策略与节点") },
  { id: "flows", label: tr("实时连接") },
] as const;
type TabId = (typeof MOBILE_TABS)[number]["id"];

function Console({
  tab,
  apiBase,
  version,
  scope,
  scopeError,
  refreshScope,
  onSelectTab,
  onSelectClient,
}: {
  tab: string;
  apiBase: string;
  version?: string;
  scope: NetworkScope;
  scopeError: string;
  refreshScope: () => Promise<void>;
  onSelectTab: (tab: string) => void;
  onSelectClient: (id: string) => void;
}) {
  const compact = useCompactLayout();
  // Older plugins ignore the view parameter and return the same fields plus extras.
  const status = useRouterData(() => zte<Status>(apiBase + "status?view=console"), 15000);
  const metrics = useRouterData(() => zte<Metrics>(apiBase + "metrics?details=1"), 3000);
  const refreshStatus = status.refresh,
    refreshMetrics = metrics.refresh;
  const refresh = useCallback(
    () => Promise.all([refreshStatus(), refreshMetrics(), refreshScope()]),
    [refreshStatus, refreshMetrics, refreshScope],
  );
  const current: TabId = tab === "policy" || tab === "flows" ? tab : "overview";

  let body;
  if (!status.data) {
    body = status.error ? (
      <div className="p-4 lg:p-6">
        <Banner tone="bad">
          {tr("插件暂时无响应")}{" "}
          <button type="button" className="underline" onClick={() => void status.refresh()}>
            {tr("重试")}
          </button>
        </Banner>
      </div>
    ) : (
      <div className="flex min-h-[40vh] items-center justify-center text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">
        {tr("读取代理配置中…")}
      </div>
    );
  } else {
    const props: ProxyTabProps = {
      status: status.data,
      metrics: metrics.data,
      statusError: status.error || scopeError,
      metricsError: metrics.error,
      scope,
      refresh,
      onSelectTab,
      onSelectClient,
    };
    body =
      current === "policy" ? (
        <ProxyPolicyTab {...props} />
      ) : current === "flows" ? (
        <ProxyFlowsTab {...props} />
      ) : (
        <ProxyOverviewTab {...props} version={version} compact={compact} />
      );
  }

  return (
    <div className="px-shell flex min-h-0 min-w-0 flex-1 flex-col">
      {compact && (
        <div className="flex flex-col gap-3.5 px-4 pt-3">
          <MobileGlassHeader title={tr("代理与连接")} />
          <OutlineSeg<TabId>
            ariaLabel={tr("代理页面切换")}
            value={current}
            onChange={onSelectTab}
            options={MOBILE_TABS}
          />
        </div>
      )}
      {body}
    </div>
  );
}
