import { PluginConfig, PluginLogs } from "./PluginActions";
import { PluginMarketTab } from "./PluginMarketTab";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tr } from "../../i18n/index.ts";
import {
  IconExternalLink as ExternalLink, IconPlay as Play, IconRefresh as RotateCw, IconSearch as Search, IconSquare as Square,
} from "../../components/v5/KubaiIcons";
import { CapsuleSeg, CenteredModal, ConfirmDialog, MobileGlassHeader, ModalHeader, OutlineSeg } from "../../components/v5/ConsolePrimitives";
import { Button } from "../../components/ui/Primitives";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { errText, fmtBytesShort, zte } from "../../engine/zteApi.ts";
import {
  activeProxyProvider,
  capOf,
  isBuiltinSupported,
  refreshCapabilities,
  useCapabilities,
} from "../../engine/capabilities";
import { readConsoleUiMeta } from "../../engine/consoleUi";
import { CapabilityNotice } from "../../components/CapabilityNotice";
import { isKnownProxyPluginId, PROXY_PLUGIN_ID } from "../proxy/api";
import { Banner, useAction, useRouterData } from "../zte/ui";
import type { V5Module } from "../../components/v5/ConsoleShell";
import { BuiltinDetail, BuiltinSection, flip } from "./builtin/Builtin";
import { isBuiltinId } from "./builtin/meta";
import { builtinRows, PLUGIN_STATE, pluginSince, type BuiltinRow, type PluginAction, type PluginBrief } from "./builtin/rows";
import { useBuiltins } from "./builtin/useBuiltins";
import { BUILTIN_HIDDEN_ID, RUNTIME_BOX_ID, filterInstalledPlugins, isProxyPluginItem } from "./pluginFilter";
import { PluginLogo } from "./PluginIcon";
import { PACKAGE_ACCEPT } from "./packageName";
import {
  checkPluginUpdates,
  formatVersion,
  humanizeUpdateError,
  inspectUploadedPackage,
  installRpkgFile,
  isPreSnapshotFailed,
  removeRpkg,
  rollbackRpkg,
  sanitizeBaseText,
  updatePluginFromMarket,
  type RpkgInspectReport,
} from "../settings/update/api";
import { PluginPackagePreviewModal } from "../settings/update/UpdateDialogs";

type Plugin = PluginBrief;
type Action = PluginAction;
type Filter = "all" | "running" | "stopped";

const FALLBACK_BOX_DEPENDENTS = new Set(["ddns", "home-dns", "net-capture"]);
const nameOf = (p: Plugin) =>
  p.id === RUNTIME_BOX_ID
    ? tr("公共组件")
    : isKnownProxyPluginId(p.id) && (!p.manifest.name || /^(zteclash|knet-proxy)$/i.test(p.manifest.name))
      ? "KNet Proxy"
      : p.manifest.name || p.id;
/** Why the panel offers no start or stop; empty when it does. */
const fixedReason = (p: Plugin) =>
  p.id === BUILTIN_HIDDEN_ID
    ? tr("已内置到面板，在“网络终端”里设置")
    : p.manifest.kind === "runtime"
      ? tr("其他插件使用的运行组件，不单独启动")
      : p.manifest.kind === "page"
        ? tr("只提供页面，不需要启动")
        : "";
/** Page plugins and shared runtimes never run on their own, so they are neither running nor stopped. */
const startable = (p: Plugin) => p.manifest.kind !== "page" && p.manifest.kind !== "runtime";
const stateText = (p: Plugin) =>
  p.id === BUILTIN_HIDDEN_ID
    ? tr("已内置")
    : p.manifest.kind === "runtime"
      ? tr("组件")
      : p.manifest.kind === "page"
        ? tr("页面")
        : PLUGIN_STATE[p.state]
          ? tr(PLUGIN_STATE[p.state])
          : p.state;
const stateTone = (p: Plugin) =>
  p.running || p.id === BUILTIN_HIDDEN_ID
    ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]"
    : p.state === "failed" || p.state === "backoff"
      ? "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]"
      : "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]";
const uiOf = (p: Plugin) => (p.id === BUILTIN_HIDDEN_ID || !p.running ? "" : p.web_ui_path || p.direct_ui_url || "");
const hasPluginUpdate = (p: Plugin) =>
  Boolean(p.market_repo) && (p.update_status === "available" || p.update_status === "manual");

