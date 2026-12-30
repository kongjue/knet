import { PluginConfig, PluginLogs, PluginMarket } from "./PluginActions";
import { useCallback, useEffect, useMemo, useState } from "react";
import { tr } from "../../i18n/index.ts";
import {
  IconActivity, IconCode, IconContainer, IconGitBranch, IconGlobe, IconHome, IconRefresh, IconLayers, IconRadar, IconRoute, IconExternalLink as ExternalLink, IconPlay as Play, IconRefresh as RotateCw, IconSearch as Search, IconSquare as Square,
} from "../../components/v5/KubaiIcons";
import { CapsuleSeg, CenteredModal, MobileGlassHeader, ModalHeader, OutlineSeg } from "../../components/v5/ConsolePrimitives";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { fmtBytesShort, zte } from "../../engine/zteApi.ts";
import {
  activeProxyProvider,
  capOf,
  isBuiltinSupported,
  refreshCapabilities,
  useCapabilities,
} from "../../engine/capabilities";
import { CapabilityNotice } from "../../components/CapabilityNotice";
import { PROXY_PLUGIN_ID } from "../proxy/api";
import { Banner, useAction, useRouterData } from "../zte/ui";
import type { V5Module } from "../../components/v5/ConsoleShell";
import { BuiltinDetail, BuiltinSection, flip } from "./builtin/Builtin";
import { isBuiltinId } from "./builtin/meta";
import { builtinRows, PLUGIN_STATE, pluginSince, type BuiltinRow, type PluginAction, type PluginBrief } from "./builtin/rows";
import { useBuiltins } from "./builtin/useBuiltins";

type Plugin = PluginBrief;
type Action = PluginAction;
type Filter = "all" | "running" | "stopped";

/** Packages managed as built-in features or hidden shared runtimes rather than standalone plugins. */
const BUILTIN = "dualwan-ipv6";
const RUNTIME_BOX = "zteplus-box";
const FALLBACK_BOX_DEPENDENTS = new Set(["ddns", "home-dns", "net-capture"]);
const HIDDEN_PLUGINS = new Set([BUILTIN, PROXY_PLUGIN_ID, RUNTIME_BOX]);
const nameOf = (p: Plugin) => (p.id === RUNTIME_BOX ? tr("公共组件") : p.manifest.name || p.id);
/** Why the panel offers no start or stop; empty when it does. */
const fixedReason = (p: Plugin) =>
  p.id === BUILTIN ? tr("已内置到面板，在“网络终端”里设置") : p.manifest.kind === "runtime" ? tr("其他插件使用的运行组件，不单独启动") : p.manifest.kind === "page" ? tr("只提供页面，不需要启动") : "";
/** Interface packages and shared runtimes never run on their own, so they are neither running nor stopped. */
const startable = (p: Plugin) => p.manifest.kind !== "page" && p.manifest.kind !== "runtime";
const stateText = (p: Plugin) => (p.id === BUILTIN ? tr("已内置") : p.manifest.kind === "runtime" ? tr("组件") : p.manifest.kind === "page" ? tr("界面") : PLUGIN_STATE[p.state] ? tr(PLUGIN_STATE[p.state]) : p.state);
const stateTone = (p: Plugin) =>
  p.running || p.id === BUILTIN ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]" : p.state === "failed" || p.state === "backoff" ? "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]" : "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]";
const uiOf = (p: Plugin) => (p.id === BUILTIN || !p.running ? "" : p.web_ui_path || p.direct_ui_url || "");

/** Marks for plugins that bring no picture of their own. */
const MARKS: Record<string, [typeof IconContainer, string]> = {
  ddns: [IconGlobe, "#0ea5e9"],
  "home-dns": [IconHome, "#22a45d"],
  "net-capture": [IconRadar, "#e2742f"],
  [RUNTIME_BOX]: [IconLayers, "#7c5cff"],
  [PROXY_PLUGIN_ID]: [IconRoute, "#d9467a"],
  "dualwan-ipv6": [IconGitBranch, "#2f7cf6"],
  "github-boost": [IconCode, "#5b6b84"],
  status: [IconActivity, "#14b8a6"],
  sync: [IconRefresh, "#8b5cf6"],
};