export function PluginsView({
  tab = "main",
  onSelectTab,
  builtin,
  onSelectBuiltin,
  onSelectModule,
}: {
  tab?: string;
  onSelectTab?: (tab: string) => void;
  /** The built-in feature whose details are open, from the address (?builtin=). */
  builtin?: string;
  onSelectBuiltin?: (id: string | null) => void;
  onSelectModule?: (mod: V5Module) => void;
} = {}) {
  const compact = useCompactLayout();
  const caps = useCapabilities();
  const pluginsCap = capOf(caps, "plugins");
  const usbAvailable = capOf(caps, "usb_storage")?.state === "available";
  const activeProxyId = activeProxyProvider(caps)?.id || PROXY_PLUGIN_ID;
  const { data, error, refresh } = useRouterData(
    () => zte<{ items: Plugin[] | null; available: boolean; reason?: string }>("rpkg"),
    15_000,
  );
  const { busy, run, notice } = useAction();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [armed, setArmed] = useState("");
  const [pageError, setPageError] = useState("");
  const [checkingUpdates, setCheckingUpdates] = useState(false);

  // Generic local plugin upload state (server-side verified inspection -> preview -> confirm -> install)
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [inspectingUpload, setInspectingUpload] = useState(false);
  const [installingUpload, setInstallingUpload] = useState(false);
  const [pendingUpload, setPendingUpload] = useState<{
    file: File;
    kind: "proxy_plugin" | "plugin";
    storage: "internal" | "usb";
    currentVersion?: string;
    report: RpkgInspectReport;
  } | null>(null);
  const [preSnapRetry, setPreSnapRetry] = useState<{
    message: string;
    retry: () => Promise<void>;
    busy: boolean;
  } | null>(null);

  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(""), 5000);
    return () => window.clearTimeout(t);
  }, [armed]);

  const activeConsoleIds = useMemo(() => {
    const ids = new Set<string>();
    const meta = readConsoleUiMeta();
    if (meta?.id) ids.add(meta.id);
    return ids;
  }, []);

  const all = useMemo(() => data?.items ?? [], [data]);
  // Semantically filter out system console UI packages, built-in dualwan-ipv6, and shared runtime.
  // Keep real proxy plugin (ZTEClash) AND ordinary third-party `page` plugins visible.
  const plugins = useMemo(() => filterInstalledPlugins(all, activeConsoleIds), [all, activeConsoleIds]);

  const box = useMemo(() => all.find((p) => p.id === RUNTIME_BOX_ID), [all]);
  const boxDependents = useMemo(() => {
    const fromManifest = plugins.filter((p) => p.manifest.requires_pkg?.id === RUNTIME_BOX_ID);
    if (fromManifest.length > 0) return fromManifest;
    if (all.some((p) => p.manifest.requires_pkg)) return [];
    if (box?.depended_by?.length) return plugins.filter((p) => box.depended_by!.includes(p.id));
    return plugins.filter((p) => FALLBACK_BOX_DEPENDENTS.has(p.id));
  }, [all, plugins, box]);

  const boxIssue = useMemo(() => {
    if (!data?.available || boxDependents.length === 0) return null;
    const depNames = boxDependents.map(nameOf).join(tr("、"));
    if (!box) {
      return {
        tone: "bad" as const,
        text: tr("缺少公共组件，可能影响 {0}。", depNames),
      };
    }
    const runtime = box.manifest.kind === "runtime";
    const badState = runtime
      ? box.state !== "stopped" && box.state !== "running"
      : !box.running || box.state === "failed" || box.state === "backoff";
    const unhealthy = box.health_state === "unhealthy";
    const crashed = (box.crash_count ?? 0) > 0;
    const hasError = Boolean(box.last_error);
    if (!badState && !unhealthy && !crashed && !hasError) return null;
    const reason =
      box.last_error || (unhealthy ? tr("健康检查异常") : PLUGIN_STATE[box.state] ? tr(PLUGIN_STATE[box.state]) : box.state);
    return {
      tone: (box.state === "failed" || box.state === "backoff" || hasError || unhealthy ? "bad" : "warn") as "bad" | "warn",
      text: tr("公共组件状态异常：{0}，可能影响 {1}。", reason, depNames),
    };
  }, [data?.available, box, boxDependents]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return plugins.filter(
      (p) =>
        (filter === "all" || (startable(p) && p.running === (filter === "running"))) &&
        (!q || `${p.id} ${nameOf(p)} ${p.manifest.description ?? ""}`.toLowerCase().includes(q)),
    );
  }, [plugins, query, filter]);

  const builtins = useBuiltins();
  const bAct = useAction();
  const [localBuiltin, setLocalBuiltin] = useState<string | null>(null);
  const openId = onSelectBuiltin ? builtin ?? null : localBuiltin;
  const selectBuiltin = useCallback(
    (id: string | null) => (onSelectBuiltin ? onSelectBuiltin(id) : setLocalBuiltin(id)),
    [onSelectBuiltin],
  );
  const rows = builtinRows(builtins).filter((r) => isBuiltinSupported(caps, r.id));
  const q = query.trim().toLowerCase();
  const shownBuiltin = rows.filter(
    (r) =>
      (filter === "all" || r.running === (filter === "running")) &&
      (!q || `${r.id} ${r.name} ${r.desc} ${r.words}`.toLowerCase().includes(q)),
  );
  const activeBuiltin = isBuiltinId(openId) ? rows.find((r) => r.id === openId) : undefined;
  const toggleBuiltin = (r: BuiltinRow, next: boolean) =>
    void bAct.run(
      `toggle:${r.id}`,
      () => flip(builtins, r, next),
      next ? tr("{0} 已开启", r.name) : tr("{0} 已关闭", r.name),
    );
  const closeBuiltin = () => {
    if (document.querySelectorAll("[role=dialog]").length > 1) return;
    selectBuiltin(null);
  };

  const active = all.find((p) => p.id === selected);
  const memory = plugins.some((p) => p.running && p.rss_bytes == null)
    ? undefined
    : plugins.reduce((n, p) => n + (p.rss_bytes ?? 0), 0);
  const hasMarketPlugins = plugins.some((p) => Boolean(p.market_repo));

  const act = (p: Plugin, action: Action) => {
    const key = `${p.id}:${action}`;
    if (action !== "start" && armed !== key) {
      setArmed(key);
      return;
    }
    setArmed("");
    const done = {
      start: tr("已启动"),
      stop: tr("已停止，重启路由器后也不会自动启动"),
      restart: tr("已重启"),
    }[action];
    void run(
      key,
      async () => {
        try {
          await zte(`rpkg/${encodeURIComponent(p.id)}/${action}`, "POST", undefined, AbortSignal.timeout(50_000));
        } finally {
          await Promise.all([refresh(), refreshCapabilities()]);
        }
      },
      `${nameOf(p)} ${done}`,
    );
  };

  const handleCheckPluginUpdates = async () => {
    if (checkingUpdates || busy) return;
    setPageError("");
    setCheckingUpdates(true);
    try {
      await checkPluginUpdates();
      await Promise.all([refresh(), refreshCapabilities()]);
    } catch (err) {
      setPageError(sanitizeBaseText(errText(err)));
    } finally {
      setCheckingUpdates(false);
    }
  };

  /** Server-side magic-byte + metadata inspection for local plugin packages (rejects base & console UI packages). */
  const handleSelectPluginPackage = async (file: File | undefined, storageOverride?: "internal" | "usb") => {
    if (!file) return;
    setPageError("");
    setInspectingUpload(true);
    try {
      const res = await inspectUploadedPackage(file, "plugin", storageOverride);
      if ((res.kind !== "plugin" && res.kind !== "proxy_plugin") || !res.rpkg_report) {
        setPageError(tr("这是系统基座或界面安装包，请前往「设置 → 关于」的系统更新区安装。"));
        return;
      }
      const existing = all.find((x) => x.id === res.rpkg_report!.manifest.id);
      const effectiveStorage: "internal" | "usb" =
        storageOverride ?? (existing?.storage_location === "usb" ? "usb" : "internal");
      setPendingUpload({
        file,
        kind: res.kind,
        storage: effectiveStorage,
        currentVersion: existing?.manifest.version || res.current_version,
        report: res.rpkg_report,
      });
    } catch (err) {
      setPageError(humanizeUpdateError(err));
    } finally {
      setInspectingUpload(false);
    }
  };

  const installPendingPlugin = async (
    entry: { file: File; kind: "proxy_plugin" | "plugin"; storage: "internal" | "usb"; currentVersion?: string; report: RpkgInspectReport },
    skipSnapshot = false,
  ) => {
    setInstallingUpload(true);
    setPageError("");
    try {
      const installed = await installRpkgFile(
        entry.file,
        entry.storage === "usb" ? "usb" : undefined,
        skipSnapshot,
      );
      setPendingUpload(null);
      await Promise.all([refresh(), refreshCapabilities()]);
      const label = installed.manifest?.name || entry.report.manifest.name || entry.report.manifest.id;
      const ver = formatVersion(installed.manifest?.version || entry.report.manifest.version);
      void run(
        "plugin-upload-done",
        async () => {},
        entry.currentVersion ? tr("{0} 已更新至 {1}", label, ver) : tr("{0} 已安装（{1}）", label, ver),
      );
    } catch (err) {
      if (!skipSnapshot && isPreSnapshotFailed(err)) {
        setPendingUpload(null);
        setPreSnapRetry({
          message: sanitizeBaseText(errText(err)),
          busy: false,
          retry: () => installPendingPlugin(entry, true),
        });
        return;
      }
      setPageError(humanizeUpdateError(err));
    } finally {
      setInstallingUpload(false);
    }
  };

  const filters = [
    { id: "all" as Filter, label: tr("全部") },
    { id: "running" as Filter, label: tr("运行中") },
    { id: "stopped" as Filter, label: tr("未运行") },
  ];
  const iconBtn =
    "inline-flex h-7 min-w-7 items-center justify-center whitespace-nowrap rounded-[var(--u5-r-xs)] px-1.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)] hover:bg-[var(--u5-hover)] disabled:opacity-35";

  const mobileTabNav = compact && onSelectTab ? (
    <OutlineSeg
      ariaLabel={tr("插件视图")}
      value={tab === "market" ? "market" : "main"}
      onChange={onSelectTab}
      options={[
        { id: "main", label: tr("插件管理") },
        { id: "market", label: tr("插件市场") },
      ]}
    />
  ) : null;

  if (tab === "market") {
    return (
      <PluginMarketTab
        installed={all}
        compact={compact}
        mobileNav={mobileTabNav}
        onInstalled={async () => {
          await Promise.all([refresh(), refreshCapabilities()]);
        }}
        onOpenLocalUpload={() => {
          onSelectTab?.("main");
          window.setTimeout(() => uploadInputRef.current?.click(), 80);
        }}
      />
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-3.5 px-4 py-3 lg:gap-6 lg:px-8 lg:py-6">
      <input
        ref={uploadInputRef}
        type="file"
        className="hidden"
        accept={PACKAGE_ACCEPT + ",.xz"}
        data-plugin-upload="local"
        aria-label={tr("选择插件安装包")}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          void handleSelectPluginPackage(f);
        }}
      />

      <MobileGlassHeader title={tr("插件管理")} />
      {mobileTabNav}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="u5-mono flex w-full flex-wrap items-center gap-3 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] sm:w-auto sm:gap-4">
          {!compact && <span className="u5-sec-title">{tr("插件管理")}</span>}
          {data?.available && (
            <>
              <span className="whitespace-nowrap font-medium text-[var(--u5-ok)]">
                {tr("{0}/{1} 运行中", plugins.filter((p) => startable(p) && p.running).length, plugins.filter(startable).length)}
              </span>
              <span className="whitespace-nowrap">{tr("内存 {0}", fmtBytesShort(memory))}</span>
              {compact && (
                <div className="ml-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={inspectingUpload || installingUpload}
                    className="u5-btn u5-btn-secondary"
                    onClick={() => uploadInputRef.current?.click()}
                  >
                    {inspectingUpload ? tr("校验中…") : tr("选择安装包")}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          {compact ? (
            <OutlineSeg ariaLabel={tr("插件状态筛选")} value={filter} onChange={setFilter} options={filters} />
          ) : (
            <CapsuleSeg ariaLabel={tr("插件状态筛选")} value={filter} onChange={setFilter} options={filters} />
          )}
          <div className={`u5-search w-full sm:w-[220px] ${compact ? "u5-search-raised" : ""}`}>
            <Search size={compact ? 15 : 13.5} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr("搜索功能或插件")}
              aria-label={tr("搜索功能或插件")}
            />
          </div>
          {!compact && data?.available && (
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={inspectingUpload || installingUpload}
                className="u5-btn u5-btn-secondary shrink-0"
                onClick={() => uploadInputRef.current?.click()}
              >
                {inspectingUpload ? tr("校验中…") : tr("选择安装包")}
              </button>
            </div>
          )}
        </div>
      </div>

      <CapabilityNotice entry={pluginsCap} onRetry={() => void Promise.all([refresh(), refreshCapabilities()])} />
      {pageError && <Banner tone="bad">{pageError}</Banner>}
      {error && (
        <Banner tone={data ? "warn" : "bad"}>
          {data ? tr("刷新失败，显示的是上次读到的状态：") : tr("读取插件失败：")}
          {error}
        </Banner>
      )}
      {data && !data.available && (
        <Banner tone="warn">{tr("插件服务不可用：{0}", data.reason || tr("原因未知"))}</Banner>
      )}
      {!active && notice}
      {!activeBuiltin && bAct.notice}

      <div className="flex items-baseline gap-2.5">
        <h2 className="u5-sec-title">{tr("内置扩展")}</h2>
        <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("随系统自带的常用小工具与外部集成")}</span>
      </div>
      <BuiltinSection
        rows={shownBuiltin}
        compact={compact}
        busy={bAct.busy}
        onOpen={(r) => selectBuiltin(r.id)}
        onToggle={toggleBuiltin}
        empty={tr("没有符合条件的内置功能")}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h2 className="u5-sec-title">{tr("已安装插件")}</h2>
          {data?.available && (
            <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{plugins.length}</span>
          )}
        </div>
        {data?.available && hasMarketPlugins && (
          <button
            type="button"
            disabled={checkingUpdates || Boolean(busy)}
            className="u5-btn u5-btn-secondary"
            onClick={() => void handleCheckPluginUpdates()}
          >
            {checkingUpdates ? tr("检查中…") : tr("检查插件更新")}
          </button>
        )}
      </div>

      {boxIssue && (
        <Banner tone={boxIssue.tone}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{boxIssue.text}</span>
            <button
              type="button"
              className="u5-btn u5-btn-secondary shrink-0"
              onClick={() => (box ? setSelected(box.id) : onSelectTab?.("market"))}
            >
              {box ? tr("查看") : tr("插件市场")}
            </button>
          </div>
        </Banner>
      )}

      {!data ? (
        !error && <p className="py-16 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在读取插件…")}</p>
      ) : compact ? (
        <section className="u5-m-card divide-y divide-[var(--u5-border)]">
          {shown.map((p) => {
            const isProxy = isProxyPluginItem(p, activeProxyId);
            const hasUpd = hasPluginUpdate(p);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelected(p.id)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-[var(--u5-hover)]"
              >
                <PluginLogo plugin={p} isProxy={isProxy} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">
                      {nameOf(p)}
                    </span>
                    {isProxy && (
                      <span className="u5-badge shrink-0 bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">
                        {tr("代理")}
                      </span>
                    )}
                    {hasUpd && (
                      <span className="u5-badge shrink-0 bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]">
                        {tr("可更新")}
                      </span>
                    )}
                  </span>
                  <span className="block truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {fixedReason(p) || p.manifest.description || p.id}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className={`u5-badge ${stateTone(p)}`}>{stateText(p)}</span>
                  <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {p.running ? fmtBytesShort(p.rss_bytes) : formatVersion(p.manifest.version)}
                  </span>
                </span>
              </button>
            );
          })}
          {!shown.length && (
            <p className="py-10 text-center text-[var(--u5-ink-3)]">
              {plugins.length ? tr("没有符合条件的插件") : tr("暂无已安装插件")}
            </p>
          )}
        </section>
      ) : (
        <div className="overflow-x-auto">
          <table className="u5-table w-full table-fixed">
            <colgroup>
              {[36, 11, 13, 10, 14, 16].map((w, i) => (
                <col key={i} style={{ width: `${w}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th>{tr("名称")}</th>
                <th>{tr("状态")}</th>
                <th>{tr("版本")}</th>
                <th className="text-right">{tr("内存")}</th>
                <th className="!pl-8">{tr("运行时间")}</th>
                <th className="text-right">{tr("操作")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => {
                const fixed = fixedReason(p);
                const ui = uiOf(p);
                const isProxy = isProxyPluginItem(p, activeProxyId);
                const hasUpd = hasPluginUpdate(p);
                return (
                  <tr key={p.id} onClick={() => setSelected(p.id)} className="cursor-pointer">
                    <td>
                      <div className="flex min-w-0 items-center gap-3">
                        <PluginLogo plugin={p} isProxy={isProxy} size={30} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              className="block max-w-full truncate rounded-sm text-left font-medium text-[var(--u5-ink)] hover:text-[var(--u5-blue)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--u5-blue)]"
                              onClick={(event) => {
                                event.stopPropagation();
                                setSelected(p.id);
                              }}
                            >
                              {nameOf(p)}
                            </button>
                            {isProxy && (
                              <span className="u5-badge shrink-0 bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">
                                {tr("代理")}
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]" title={p.manifest.description}>
                            {fixed || p.manifest.description || p.id}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`u5-badge ${stateTone(p)}`}>{stateText(p)}</span>
                    </td>
                    <td className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate">{p.manifest.version || "—"}</span>
                        {hasUpd && (
                          <span className="u5-badge bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]">
                            {p.latest_version ? tr("新版 {0}", formatVersion(p.latest_version)) : tr("可更新")}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="u5-mono whitespace-nowrap text-right">{p.running ? fmtBytesShort(p.rss_bytes) : "—"}</td>
                    <td className="u5-mono whitespace-nowrap !pl-8 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                      {p.running ? pluginSince(p.started_at) : "—"}
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                        {!fixed && p.running && (
                          <button
                            type="button"
                            disabled={!!busy}
                            className={iconBtn}
                            title={tr("重启")}
                            aria-label={tr("重启 {0}", nameOf(p))}
                            onClick={() => act(p, "restart")}
                          >
                            {armed === `${p.id}:restart` ? (
                              tr("确认重启")
                            ) : (
                              <RotateCw size={13} className={busy === `${p.id}:restart` ? "animate-spin" : ""} />
                            )}
                          </button>
                        )}
                        {!fixed && (
                          <button
                            type="button"
                            disabled={!!busy}
                            className={`${iconBtn} ${armed === `${p.id}:stop` ? "!bg-[var(--u5-bad-soft)] !text-[var(--u5-bad)]" : ""}`}
                            title={p.running ? tr("停止") : tr("启动")}
                            aria-label={`${p.running ? tr("停止") : tr("启动")} ${nameOf(p)}`}
                            onClick={() => act(p, p.running ? "stop" : "start")}
                          >
                            {p.running ? (
                              armed === `${p.id}:stop` ? (
                                tr("确认停止")
                              ) : (
                                <Square size={12} variant="fill" />
                              )
                            ) : (
                              <Play size={12} variant="fill" />
                            )}
                          </button>
                        )}
                        {ui ? (
                          <a
                            href={ui}
                            target="_blank"
                            rel="noreferrer"
                            title={tr("打开插件页面")}
                            className={`${iconBtn} !text-[var(--u5-blue)]`}
                          >
                            <ExternalLink size={13} />
                          </a>
                        ) : (
                          !fixed && <span aria-hidden="true" className="inline-block h-7 w-7 shrink-0" />
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!shown.length && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[var(--u5-ink-3)]">
                    {plugins.length ? tr("没有符合条件的插件") : tr("暂无已安装插件")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <PluginPackagePreviewModal
        open={Boolean(pendingUpload)}
        report={pendingUpload?.report ?? null}
        kind={pendingUpload?.kind ?? "plugin"}
        currentVersion={pendingUpload?.currentVersion}
        storage={pendingUpload?.storage ?? "internal"}
        usbAvailable={usbAvailable}
        onChangeStorage={(next) => {
          if (pendingUpload) void handleSelectPluginPackage(pendingUpload.file, next);
        }}
        busy={installingUpload}
        rechecking={inspectingUpload}
        onConfirm={() => {
          if (pendingUpload) void installPendingPlugin(pendingUpload, false);
        }}
        onCancel={() => setPendingUpload(null)}
      />

      <ConfirmDialog
        open={Boolean(preSnapRetry)}
        danger
        maxWidth={460}
        title={tr("设置备份失败，还没有做任何改动")}
        description={
          preSnapRetry?.message ||
          tr("安装或更新前的自动设置备份未能完成，路由器还没有做任何改动。您可以取消后重试，或选择不备份直接继续。")
        }
        confirmLabel={preSnapRetry?.busy ? tr("继续中…") : tr("不备份，继续安装")}
        busy={Boolean(preSnapRetry?.busy)}
        onConfirm={() => {
          if (!preSnapRetry) return;
          const job = preSnapRetry.retry;
          setPreSnapRetry((prev) => (prev ? { ...prev, busy: true } : null));
          void job().finally(() => setPreSnapRetry(null));
        }}
        onCancel={() => setPreSnapRetry(null)}
      />

      <CenteredModal open={Boolean(activeBuiltin)} onClose={closeBuiltin} maxWidth={720}>
        {activeBuiltin && (
          <BuiltinDetail
            key={activeBuiltin.id}
            row={activeBuiltin}
            b={builtins}
            busy={bAct.busy}
            notice={bAct.notice}
            onToggle={toggleBuiltin}
            onClose={() => selectBuiltin(null)}
          />
        )}
      </CenteredModal>

      <CenteredModal
        open={Boolean(active)}
        onClose={() => setSelected(null)}
        maxWidth={720}
        ariaLabel={active ? nameOf(active) : undefined}
      >
        {active && (
          <PluginDetail
            key={active.id}
            plugin={active}
            isProxy={isProxyPluginItem(active, activeProxyId)}
            refresh={async () => {
              await Promise.all([refresh(), refreshCapabilities()]);
            }}
            busy={!!busy}
            armed={armed}
            notice={notice}
            onAction={act}
            onOpenProxyPage={onSelectModule ? () => {
              setSelected(null);
              onSelectModule("proxy");
            } : undefined}
            onRemoved={(label) => {
              setSelected(null);
              void run("plugin-removed", async () => {}, tr("{0} 已卸载", label));
            }}
            onClose={() => setSelected(null)}
          />
        )}
      </CenteredModal>
    </div>
  );
}

function PluginDetail({
  plugin: p,
  isProxy,
  refresh,
  busy,
  armed,
  notice,
  onAction,
  onOpenProxyPage,
  onRemoved,
  onClose,
}: {
  plugin: Plugin;
  isProxy: boolean;
  refresh: () => Promise<void>;
  busy: boolean;
  armed: string;
  notice: React.ReactNode;
  onAction: (p: Plugin, a: Action) => void;
  onOpenProxyPage?: () => void;
  onRemoved?: (label: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"info" | "logs" | "config">("info");
  const [opBusy, setOpBusy] = useState<"" | "check" | "update" | "rollback" | "remove">("");
  const [opError, setOpError] = useState("");
  const [opNotice, setOpNotice] = useState("");
  const [rollbackConfirm, setRollbackConfirm] = useState(false);
  const [removeConfirm, setRemoveConfirm] = useState(false);
  const [preSnapRetry, setPreSnapRetry] = useState<{
    message: string;
    retry: () => Promise<void>;
  } | null>(null);

  const fixed = fixedReason(p);
  const ui = uiOf(p);
  const canUpdate = hasPluginUpdate(p);
  const canCheck = Boolean(p.market_repo);
  const canRollback = Boolean(p.rollback_available);
  const canUninstall = p.id !== BUILTIN_HIDDEN_ID && p.id !== RUNTIME_BOX_ID;

  const runOnlineUpdate = async (skipSnapshot = false) => {
    if (!p.market_repo) return;
    setOpError("");
    setOpNotice("");
    setOpBusy("update");
    try {
      // Proxy and other plugins default to stable channel and never auto-upgrade on system channel switch.
      await updatePluginFromMarket(p.market_repo, skipSnapshot, undefined, "stable");
      await refresh();
      setOpNotice(tr("{0} 已更新完成", nameOf(p)));
    } catch (err) {
      if (!skipSnapshot && isPreSnapshotFailed(err)) {
        setPreSnapRetry({
          message: sanitizeBaseText(errText(err)),
          retry: () => runOnlineUpdate(true),
        });
        return;
      }
      setOpError(humanizeUpdateError(err));
    } finally {
      setOpBusy("");
    }
  };

  const handleCheckOne = async () => {
    setOpError("");
    setOpNotice("");
    setOpBusy("check");
    try {
      await checkPluginUpdates();
      await refresh();
      setOpNotice(tr("已刷新版本状态"));
    } catch (err) {
      setOpError(sanitizeBaseText(errText(err)));
    } finally {
      setOpBusy("");
    }
  };

  const handleRollback = async () => {
    setRollbackConfirm(false);
    setOpError("");
    setOpNotice("");
    setOpBusy("rollback");
    try {
      await rollbackRpkg(p.id);
      await refresh();
      setOpNotice(tr("{0} 已退回上一版", nameOf(p)));
    } catch (err) {
      setOpError(sanitizeBaseText(errText(err)));
    } finally {
      setOpBusy("");
    }
  };

  const handleRemove = async () => {
    setRemoveConfirm(false);
    setOpError("");
    setOpNotice("");
    setOpBusy("remove");
    const label = nameOf(p);
    try {
      await removeRpkg(p.id);
      await refresh();
      onRemoved?.(label);
    } catch (err) {
      setOpError(sanitizeBaseText(errText(err)));
    } finally {
      setOpBusy("");
    }
  };

  const tiles = [
    [tr("内存"), p.running ? fmtBytesShort(p.rss_bytes) : "—"],
    [tr("磁盘占用"), fmtBytesShort(p.disk_bytes)],
    [tr("运行时间"), p.running ? pluginSince(p.started_at) : "—"],
    [tr("异常退出"), tr("{0} 次", p.crash_count ?? 0)],
  ];
  const facts = [
    [tr("插件 ID"), p.id],
    [
      tr("版本"),
      [
        formatVersion(p.manifest.version),
        canUpdate && p.latest_version ? tr("可更新到 {0}", formatVersion(p.latest_version)) : "",
      ]
        .filter(Boolean)
        .join(tr("，")),
    ],
    [tr("架构"), p.manifest.arch || "any"],
    [tr("开机启动"), p.id === BUILTIN_HIDDEN_ID ? tr("由面板接管") : p.autostart ? tr("是") : tr("否")],
    [tr("安装位置"), p.storage_location === "usb" ? tr("U 盘") : tr("路由器闪存")],
    [tr("管理端口"), p.active_admin_port ? String(p.active_admin_port) : "—"],
    [tr("当前状态"), p.runtime_summary?.text || p.health_state || stateText(p)],
    ...(p.last_error ? [[tr("最近错误"), p.last_error]] : []),
  ];

  const anyDetailBusy = busy || Boolean(opBusy);

  return (
    <>
      <ModalHeader
        icon={<PluginLogo plugin={p} isProxy={isProxy} size={34} />}
        title={nameOf(p)}
        subtitle={<span className="block whitespace-normal [overflow-wrap:anywhere]">{fixed || p.manifest.description}</span>}
        badge={<span className={`u5-badge ${stateTone(p)}`}>{stateText(p)}</span>}
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {isProxy && onOpenProxyPage && (
              <button type="button" className="u5-btn u5-btn-secondary" onClick={onOpenProxyPage}>
                {tr("代理配置页")}
              </button>
            )}
            {ui && (
              <a href={ui} target="_blank" rel="noreferrer" className="u5-btn u5-btn-secondary">
                <ExternalLink size={12} />
                {tr("打开")}
              </a>
            )}
            {!fixed && p.running && (
              <button
                type="button"
                disabled={anyDetailBusy}
                className="u5-btn u5-btn-secondary"
                onClick={() => onAction(p, "restart")}
              >
                {armed === `${p.id}:restart` ? tr("确认重启") : tr("重启")}
              </button>
            )}
            {!fixed && (
              <button
                type="button"
                disabled={anyDetailBusy}
                className={`u5-btn ${p.running ? "u5-btn-danger" : "u5-btn-primary"}`}
                onClick={() => onAction(p, p.running ? "stop" : "start")}
              >
                {p.running ? (armed === `${p.id}:stop` ? tr("确认停止") : tr("停止")) : tr("启动")}
              </button>
            )}
          </div>
        }
        onClose={onClose}
      />
      <div className="flex h-[min(540px,72vh)] flex-col gap-4 overflow-hidden px-5 pb-5">
        {notice}
        {opNotice && <Banner tone="ok">{opNotice}</Banner>}
        {opError && <Banner tone="bad">{opError}</Banner>}

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {tiles.map(([k, v]) => (
            <div key={k} className="u5-tile-soft p-3">
              <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{k}</div>
              <div className="u5-mono mt-1 truncate text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">
                {v}
              </div>
            </div>
          ))}
        </div>

        {(canCheck || canRollback || isProxy || canUninstall) && (
          <div className="flex flex-col gap-2 rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-subtle)]/55 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]">
                {canUpdate && p.latest_version
                  ? tr("发现可用新版本 {0}", formatVersion(p.latest_version))
                  : p.update_status === "current"
                    ? tr("当前已是稳定版最新（{0}）", formatVersion(p.manifest.version))
                    : p.update_status === "no_release"
                      ? tr("更新源暂未发布新版本")
                      : canCheck || canRollback
                        ? tr("支持独立检查更新与回退上一版")
                        : tr("插件生命周期与卸载管理")}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {canUpdate && (
                  <Button
                    variant="primary"
                    disabled={anyDetailBusy}
                    onClick={() => void runOnlineUpdate(false)}
                  >
                    {opBusy === "update" ? tr("更新中…") : tr("一键更新")}
                  </Button>
                )}
                {canCheck && (
                  <Button disabled={anyDetailBusy} onClick={() => void handleCheckOne()}>
                    {opBusy === "check" ? tr("检查中…") : tr("检查更新")}
                  </Button>
                )}
                {canRollback && (
                  <Button disabled={anyDetailBusy} onClick={() => setRollbackConfirm(true)}>
                    {opBusy === "rollback"
                      ? tr("退回中…")
                      : p.previous_version
                        ? tr("退回上一版（{0}）", formatVersion(p.previous_version))
                        : tr("退回上一版")}
                  </Button>
                )}
                {canUninstall && (
                  <Button
                    variant="danger"
                    disabled={anyDetailBusy}
                    onClick={() => setRemoveConfirm(true)}
                  >
                    {opBusy === "remove" ? tr("卸载中…") : tr("卸载")}
                  </Button>
                )}
              </div>
            </div>
            {isProxy && (
              <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                {tr("代理插件独立管理与更新，默认跟踪稳定版，不会因切换「系统更新」的版本渠道而自动升级。")}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--u5-hairline)] pb-2.5">
          <CapsuleSeg
            className="max-sm:w-full max-sm:[&>button]:flex-1"
            ariaLabel={tr("插件详情")}
            value={tab}
            onChange={setTab}
            options={[
              { id: "info", label: tr("信息") },
              { id: "logs", label: tr("日志") },
              ...(!fixed ? [{ id: "config" as const, label: tr("配置") }] : []),
            ]}
          />
          <span className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)] max-sm:hidden">
            ID {p.id}
          </span>
        </div>

        <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          {tab === "config" ? (
            <PluginConfig plugin={p} refresh={refresh} />
          ) : tab === "logs" ? (
            <PluginLogs id={p.id} />
          ) : (
            <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-y-2.5 text-[length:var(--u5-fs-base)]">
              {facts.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-[var(--u5-ink-3)]">{k}</dt>
                  <dd className="text-[var(--u5-ink)] [overflow-wrap:anywhere]">{v || "—"}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={removeConfirm}
        danger
        title={tr("卸载 {0}？", nameOf(p))}
        description={
          isProxy
            ? tr(
                "将先停止并卸载代理插件「{0}」（ID：{1}），路由器会自动恢复原厂直连。卸载会删除插件程序与数据；如需迁移订阅与规则，请先在代理页导出 YAML 备份。",
                nameOf(p),
                p.id,
              )
            : tr("将停止并卸载插件「{0}」（ID：{1}），并释放其占用的存储空间。", nameOf(p), p.id)
        }
        confirmLabel={tr("确认卸载")}
        busy={opBusy === "remove"}
        onConfirm={() => void handleRemove()}
        onCancel={() => setRemoveConfirm(false)}
      />

      <ConfirmDialog
        open={rollbackConfirm}
        danger
        title={tr("退回上一版 {0}？", nameOf(p))}
        description={
          isProxy
            ? tr(
                "将把代理插件退回至上一版本（{0}）。退回期间代理会短暂重启，普通上网不断，原有配置保留。",
                p.previous_version ? formatVersion(p.previous_version) : tr("上一版"),
              )
            : tr(
                "将把该插件退回至上一版本（{0}）。退回期间该插件会短暂重启。",
                p.previous_version ? formatVersion(p.previous_version) : tr("上一版"),
              )
        }
        confirmLabel={tr("确认退回")}
        busy={opBusy === "rollback"}
        onConfirm={() => void handleRollback()}
        onCancel={() => setRollbackConfirm(false)}
      />

      <ConfirmDialog
        open={Boolean(preSnapRetry)}
        danger
        maxWidth={460}
        title={tr("设置备份失败，还没有做任何改动")}
        description={
          preSnapRetry?.message ||
          tr("更新前的自动设置备份未能完成，路由器还没有做任何改动。您可以取消后重试，或选择不备份直接继续。")
        }
        confirmLabel={tr("不备份，继续更新")}
        onConfirm={() => {
          if (!preSnapRetry) return;
          const job = preSnapRetry.retry;
          setPreSnapRetry(null);
          void job();
        }}
        onCancel={() => setPreSnapRetry(null)}
      />
    </>
  );
}