function PluginLogo({ plugin, size }: { plugin: Plugin; size: number }) {
  const [broken, setBroken] = useState(false);
  if (plugin.icon_url && !broken) {
    return <img src={plugin.icon_url} alt="" width={size} height={size} onError={() => setBroken(true)} className="shrink-0 rounded-[var(--u5-r-ctrl)] object-contain" style={{ width: size, height: size }} />;
  }
  const [Mark, color] = MARKS[plugin.id] ?? [IconContainer, "var(--u5-blue)"];
  return (
    <span className="flex shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)]" style={{ width: size, height: size, color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}>
      <Mark size={size * 0.56} variant="line-duo" />
    </span>
  );
}

export function PluginsView({ builtin, onSelectBuiltin, onSelectModule }: {
  /** The built-in feature whose details are open, from the address (?builtin=). */
  builtin?: string;
  onSelectBuiltin?: (id: string | null) => void;
  onSelectModule?: (mod: V5Module) => void;
} = {}) {
  const compact = useCompactLayout();
  const caps = useCapabilities();
  const pluginsCap = capOf(caps, "plugins");
  const activeProxyId = activeProxyProvider(caps)?.id || PROXY_PLUGIN_ID;
  const { data, error, refresh } = useRouterData(() => zte<{ items: Plugin[] | null; available: boolean; reason?: string }>("rpkg"), 15_000);
  const { busy, run, notice } = useAction();
  const [market, setMarket] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [armed, setArmed] = useState("");

  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(""), 5000);
    return () => window.clearTimeout(t);
  }, [armed]);

  const all = useMemo(() => data?.items ?? [], [data]);
  // Built-in engine/proxy packages and shared runtimes stay out of the installed plugins table.
  const plugins = useMemo(
    () => all.filter((p) => !HIDDEN_PLUGINS.has(p.id) && p.id !== activeProxyId),
    [all, activeProxyId],
  );
  const box = useMemo(() => all.find((p) => p.id === RUNTIME_BOX), [all]);
  const boxDependents = useMemo(() => {
    const fromManifest = plugins.filter((p) => p.manifest.requires_pkg?.id === RUNTIME_BOX);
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
    const reason = box.last_error || (unhealthy ? tr("健康检查异常") : PLUGIN_STATE[box.state] ? tr(PLUGIN_STATE[box.state]) : box.state);
    return {
      tone: (box.state === "failed" || box.state === "backoff" || hasError || unhealthy ? "bad" : "warn") as "bad" | "warn",
      text: tr("公共组件状态异常：{0}，可能影响 {1}。", reason, depNames),
    };
  }, [data?.available, box, boxDependents]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return plugins.filter((p) => (filter === "all" || (startable(p) && p.running === (filter === "running"))) && (!q || `${p.id} ${nameOf(p)} ${p.manifest.description ?? ""}`.toLowerCase().includes(q)));
  }, [plugins, query, filter]);

  const builtins = useBuiltins();
  const bAct = useAction();
  const [localBuiltin, setLocalBuiltin] = useState<string | null>(null);
  const openId = onSelectBuiltin ? builtin ?? null : localBuiltin;
  const selectBuiltin = useCallback((id: string | null) => (onSelectBuiltin ? onSelectBuiltin(id) : setLocalBuiltin(id)), [onSelectBuiltin]);
  const rows = builtinRows(builtins, data ? all : undefined, caps).filter((r) => isBuiltinSupported(caps, r.id));
  const q = query.trim().toLowerCase();
  const shownBuiltin = rows.filter((r) => (filter === "all" || r.running === (filter === "running")) && (!q || `${r.id} ${r.name} ${r.desc} ${r.words}`.toLowerCase().includes(q)));
  const activeBuiltin = isBuiltinId(openId) ? rows.find((r) => r.id === openId) : undefined;
  const toggleBuiltin = (r: BuiltinRow, next: boolean) =>
    void bAct.run(`toggle:${r.id}`, () => flip(builtins, r, next), next ? tr("{0} 已开启", r.name) : tr("{0} 已关闭", r.name));
  /** Escape closes only the topmost dialog. */
  const closeBuiltin = () => {
    if (document.querySelectorAll("[role=dialog]").length > 1) return;
    selectBuiltin(null);
  };
  const active = all.find((p) => p.id === selected);
  const memory = all.some((p) => p.running && p.rss_bytes == null) ? undefined : all.reduce((n, p) => n + (p.rss_bytes ?? 0), 0);

  const act = (p: Plugin, action: Action) => {
    const key = `${p.id}:${action}`;
    if (action !== "start" && armed !== key) {
      setArmed(key);
      return;
    }
    setArmed("");
    const done = { start: tr("已启动"), stop: tr("已停止，重启路由器后也不会自动启动"), restart: tr("已重启") }[action];
    void run(key, async () => {
      try {
        await zte(`rpkg/${encodeURIComponent(p.id)}/${action}`, "POST", undefined, AbortSignal.timeout(50_000));
      } finally {
        await Promise.all([refresh(), refreshCapabilities()]);
      }
    }, `${nameOf(p)} ${done}`);
  };

  const filters = [
    { id: "all" as Filter, label: tr("全部") },
    { id: "running" as Filter, label: tr("运行中") },
    { id: "stopped" as Filter, label: tr("未运行") },
  ];
  const iconBtn = "inline-flex h-7 min-w-7 items-center justify-center whitespace-nowrap rounded-[var(--u5-r-xs)] px-1.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)] hover:bg-[var(--u5-hover)] disabled:opacity-35";

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-3.5 px-4 py-3 lg:gap-6 lg:px-8 lg:py-6">
      <MobileGlassHeader title={tr("插件管理")} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="u5-mono flex w-full flex-wrap items-center gap-3 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] sm:w-auto sm:gap-4">
          {!compact && <span className="u5-sec-title">{tr("插件管理")}</span>}
          {data?.available && (
            <>
              <span className="whitespace-nowrap font-medium text-[var(--u5-ok)]">{tr("{0}/{1} 运行中", plugins.filter((p) => startable(p) && p.running).length, plugins.filter(startable).length)}</span>
              <span className="whitespace-nowrap">{tr("内存 {0}", fmtBytesShort(memory))}</span>
              {compact && (
                <button type="button" className="u5-btn u5-btn-secondary ml-auto" onClick={() => setMarket(true)}>{tr("插件市场")}</button>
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
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索功能或插件")} aria-label={tr("搜索功能或插件")} />
          </div>
          {!compact && data?.available && (
            <button type="button" className="u5-btn u5-btn-secondary shrink-0" onClick={() => setMarket(true)}>{tr("插件市场")}</button>
          )}
        </div>
      </div>

      <CapabilityNotice entry={pluginsCap} onRetry={() => void Promise.all([refresh(), refreshCapabilities()])} />
      {error && <Banner tone={data ? "warn" : "bad"}>{data ? tr("刷新失败，显示的是上次读到的状态：") : tr("读取插件失败：")}{error}</Banner>}
      {data && !data.available && <Banner tone="warn">{tr("插件服务不可用：{0}", data.reason || tr("原因未知"))}</Banner>}
      {!active && activeBuiltin?.id !== "proxy" && notice}
      {!activeBuiltin && bAct.notice}

      <div className="flex items-baseline gap-2.5">
        <h2 className="u5-sec-title">{tr("内置功能")}</h2>
        <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("随系统自带，不用安装")}</span>
      </div>
      <BuiltinSection rows={shownBuiltin} compact={compact} busy={bAct.busy} onOpen={(r) => selectBuiltin(r.id)} onToggle={toggleBuiltin} empty={tr("没有符合条件的内置功能")} />

      <div className="flex items-baseline gap-2.5">
        <h2 className="u5-sec-title">{tr("已安装插件")}</h2>
        {data?.available && <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{plugins.length}</span>}
      </div>
      {boxIssue && (
        <Banner tone={boxIssue.tone}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{boxIssue.text}</span>
            <button
              type="button"
              className="u5-btn u5-btn-secondary shrink-0"
              onClick={() => (box ? setSelected(box.id) : setMarket(true))}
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
          {shown.map((p) => (
            <button key={p.id} type="button" onClick={() => setSelected(p.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-[var(--u5-hover)]">
              <PluginLogo plugin={p} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{nameOf(p)}</span>
                <span className="block truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{fixedReason(p) || p.manifest.description || p.id}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className={`u5-badge ${stateTone(p)}`}>{stateText(p)}</span>
                {p.running && <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{fmtBytesShort(p.rss_bytes)}</span>}
              </span>
            </button>
          ))}
          {!shown.length && <p className="py-10 text-center text-[var(--u5-ink-3)]">{plugins.length ? tr("没有符合条件的插件") : tr("暂无已安装插件")}</p>}
        </section>
      ) : (
        <div className="overflow-x-auto">
          <table className="u5-table w-full table-fixed">
            <colgroup>
              {[36, 11, 11, 11, 15, 16].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}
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
                return (
                  <tr key={p.id} onClick={() => setSelected(p.id)} className="cursor-pointer">
                    <td>
                      <div className="flex min-w-0 items-center gap-3">
                        <PluginLogo plugin={p} size={30} />
                        <div className="min-w-0 flex-1">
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
                          <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]" title={p.manifest.description}>{fixed || p.manifest.description || p.id}</div>
                        </div>
                      </div>
                    </td>
                    <td><span className={`u5-badge ${stateTone(p)}`}>{stateText(p)}</span></td>
                    <td className="u5-mono truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{p.manifest.version || "—"}</td>
                    <td className="u5-mono whitespace-nowrap text-right">{p.running ? fmtBytesShort(p.rss_bytes) : "—"}</td>
                    <td className="u5-mono whitespace-nowrap !pl-8 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{p.running ? pluginSince(p.started_at) : "—"}</td>
                    <td className="text-right">
                      <div className="inline-flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                        {!fixed && p.running && (
                          <button type="button" disabled={!!busy} className={iconBtn} title={tr("重启")} aria-label={tr("重启 {0}", nameOf(p))} onClick={() => act(p, "restart")}>
                            {armed === `${p.id}:restart` ? tr("确认重启") : <RotateCw size={13} className={busy === `${p.id}:restart` ? "animate-spin" : ""} />}
                          </button>
                        )}
                        {!fixed && (
                          <button type="button" disabled={!!busy} className={`${iconBtn} ${armed === `${p.id}:stop` ? "!bg-[var(--u5-bad-soft)] !text-[var(--u5-bad)]" : ""}`}
                            title={p.running ? tr("停止") : tr("启动")} aria-label={`${p.running ? tr("停止") : tr("启动")} ${nameOf(p)}`} onClick={() => act(p, p.running ? "stop" : "start")}>
                            {p.running ? armed === `${p.id}:stop` ? tr("确认停止") : <Square size={12} variant="fill" /> : <Play size={12} variant="fill" />}
                          </button>
                        )}
                        {ui ? (
                          <a href={ui} target="_blank" rel="noreferrer" title={tr("打开插件页面")} className={`${iconBtn} !text-[var(--u5-blue)]`}><ExternalLink size={13} /></a>
                        ) : (
                          !fixed && <span aria-hidden="true" className="inline-block h-7 w-7 shrink-0" />
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!shown.length && <tr><td colSpan={6} className="py-10 text-center text-[var(--u5-ink-3)]">{plugins.length ? tr("没有符合条件的插件") : tr("暂无已安装插件")}</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {market && <PluginMarket close={() => setMarket(false)} refresh={async () => { await Promise.all([refresh(), refreshCapabilities()]); }} />}
      <CenteredModal open={Boolean(activeBuiltin)} onClose={closeBuiltin} maxWidth={720}>
        {activeBuiltin && (
          <BuiltinDetail
            key={activeBuiltin.id}
            row={activeBuiltin}
            b={builtins}
            plugins={data ? all : undefined}
            busy={bAct.busy}
            notice={bAct.notice}
            onToggle={toggleBuiltin}
            onClose={() => selectBuiltin(null)}
            open={(m) => onSelectModule?.(m)}
            pluginBusy={!!busy}
            pluginArmed={armed}
            pluginNotice={notice}
            onPluginAction={act}
            refreshPlugins={refresh}
            onOpenMarket={() => setMarket(true)}
          />
        )}
      </CenteredModal>
      <CenteredModal open={Boolean(active)} onClose={() => setSelected(null)} maxWidth={720} ariaLabel={active ? nameOf(active) : undefined}>
        {active && <PluginDetail key={active.id} plugin={active} refresh={refresh} busy={!!busy} armed={armed} notice={notice} onAction={act} onClose={() => setSelected(null)} />}
      </CenteredModal>
    </div>
  );
}

function PluginDetail({ plugin: p, refresh, busy, armed, notice, onAction, onClose }: {
  plugin: Plugin;
  refresh: () => Promise<void>;
  busy: boolean;
  armed: string;
  notice: React.ReactNode;
  onAction: (p: Plugin, a: Action) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"info" | "logs" | "config">("info");
  const fixed = fixedReason(p);
  const ui = uiOf(p);
  const tiles = [
    [tr("内存"), p.running ? fmtBytesShort(p.rss_bytes) : "—"],
    [tr("磁盘占用"), fmtBytesShort(p.disk_bytes)],
    [tr("运行时间"), p.running ? pluginSince(p.started_at) : "—"],
    [tr("异常退出"), tr("{0} 次", p.crash_count ?? 0)],
  ];
  const facts = [
    [tr("插件 ID"), p.id],
    [tr("版本"), [p.manifest.version, p.latest_version && p.latest_version !== p.manifest.version ? tr("可更新到 {0}", p.latest_version) : ""].filter(Boolean).join(tr("，"))],
    [tr("开机启动"), p.id === BUILTIN ? tr("由面板接管") : p.autostart ? tr("是") : tr("否")],
    [tr("安装位置"), p.storage_location === "usb" ? tr("U 盘") : tr("路由器闪存")],
    [tr("管理端口"), p.active_admin_port ? String(p.active_admin_port) : "—"],
    [tr("当前状态"), p.runtime_summary?.text || p.health_state || stateText(p)],
    ...(p.last_error ? [[tr("最近错误"), p.last_error]] : []),
  ];
  return (
    <>
      <ModalHeader
        icon={<PluginLogo plugin={p} size={34} />}
        title={nameOf(p)}
        subtitle={<span className="block whitespace-normal [overflow-wrap:anywhere]">{fixed || p.manifest.description}</span>}
        badge={<span className={`u5-badge ${stateTone(p)}`}>{stateText(p)}</span>}
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {ui && <a href={ui} target="_blank" rel="noreferrer" className="u5-btn u5-btn-secondary"><ExternalLink size={12} />{tr("打开")}</a>}
            {!fixed && p.running && (
              <button type="button" disabled={busy} className="u5-btn u5-btn-secondary" onClick={() => onAction(p, "restart")}>
                {armed === `${p.id}:restart` ? tr("确认重启") : tr("重启")}
              </button>
            )}
            {!fixed && (
              <button type="button" disabled={busy} className={`u5-btn ${p.running ? "u5-btn-danger" : "u5-btn-primary"}`} onClick={() => onAction(p, p.running ? "stop" : "start")}>
                {p.running ? (armed === `${p.id}:stop` ? tr("确认停止") : tr("停止")) : tr("启动")}
              </button>
            )}
          </div>
        }
        onClose={onClose}
      />
      <div className="flex h-[min(500px,68vh)] flex-col gap-4 overflow-hidden px-5 pb-5">
        {notice}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {tiles.map(([k, v]) => (
            <div key={k} className="u5-tile-soft p-3">
              <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{k}</div>
              <div className="u5-mono mt-1 truncate text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{v}</div>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--u5-hairline)] pb-2.5">
          <CapsuleSeg className="max-sm:w-full max-sm:[&>button]:flex-1" ariaLabel={tr("插件详情")} value={tab} onChange={setTab} options={[{ id: "info", label: tr("信息") }, { id: "logs", label: tr("日志") }, ...(!fixed ? [{ id: "config" as const, label: tr("配置") }] : [])]} />
          <span className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)] max-sm:hidden">ID {p.id}</span>
        </div>
        <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          {tab === "config" ? <PluginConfig plugin={p} refresh={refresh} /> : tab === "logs" ? (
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
    </>
  );
}
