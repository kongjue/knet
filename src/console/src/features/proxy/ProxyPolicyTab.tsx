import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { tr } from "../../i18n";
import { errText, zte } from "../../engine/zteApi";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconLaptop,
  IconLayers,
  IconMore,
  IconSearch,
  IconZap,
} from "../../components/v5/KubaiIcons";
import { DomainBrandIcon } from "../../components/v5/DomainBrandIcon";
import { CapsuleSeg, ConfirmDialog } from "../../components/v5/ConsolePrimitives";
import { useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { useRouterData } from "../zte/ui";
import { bytes, post, proxyApiBase, safe, type Stats, type Status } from "./api";
import type { NetworkScope, ProxyTabProps } from "./shared";
import {
  APP_GROUPS,
  GROUP_TYPE_LABELS,
  LatencyText,
  NodeName,
  PolicyGroupIcon,
  cleanPolicyGroupName,
  isDirectTarget,
  latencyOf,
  ruleLabel,
  selectionPath,
} from "./PolicyGroupIcon";
import { ModePicker, MODES, type Mode } from "./ModePicker";
import { DnsCard, PRESETS, RulesCard, saveRules, type FullData, type FullStatus } from "./PolicyRules";
import { ProxyDevices, deviceName } from "./ProxyDevices";
import { ProxySources } from "./ProxySources";
import { regionLabel, regionOf } from "./Regions";
import "./policy.css";

type Group = Status["groups"][number];
type View = "groups" | "nodes" | "rules";
type Sel = { kind: "group"; name: string } | { kind: "app"; id: string };

const isReject = (name: string) => /^REJECT/i.test(name.trim());
const selectClients = (s: TelemetryState) => s.snap.clients;

function devicesOf(scope: NetworkScope) {
  return scope.redirect_scope === "lan" ? -1 : scope.redirect_scope === "devices" ? (scope.devices?.length ?? 0) : 0;
}
function affectText(devices: number) {
  if (devices < 0) return tr("局域网里的所有设备都会受影响。");
  if (devices) return tr("只影响接管名单里的 {0} 台设备。", devices);
  return tr("目前没有设备经过代理插件，暂不影响任何设备。");
}

/** Everything the page derives from status once. */
function usePolicyModel(status: Status, full: FullStatus | null, latencies: Record<string, number>) {
  return useMemo(() => {
    const groups = status.groups;
    const def =
      groups.find((g) => g.name === full?.default_group) ??
      groups.find((g) => g.type === "select" && /proxy|代理/i.test(g.name)) ??
      groups.find((g) => g.type === "select") ??
      groups[0];
    const apps = full?.rules.app_groups ?? {};
    const leafOf = (target: string) => {
      if (!target) return def ? (selectionPath(def.name, groups).at(-1) ?? def.name) : "";
      if (isDirectTarget(target) || isReject(target)) return target;
      return selectionPath(target, groups).at(-1) ?? target;
    };
    const ms = (name: string) => latencyOf(name, status, latencies);
    return { groups, def, apps, leafOf, ms, others: groups.filter((g) => g !== def) };
  }, [status, full, latencies]);
}
type Model = ReturnType<typeof usePolicyModel>;

export function ProxyPolicyTab({ status, metrics, statusError, metricsError, scope, refresh, onSelectClient }: ProxyTabProps) {
  const compact = useCompactLayout();
  const stats = useRouterData(() => zte<Stats>(proxyApiBase() + "stats?window=24h"), 60_000);
  const fullData = useRouterData(() => zte<FullStatus>(proxyApiBase() + "status"), 60_000);
  const refreshAll = useCallback(
    () => Promise.all([refresh(), fullData.refresh(), stats.refresh()]),
    [refresh, fullData.refresh, stats.refresh],
  );
  const full: FullData = { data: fullData.data, error: fullData.error, put: fullData.put, retry: () => void fullData.refresh() };
  const [view, setView] = useState<View>("groups");
  const [sel, setSel] = useState<Sel | null>(null);
  const [query, setQuery] = useState("");
  const [showInternal, setShowInternal] = useState(false);
  const [testing, setTesting] = useState("");
  const [tested, setTested] = useState<Record<string, number>>({});
  const [switching, setSwitching] = useState<{ group: string; member: string } | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [modeBusy, setModeBusy] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const testingRef = useRef(false);
  const switchingRef = useRef(false);
  const modeBusyRef = useRef(false);
  const clearTestedRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (clearTestedRef.current && metrics) {
      clearTestedRef.current = false;
      setTested({});
    }
  }, [metrics]);
  const lat = useMemo(() => ({ ...metrics?.latencies, ...tested }), [metrics, tested]);
  const model = usePolicyModel(status, fullData.data, lat);
  const devices = devicesOf(scope);
  const mode = (["rule", "global", "direct"].includes(status.mode) ? status.mode : "rule") as Mode;
  const policyCount = (model.def ? 1 : 0) + APP_GROUPS.length;

  async function testGroups(names: string[], key: string) {
    if (testingRef.current || !names.length) return;
    testingRef.current = true;
    clearTestedRef.current = false;
    setTesting(key);
    setNotice(null);
    const failed: string[] = [];
    try {
      for (const name of names) {
        try {
          const r = await post<{ results?: Record<string, number> }>("groups/test", { group: name });
          if (mountedRef.current && r.results) setTested((t) => ({ ...t, ...r.results }));
        } catch {
          failed.push(cleanPolicyGroupName(name));
        }
      }
      clearTestedRef.current = true;
      await refreshAll();
      if (!mountedRef.current) return;
      if (failed.length) setNotice({ ok: false, text: tr("{0} 测延迟失败", failed.join("、")) });
      else if (names.length > 1) setNotice({ ok: true, text: tr("已测完 {0} 个策略组", names.length) });
      else setNotice({ ok: true, text: tr("延迟测速已完成") });
    } finally {
      testingRef.current = false;
      if (mountedRef.current) setTesting("");
    }
  }
  async function pick(g: Group, member: string) {
    if (switchingRef.current || g.type !== "select" || g.now === member) return;
    switchingRef.current = true;
    setSwitching({ group: g.name, member });
    setNotice(null);
    try {
      await post("groups/select", { group: g.name, member });
      await refreshAll();
    } catch (err) {
      if (mountedRef.current) setNotice({ ok: false, text: tr("切换失败：{0}", errText(err)) });
    } finally {
      switchingRef.current = false;
      if (mountedRef.current) setSwitching(null);
    }
  }
  async function changeMode(next: Mode) {
    if (modeBusyRef.current) return;
    modeBusyRef.current = true;
    setModeBusy(true);
    setNotice(null);
    try {
      await post("mode", { mode: next });
      await refreshAll();
      if (mountedRef.current) setNotice({ ok: true, text: tr("已切换为{0}", MODES[next].name) });
    } catch (err) {
      if (mountedRef.current) setNotice({ ok: false, text: tr("切换失败：{0}", errText(err)) });
    } finally {
      modeBusyRef.current = false;
      if (mountedRef.current) setModeBusy(false);
    }
  }

  // Rows of the left rail: default exit, app routing, then the other groups on demand.
  const q = query.trim().toLowerCase();
  const hit = (...xs: string[]) => !q || xs.some((x) => x.toLowerCase().includes(q));
  const appRows = APP_GROUPS.filter((a) => hit(a.name, a.desc, model.apps[a.id] ?? ""));
  const defShown = model.def && hit(tr("默认出口"), model.def.name, model.def.now, ...model.def.all);
  const internal = model.others.filter((g) => hit(g.name, g.now, ...g.all));
  const showOthers = showInternal || !!q;
  const current: Sel | null =
    sel ?? (model.def ? { kind: "group", name: model.def.name } : appRows[0] ? { kind: "app", id: appRows[0].id } : null);

  const shared = {
    status,
    metrics,
    stats: stats.data,
    model,
    devices,
    testing,
    switching,
    full,
    refresh: refreshAll,
    onTest: (names: string[], key: string) => void testGroups(names, key),
    onPick: (g: Group, m: string) => void pick(g, m),
    setNotice,
  };

  const strip = (
    <ManageStrip status={status} scope={scope} stats={stats.data} refresh={refreshAll} onSelectClient={onSelectClient} devices={devices} compact={compact} />
  );
  const pollError = statusError || metricsError || fullData.error || stats.error;
  const noticeBar = (notice || pollError) && (
    <div className="flex flex-col gap-2">
      {notice && (
        <div
          role={notice.ok ? "status" : "alert"}
          className={`rounded-[var(--u5-r-ctrl)] px-3.5 py-2 text-[length:var(--u5-fs-sm)] font-medium ${
            notice.ok ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]" : "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]"
          }`}
        >
          {notice.text}
        </div>
      )}
      {pollError && (
        <div
          role="status"
          className="rounded-[var(--u5-r-ctrl)] bg-[var(--u5-warn-soft)] px-3.5 py-2 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-warn)]"
        >
          {tr("部分代理数据刷新失败：{0}", pollError)}{" "}
          <button type="button" className="underline" onClick={() => void refreshAll()}>
            {tr("重试")}
          </button>
        </div>
      )}
    </div>
  );
  const testAll = () => void testGroups(model.groups.map((g) => g.name), "all");

  const railRow = (key: string, s: Sel, icon: string, title: string, target: string, follow = false, extra?: ReactNode) => {
    const leaf = model.leafOf(target);
    const selKey = (x: Sel | null) => (x ? (x.kind === "group" ? "g:" + x.name : "a:" + x.id) : "");
    const active = !compact && view === "groups" && selKey(current) === selKey(s);
    return (
      <button
        key={key}
        type="button"
        aria-pressed={active}
        onClick={() => {
          setView("groups");
          setSel(s);
        }}
        className={`flex w-full shrink-0 items-center justify-between gap-2 rounded-[var(--u5-r-sm)] px-2 py-1.5 text-left transition ${
          active ? "bg-[var(--u5-selected)] text-[var(--u5-ink)]" : "text-[var(--u5-ink-2)] hover:bg-[var(--u5-hover)] hover:text-[var(--u5-ink)]"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <PolicyGroupIcon name={icon} active={active} />
          <div className="min-w-0 flex-1">
            <div className={`truncate text-[length:var(--u5-fs-sm)] font-medium leading-[1.3] ${active ? "text-[var(--u5-blue)]" : "text-[var(--u5-ink)]"}`}>
              {title}
            </div>
            <div className="mt-0.5 flex min-w-0 text-[length:var(--u5-fs-xs)] leading-[1.2] text-[var(--u5-ink-3)]">
              <ExitText leaf={leaf} />
            </div>
          </div>
        </div>
        <div className="shrink-0">
          {follow ? <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("跟随默认")}</span> : extra ?? <LatencyText name={leaf} ms={model.ms(leaf)} />}
        </div>
      </button>
    );
  };

  /* ---------- Phone: list that opens in place, like the original ---------- */
  if (compact) {
    const toggle = (key: string) => setOpen((p) => ({ ...p, [key]: !(Object.hasOwn(p, key) ? p[key] : !!q) }));
    const isOpen = (key: string) => (Object.hasOwn(open, key) ? open[key] : !!q);
    const mobileRow = (key: string, icon: string, title: string, badge: string, target: string, follow: boolean, body: ReactNode) => {
      const expanded = isOpen(key);
      const leaf = model.leafOf(target);
      return (
        <div key={key} className="flex min-w-0 flex-col">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => toggle(key)}
            className="flex w-full min-w-0 items-center justify-between gap-2.5 px-4 py-3 text-left active:bg-[var(--u5-hover)]"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <PolicyGroupIcon name={icon} active={expanded} compact />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{title}</span>
                  <span className="shrink-0 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{badge}</span>
                </div>
                <div className="mt-0.5 flex min-w-0 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                  <ExitText leaf={leaf} />
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {!expanded &&
                (follow ? (
                  <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("跟随默认")}</span>
                ) : (
                  <LatencyText name={leaf} ms={model.ms(leaf)} />
                ))}
              <IconChevronRight size={14} className={`shrink-0 text-[var(--u5-ink-3)] transition-transform ${expanded ? "rotate-90 text-[var(--u5-blue)]" : ""}`} />
            </div>
          </button>
          {expanded && <div className="flex flex-col gap-3 border-t border-[var(--u5-hairline)] bg-[var(--u5-subtle)]/35 px-4 py-3">{body}</div>}
        </div>
      );
    };
    const groupRow = (g: Group, title?: string) =>
      mobileRow(
        "g:" + g.name,
        g.name,
        title ?? cleanPolicyGroupName(g.name),
        `${GROUP_TYPE_LABELS[g.type] ?? g.type} / ${g.all.length}`,
        g.name,
        false,
        <GroupBody {...shared} group={g} compact />,
      );
    return (
      <div className="px-policy flex w-full flex-col gap-2.5 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <ModePicker mode={mode} scope={scope} compact disabled={modeBusy} busy={modeBusy} onConfirm={(m) => void changeMode(m)} />
          {view === "groups" ? (
            <div className="u5-search u5-search-raised min-w-0 flex-1">
              <IconSearch size={13} className="shrink-0 text-[var(--u5-ink-3)]" />
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOpen({});
                }}
                placeholder={tr("搜索策略组或节点")}
                aria-label={tr("搜索策略组或节点")}
              />
            </div>
          ) : (
            <div className="flex-1" />
          )}
          <button
            type="button"
            className={`u5-btn u5-btn-secondary u5-btn-icon shrink-0 ${bulk ? "!border-[var(--u5-blue)] !text-[var(--u5-blue)]" : ""}`}
            aria-expanded={bulk}
            aria-label={tr("更多操作")}
            onClick={() => setBulk(!bulk)}
          >
            <IconMore size={16} />
          </button>
        </div>
        {bulk && (
          <div className="flex items-center justify-end gap-2">
            <button type="button" disabled={!!testing || !model.groups.length} onClick={testAll} className="u5-btn u5-btn-primary shrink-0">
              <IconZap size={13} className={testing === "all" ? "animate-pulse" : ""} />
              <span>{testing === "all" ? tr("测延迟中…") : tr("全部测延迟")}</span>
            </button>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--u5-hairline)]" role="tablist" aria-label={tr("策略子视图")}>
          {(
            [
              ["groups", tr("策略组 {0}", policyCount)],
              ["nodes", tr("节点 {0}", status.nodes.length)],
              ["rules", tr("规则")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              onClick={() => setView(id)}
              className={`-mb-px flex-1 border-b-2 py-1.5 text-center text-[length:var(--u5-fs-sm)] font-medium transition ${
                view === id ? "border-[var(--u5-blue)] text-[var(--u5-blue)]" : "border-transparent text-[var(--u5-ink-2)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {noticeBar}
        {strip}
        {view === "groups" && (
          <section className="u5-m-card divide-y divide-[var(--u5-hairline)] overflow-hidden">
            {defShown && model.def && groupRow(model.def, tr("默认出口"))}
            {appRows.map((a) =>
              mobileRow(
                "a:" + a.id,
                a.icon,
                a.name,
                tr("应用分流"),
                model.apps[a.id] ?? "",
                !model.apps[a.id],
                <AppBody key={a.id} {...shared} app={a} compact />,
              ),
            )}
            {showOthers && internal.map((g) => groupRow(g))}
            {internal.length > 0 && !q && (
              <button
                type="button"
                onClick={() => setShowInternal((v) => !v)}
                className="flex w-full items-center justify-center gap-1.5 py-2.5 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]"
              >
                <IconChevronDown size={13} className={`transition-transform ${showInternal ? "rotate-180" : ""}`} />
                <span>{showInternal ? tr("收起底层分组") : tr("展开底层与自动分组 ({0})", internal.length)}</span>
              </button>
            )}
            {!defShown && appRows.length === 0 && internal.length === 0 && (
              <div className="px-4 py-8 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                {q ? tr("没有匹配的策略组") : tr("暂无策略组，请先导入订阅")}
              </div>
            )}
          </section>
        )}
        {view === "nodes" && <NodesView status={status} model={model} compact />}
        {view === "rules" && (
          <div className="flex flex-col gap-5">
            <RulesCard status={status} stats={stats.data} devices={devices} full={full} />
            <DnsCard status={status} metrics={metrics} />
          </div>
        )}
      </div>
    );
  }

  /* ---------- Desktop: rail + detail, as the original ---------- */
  const detailGroup = current?.kind === "group" ? model.groups.find((g) => g.name === current.name) : undefined;
  const detailApp = current?.kind === "app" ? APP_GROUPS.find((a) => a.id === current.id) : undefined;
  return (
    <div className="px-policy grid min-h-0 flex-1 grid-cols-[276px_minmax(0,1fr)] overflow-hidden bg-[var(--u5-canvas)]">
      <aside className="u5-sticky-rail flex min-h-0 flex-col gap-2.5 !overflow-hidden border-r border-[var(--u5-hairline)] bg-[var(--u5-surface)] px-3.5 py-3.5">
        <CapsuleSeg
          ariaLabel={tr("策略子视图")}
          className="w-full [&>button]:flex-1"
          value={view}
          onChange={setView}
          options={[
            { id: "groups", label: tr("策略组##页签") },
            { id: "nodes", label: tr("节点##页签") },
            { id: "rules", label: tr("规则##页签") },
          ]}
        />
        <div className="flex">
          <ModePicker mode={mode} scope={scope} disabled={modeBusy} busy={modeBusy} onConfirm={(m) => void changeMode(m)} />
        </div>
        <div className="flex items-center gap-1.5">
          <div className="u5-search min-w-0 flex-1">
            <IconSearch size={13} className="shrink-0 text-[var(--u5-ink-3)]" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (view !== "groups") setView("groups");
              }}
              placeholder={tr("搜索策略组或节点")}
              aria-label={tr("搜索策略组或节点")}
            />
          </div>
          <button type="button" disabled={!!testing || !model.groups.length} onClick={testAll} title={tr("全部测延迟")} className="u5-btn u5-btn-secondary shrink-0">
            <IconZap size={12} className={testing === "all" ? "animate-pulse text-[var(--u5-blue)]" : ""} />
            <span>{testing === "all" ? tr("测速中…") : tr("全部测延迟")}</span>
          </button>
        </div>
        <div className="-mx-2 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-y-contain border-t border-[var(--u5-hairline)] px-1 pb-6 pt-2.5">
          <div className="mb-1 flex items-center justify-between px-2 text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-3)]">
            <span>{tr("分流策略 ({0})", policyCount)}</span>
            <span>{tr("当前延迟")}</span>
          </div>
          {defShown && model.def && railRow("def", { kind: "group", name: model.def.name }, model.def.name, tr("默认出口"), model.def.name)}
          {appRows.map((a) => {
            const t = model.apps[a.id] ?? "";
            return railRow("a:" + a.id, { kind: "app", id: a.id }, a.icon, a.name, t, !t);
          })}
          {showOthers && internal.length > 0 && (
            <div className="mb-1 mt-2 px-2 text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-3)]">{tr("底层分组")}</div>
          )}
          {showOthers && internal.map((g) => railRow("g:" + g.name, { kind: "group", name: g.name }, g.name, cleanPolicyGroupName(g.name), g.name))}
          {internal.length > 0 && !q && (
            <button
              type="button"
              onClick={() => setShowInternal((v) => !v)}
              className="mt-1 flex items-center justify-center gap-1 rounded-[var(--u5-r-sm)] py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)] hover:bg-[var(--u5-hover)] hover:text-[var(--u5-blue)]"
            >
              <IconChevronDown size={12} className={`transition-transform ${showInternal ? "rotate-180" : ""}`} />
              <span>{showInternal ? tr("收起底层分组") : tr("展开底层分组 ({0})", internal.length)}</span>
            </button>
          )}
          {!defShown && appRows.length === 0 && internal.length === 0 && (
            <div className="px-2 py-6 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("没有匹配的策略组")}</div>
          )}
        </div>
        <div className="u5-mono flex items-center justify-between border-t border-[var(--u5-hairline)] pt-3 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
          <span>
            {fullData.data?.version ? "v" + fullData.data.version : "KNet Proxy"}
            {metrics ? ` / ${bytes(metrics.rss)}` : ""}
          </span>
          <span>{PRESETS[status.rules.preset]?.[0] ?? status.rules.preset}</span>
        </div>
      </aside>

      <main className="u5-pane-scroll flex min-h-0 min-w-0 flex-col gap-5 bg-[var(--u5-canvas)] px-4 py-6 lg:px-8">
        {view === "groups" && detailGroup && <GroupHeader group={detailGroup} model={model} switching={switching} isDefault={detailGroup === model.def} />}
        {view === "groups" && detailApp && <AppHeader app={detailApp} model={model} />}
        {view === "nodes" && (
          <ViewHeader title={tr("节点 ({0})", status.nodes.length)} sub={tr("地区按节点名称估算")} />
        )}
        {view === "rules" && <ViewHeader title={tr("规则与 DNS")} sub={PRESETS[status.rules.preset]?.[0] ?? status.rules.preset} />}
        {strip}
        {noticeBar}
        {view === "groups" && detailGroup && <GroupBody key={detailGroup.name} {...shared} group={detailGroup} compact={false} />}
        {view === "groups" && detailApp && <AppBody key={detailApp.id} {...shared} app={detailApp} compact={false} />}
        {view === "groups" && !detailGroup && !detailApp && (
          <div className="py-10 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("暂无策略组，请先导入订阅")}</div>
        )}
        {view === "nodes" && <NodesView status={status} model={model} compact={false} />}
        {view === "rules" && (
          <div className="grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
            <RulesCard status={status} stats={stats.data} devices={devices} full={full} />
            <DnsCard status={status} metrics={metrics} />
          </div>
        )}
      </main>
    </div>
  );
}

/* ---------- Pieces ---------- */

function ExitText({ leaf }: { leaf: string }) {
  if (!leaf) return <span>—</span>;
  if (isDirectTarget(leaf)) return <span className="truncate">{tr("WAN 直连")}</span>;
  if (isReject(leaf)) return <span className="truncate text-[var(--u5-bad)]">{tr("拦截")}</span>;
  return <NodeName name={leaf} className="min-w-0" />;
}

function ViewHeader({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{title}</span>
      {sub && <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{sub}</span>}
    </div>
  );
}

function GroupHeader({
  group,
  model,
  switching,
  isDefault,
}: {
  group: Group;
  model: Model;
  switching: { group: string; member: string } | null;
  isDefault: boolean;
}) {
  const route = group.now ? selectionPath(group.now, model.groups) : [];
  const leaf = route.at(-1) ?? "";
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <PolicyGroupIcon name={group.name} active />
        <span className="min-w-0 truncate text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">
          {isDefault ? tr("默认出口") : cleanPolicyGroupName(group.name)}
        </span>
        <span className="u5-badge shrink-0 bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">
          {tr("{0} / {1} 项", GROUP_TYPE_LABELS[group.type] ?? group.type, group.all.length)}
        </span>
        {leaf && <LatencyText name={leaf} ms={model.ms(leaf)} />}
      </div>
      <div className="flex min-w-0 items-center gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
        <span className="shrink-0">{group.type === "select" ? tr("当前链路：") : tr("当前实际出口：")}</span>
        {switching?.group === group.name ? (
          <span>{tr("正在切换…")}</span>
        ) : route.length ? (
          <Chain steps={isDefault ? [group.name, ...route] : route} />
        ) : (
          <span className="text-[var(--u5-ink-3)]">{tr("未选定")}</span>
        )}
      </div>
    </div>
  );
}

function Chain({ steps }: { steps: string[] }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1 text-[var(--u5-ink)]">
      {steps.map((s, i) => (
        <span key={i} className="inline-flex max-w-full min-w-0 items-center gap-1">
          {i > 0 && <span className="shrink-0 text-[var(--u5-ink-3)]">→</span>}
          {isDirectTarget(s) ? <span className="text-[var(--u5-ok)]">{tr("直连")}</span> : <NodeName name={s} />}
        </span>
      ))}
    </span>
  );
}

interface BodyProps {
  status: Status;
  metrics: ProxyTabProps["metrics"];
  stats: Stats | null;
  model: Model;
  devices: number;
  testing: string;
  switching: { group: string; member: string } | null;
  full: FullData;
  refresh: () => Promise<unknown>;
  onTest: (names: string[], key: string) => void;
  onPick: (g: Group, member: string) => void;
  setNotice: (n: { ok: boolean; text: string } | null) => void;
  compact: boolean;
}

function OptionCard({
  title,
  sub,
  right,
  active,
  canPick,
  danger,
  onClick,
  tooltip,
}: {
  title: ReactNode;
  sub: ReactNode;
  right?: ReactNode;
  active: boolean;
  canPick: boolean;
  danger?: boolean;
  onClick: () => void;
  tooltip?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={!canPick && !active}
      title={tooltip}
      onClick={onClick}
      className={`flex min-w-0 flex-col justify-between gap-2 rounded-[var(--u5-r-panel)] border px-4 py-3 text-left transition ${
        active
          ? danger
            ? "border-[var(--u5-bad)] bg-[var(--u5-bad-soft)]"
            : "border-[var(--u5-blue)] bg-[var(--u5-selected)]"
          : canPick
            ? "border-[var(--u5-hairline)] bg-[var(--u5-surface)] hover:border-[var(--u5-blue)]/60 hover:bg-[var(--u5-hover)]"
            : "border-[var(--u5-hairline)] bg-[var(--u5-subtle)]/55 opacity-75"
      }`}
    >
      <div className="flex min-w-0 items-center justify-between gap-1.5">
        <span
          className={`flex min-w-0 text-[length:var(--u5-fs-base)] font-medium ${
            active ? (danger ? "text-[var(--u5-bad)]" : "text-[var(--u5-blue)]") : "text-[var(--u5-ink)]"
          }`}
        >
          {title}
        </span>
        {active && <IconCheck size={14} className={`shrink-0 ${danger ? "text-[var(--u5-bad)]" : "text-[var(--u5-blue)]"}`} />}
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
        <span className="flex min-w-0">{sub}</span>
        {right && <span className="ml-auto shrink-0">{right}</span>}
      </div>
    </button>
  );
}

function GroupBody({ status, metrics, stats, model, testing, switching, onTest, onPick, group, compact }: BodyProps & { group: Group }) {
  const isDefault = group === model.def;
  const busy = testing === "g:" + group.name;
  const isAuto = group.type !== "select";
  const autoHint =
    group.type === "load-balance"
      ? tr("由插件按负载均衡分配")
      : group.type === "fallback"
        ? tr("由插件按可用性自动切换")
        : tr("由插件按延迟自动选择");
  return (
    <>
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {compact ? (
            <span className="min-w-0 flex-1 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
              {isAuto ? autoHint : tr("点选节点即可切换")}
            </span>
          ) : (
            <span className="u5-sec-title">{tr("候选节点 ({0})", group.all.length)}</span>
          )}
          <button type="button" disabled={!!testing || !group.all.length} onClick={() => onTest([group.name], "g:" + group.name)} className="u5-btn u5-btn-secondary shrink-0">
            <IconZap size={compact ? 11 : 13} className={busy ? "animate-pulse text-[var(--u5-blue)]" : ""} />
            <span>{busy ? tr("测延迟中…") : compact ? tr("测延迟") : tr("本组测延迟")}</span>
          </button>
        </div>
        {!group.all.length ? (
          <div className="rounded-[var(--u5-r-sm)] bg-[var(--u5-subtle)]/50 px-4 py-6 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
            {tr("该策略组暂无候选节点")}
          </div>
        ) : (
          <div className={`grid min-w-0 gap-2.5 ${compact ? "grid-cols-2" : "grid-cols-1 min-[860px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"}`}>
            {group.all.map((opt) => {
              const optGroup = model.groups.find((x) => x.name === opt);
              const route = selectionPath(opt, model.groups);
              const resolved = route.at(-1) ?? opt;
              const active = opt === group.now;
              const isSwitching = switching?.group === group.name && switching.member === opt;
              return (
                <OptionCard
                  key={opt}
                  active={active}
                  canPick={group.type === "select" && !active && !switching}
                  tooltip={route.map(safe).join(" → ")}
                  onClick={() => onPick(group, opt)}
                  title={<NodeName name={opt} />}
                  sub={
                    isSwitching ? (
                      <span className="text-[var(--u5-blue)]">{tr("切换中…")}</span>
                    ) : optGroup ? (
                      resolved !== opt ? (
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <span className="shrink-0">{tr("当前")}</span>
                          <ExitText leaf={resolved} />
                        </span>
                      ) : (
                        GROUP_TYPE_LABELS[optGroup.type] ?? optGroup.type
                      )
                    ) : isDirectTarget(opt) ? (
                      tr("本地出口")
                    ) : isReject(opt) ? (
                      tr("拦截")
                    ) : active && isAuto ? (
                      <span className="font-medium text-[var(--u5-blue)]">{tr("当前使用")}</span>
                    ) : (
                      tr("代理节点")
                    )
                  }
                  right={<LatencyText name={resolved} ms={model.ms(resolved)} />}
                />
              );
            })}
          </div>
        )}
      </section>
      {!compact && <GroupTelemetry status={status} metrics={metrics} stats={stats} model={model} group={group} isDefault={isDefault} />}
    </>
  );
}

interface RuleRow {
  name: string;
  up: number;
  down: number;
  n: number;
  egress: string;
}

/** Rules whose traffic reached this group, worked out from stats.rules and stats.hosts. */
function rulesFor(stats: Stats, model: Model, group: string, isDefault: boolean): RuleRow[] {
  const rows: RuleRow[] = [];
  for (const r of stats.rules) {
    const hosts = stats.hosts.filter((h) => h.rule === r.name);
    const app = /^应用分组:(\w+)/.exec(r.name);
    let ok: boolean;
    if (app) ok = model.apps[app[1]] === group;
    else ok = isDefault && hosts.some((h) => !isDirectTarget(h.node) && !isReject(h.node));
    if (!ok) continue;
    const byNode = new Map<string, number>();
    for (const h of hosts) byNode.set(h.node, (byNode.get(h.node) ?? 0) + h.up + h.down);
    const egress = [...byNode].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
    rows.push({ name: r.name, up: r.up, down: r.down, n: r.n, egress });
  }
  return rows.sort((a, b) => b.up + b.down - a.up - a.down);
}

function Tile({ label, value, sub }: { label: string; value: ReactNode; sub: ReactNode }) {
  return (
    <div className="rounded-[var(--u5-r-sm)] bg-[var(--u5-subtle)]/75 px-3.5 py-2.5">
      <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{label}</div>
      <div className="u5-mono mt-1 text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{value}</div>
      <div className="u5-mono mt-0.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{sub}</div>
    </div>
  );
}

function EgressBadge({ node }: { node: string }) {
  if (!node) return <span className="text-[var(--u5-ink-3)]">—</span>;
  const direct = isDirectTarget(node);
  return (
    <span
      className={`u5-badge inline-flex max-w-full ${
        isReject(node)
          ? "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]"
          : direct
            ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]"
            : "bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]"
      }`}
    >
      {direct ? "DIRECT" : isReject(node) ? tr("拦截") : <NodeName name={node} />}
    </span>
  );
}

function GroupTelemetry({
  metrics,
  stats,
  model,
  group,
  isDefault,
}: {
  status: Status;
  metrics: ProxyTabProps["metrics"];
  stats: Stats | null;
  model: Model;
  group: Group;
  isDefault: boolean;
}) {
  if (!stats) return null;
  const rows = rulesFor(stats, model, group.name, isDefault);
  if (!rows.length) return null;
  const names = new Set(rows.map((r) => r.name));
  const up = rows.reduce((s, r) => s + r.up, 0);
  const down = rows.reduce((s, r) => s + r.down, 0);
  const n = rows.reduce((s, r) => s + r.n, 0);
  const live = (metrics?.connections ?? []).filter((f) => names.has(safe(f.rule).split(/\s*→\s*/)[0].trim())).length;
  const hostCount = stats.hosts.filter((h) => names.has(h.rule)).length;
  return (
    <section className="flex flex-col gap-3.5 rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="u5-sec-title">{tr("相关命中规则与 24h 流量")}</span>
          <span className="u5-badge u5-mono bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]">{tr("{0} 条命中规则", rows.length)}</span>
        </div>
        <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("经过代理插件的流量")}</span>
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <Tile
          label={tr("命中规则 24h 流量")}
          value={bytes(up + down)}
          sub={
            <>
              <span className="whitespace-nowrap text-[var(--rate-up)]">↑ {bytes(up)}</span>
              <span className="mx-1 hidden min-[960px]:inline">/</span>{" "}
              <span className="whitespace-nowrap text-[var(--rate-down)]">↓ {bytes(down)}</span>
            </>
          }
        />
        <Tile
          label={tr("命中规则连接")}
          value={tr("{0} 次##连接", n.toLocaleString())}
          sub={live ? tr("当前活跃 {0} 条连接", live) : tr("当前无活跃连接")}
        />
        <Tile label={tr("涉及域名")} value={tr("{0} 个", hostCount)} sub={stats.more ? tr("另有 {0} 个未列出", stats.more) : "—"} />
      </div>
      <div className="overflow-x-auto">
        <table className="u5-table w-full">
          <thead>
            <tr>
              <th>{tr("命中规则 (24H)")}</th>
              <th>{tr("当前出口")}</th>
              <th className="hidden text-right min-[960px]:table-cell">{tr("上传 / 下载")}</th>
              <th className="hidden text-right min-[960px]:table-cell">{tr("连接")}</th>
              <th className="text-right">{tr("24h 流量")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 8).map((r) => (
              <tr key={r.name}>
                <td className="max-w-[240px] truncate font-medium text-[var(--u5-ink)]" title={safe(r.name)}>
                  {ruleLabel(r.name)}
                </td>
                <td>
                  <EgressBadge node={r.egress} />
                </td>
                <td className="u5-mono hidden whitespace-nowrap text-right text-[length:var(--u5-fs-sm)] min-[960px]:table-cell">
                  <span className="text-[var(--rate-up)]">↑{bytes(r.up)}</span> <span className="text-[var(--rate-down)]">↓{bytes(r.down)}</span>
                </td>
                <td className="u5-mono hidden text-right text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] min-[960px]:table-cell">{r.n.toLocaleString()}</td>
                <td className="u5-mono whitespace-nowrap text-right font-semibold text-[var(--u5-ink)]">{bytes(r.up + r.down)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ---------- App routing (RuleConfig.app_groups) ---------- */

type App = (typeof APP_GROUPS)[number];

function AppHeader({ app, model }: { app: App; model: Model }) {
  const target = model.apps[app.id] ?? "";
  const leaf = model.leafOf(target);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <PolicyGroupIcon name={app.icon} active />
        <span className="min-w-0 truncate text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{app.name}</span>
        <span className="u5-badge shrink-0 bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">{tr("应用分流")}</span>
        {target ? <LatencyText name={leaf} ms={model.ms(leaf)} /> : <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("跟随默认")}</span>}
      </div>
      <div className="flex min-w-0 items-center gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
        <span className="shrink-0">{app.desc} · {tr("当前出口：")}</span>
        <ExitText leaf={leaf} />
      </div>
    </div>
  );
}

function AppBody({ status, stats, model, devices, full, refresh, setNotice, app, compact }: BodyProps & { app: App }) {
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const target = model.apps[app.id] ?? "";
  const label = (t: string) =>
    !t ? tr("跟随默认") : isDirectTarget(t) ? tr("直连") : isReject(t) ? tr("拦截") : cleanPolicyGroupName(t);

  const options: { value: string; title: ReactNode; sub: ReactNode; right?: ReactNode; danger?: boolean }[] = [
    {
      value: "",
      title: tr("跟随默认"),
      sub: <ExitText leaf={model.leafOf("")} />,
      right: <span className="text-[var(--u5-ink-3)]">{tr("不单独设置")}</span>,
    },
    ...model.groups.map((g) => {
      const leaf = model.leafOf(g.name);
      return {
        value: g.name,
        title: g === model.def ? tr("默认出口") : cleanPolicyGroupName(g.name),
        sub: <ExitText leaf={leaf} />,
        right: <LatencyText name={leaf} ms={model.ms(leaf)} />,
      };
    }),
    ...status.nodes.map((n) => ({
      value: n.name,
      title: <NodeName name={n.name} />,
      sub: tr("代理节点"),
      right: <LatencyText name={n.name} ms={model.ms(n.name)} />,
    })),
    { value: "DIRECT", title: tr("直连"), sub: tr("本地出口"), right: <LatencyText name="DIRECT" ms={undefined} /> },
    { value: "REJECT", title: tr("拦截"), sub: tr("这类网站打不开"), danger: true },
  ];

  async function save(value: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const back = await saveRules((latest) => {
        const groups = { ...(latest.app_groups ?? {}) };
        if (value) groups[app.id] = value;
        else delete groups[app.id];
        return { ...latest, app_groups: groups };
      });
      full.put(back);
      const now = back.rules.app_groups?.[app.id] ?? "";
      await refresh();
      if (!mountedRef.current) return;
      setNotice(
        now === value
          ? { ok: true, text: tr("“{0}”已改为{1}", app.name, label(value)) }
          : { ok: false, text: tr("已提交，但插件读回的设置是“{0}”", label(now)) },
      );
    } catch (err) {
      if (mountedRef.current) setNotice({ ok: false, text: tr("保存失败：{0}", errText(err)) });
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
        setPending(null);
      }
    }
  }

  const hits = (stats?.rules ?? []).filter((r) => r.name.startsWith("应用分组:" + app.id));
  const hitNames = new Set(hits.map((r) => r.name));
  const hosts = (stats?.hosts ?? []).filter((h) => hitNames.has(h.rule)).slice(0, 8);
  return (
    <>
      <section className="flex flex-col gap-3">
        {!compact && <span className="u5-sec-title">{tr("出口 ({0})", options.length)}</span>}
        {!full.data && (
          <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
            {full.error ? (
              <>
                {tr("读不到当前设置：{0}", full.error)}{" "}
                {full.retry && (
                  <button type="button" className="text-[var(--u5-blue)] underline" onClick={full.retry}>
                    {tr("重试")}
                  </button>
                )}
              </>
            ) : (
              tr("读取当前设置…")
            )}
          </span>
        )}
        <div className={`grid min-w-0 gap-2.5 ${compact ? "grid-cols-2" : "grid-cols-1 min-[860px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"}`}>
          {options.map((o) => (
            <OptionCard
              key={o.value || "follow"}
              active={!!full.data && o.value === target}
              canPick={!!full.data && !busy && o.value !== target}
              danger={o.danger}
              onClick={() => setPending(o.value)}
              title={o.title}
              sub={o.sub}
              right={o.right}
            />
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="u5-sec-title">{tr("命中记录 (24h)")}</span>
          <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("经过代理插件的流量")}</span>
        </div>
        {!stats ? (
          <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">—</span>
        ) : !hosts.length ? (
          <span className="rounded-[var(--u5-r-sm)] bg-[var(--u5-subtle)]/50 px-4 py-4 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
            {target ? tr("近 24 小时没有命中记录") : tr("未单独设置，这类网站按默认规则分流")}
          </span>
        ) : (
          <div className="overflow-x-auto">
            <table className="u5-table w-full table-fixed">
              <thead>
                <tr>
                  <th>{tr("域名")}</th>
                  <th className={compact ? "w-[96px]" : "w-[160px]"}>{tr("出口")}</th>
                  {!compact && <th className="w-[100px] text-right">{tr("连接")}</th>}
                  <th className="w-[90px] text-right">{tr("24h 流量")}</th>
                </tr>
              </thead>
              <tbody>
                {hosts.map((h) => (
                  <tr key={h.h}>
                    <td>
                      <span className="flex min-w-0 items-center gap-2">
                        <DomainBrandIcon host={h.h} isProxy={!isDirectTarget(h.node)} size={14} />
                        <span className="truncate font-medium text-[var(--u5-ink)]">{safe(h.h)}</span>
                      </span>
                    </td>
                    <td className="overflow-hidden">
                      <EgressBadge node={h.node} />
                    </td>
                    {!compact && <td className="u5-mono text-right text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{h.n.toLocaleString()}</td>}
                    <td className="u5-mono text-right font-semibold text-[var(--u5-ink)]">{bytes(h.up + h.down)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={pending !== null}
        busy={busy}
        danger={pending === "REJECT"}
        title={tr("“{0}”改为{1}？", app.name, label(pending ?? ""))}
        confirmLabel={pending === "REJECT" ? tr("确认拦截") : tr("保存")}
        onCancel={() => {
          if (!busy) setPending(null);
        }}
        onConfirm={() => pending !== null && void save(pending)}
      >
        <div className="flex flex-col gap-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <p>
            {pending === ""
              ? tr("{0}不再单独设置，按默认规则分流。", app.desc)
              : pending === "REJECT"
                ? tr("{0}的连接将被拦截。", app.desc)
                : tr("{0}的连接将走“{1}”。", app.desc, label(pending ?? ""))}{" "}
            {affectText(devices)}
          </p>
          {pending === "REJECT" && (
            <p className="rounded-[var(--u5-r-sm)] bg-[var(--u5-bad-soft)] px-3 py-2 font-medium text-[var(--u5-bad)]">
              {tr("选择拦截后，这些设备将完全打不开这类网站。")}
            </p>
          )}
        </div>
      </ConfirmDialog>
    </>
  );
}

/* ---------- Nodes by region ---------- */

function NodesView({ status, model, compact }: { status: Status; model: Model; compact: boolean }) {
  const regions = useMemo(() => {
    const m = new Map<string, Status["nodes"]>();
    for (const n of status.nodes) {
      const code = regionOf(n.name);
      m.set(code, [...(m.get(code) ?? []), n]);
    }
    return [...m].sort((a, b) => (a[0] ? 0 : 1) - (b[0] ? 0 : 1) || b[1].length - a[1].length);
  }, [status.nodes]);
  if (!status.nodes.length)
    return <div className="py-10 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("暂无节点，请先导入订阅")}</div>;
  return (
    <section className={`grid min-w-0 gap-3 ${compact ? "grid-cols-1" : "grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3"}`}>
      {regions.map(([code, nodes]) => {
        const ok = nodes.filter((n) => (model.ms(n.name) ?? 0) > 0).length;
        return (
          <div key={code || "other"} className="flex min-w-0 flex-col rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)]">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--u5-hairline)] px-4 py-2.5">
              <span className="flex items-baseline gap-1.5 text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">
                {code && <span className="px-code">{code}</span>}
                {code ? regionLabel(code) : tr("未识别地区")}
              </span>
              <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("{0} / {1} 可用", ok, nodes.length)}</span>
            </div>
            <div className="divide-y divide-[var(--u5-hairline)]">
              {nodes.map((n) => (
                <div key={n.name} className="flex items-center justify-between gap-2 px-4 py-2 text-[length:var(--u5-fs-sm)]">
                  <span className="flex min-w-0 text-[var(--u5-ink)]">
                    <NodeName name={n.name} />
                  </span>
                  <LatencyText name={n.name} ms={model.ms(n.name)} />
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

/* ---------- Takeover list and subscriptions, folded like the original's Autopilot bar ---------- */

function ManageStrip({
  status,
  scope,
  stats,
  refresh,
  onSelectClient,
  devices,
  compact,
}: {
  status: Status;
  scope: NetworkScope;
  stats: Stats | null;
  refresh: () => Promise<unknown>;
  onSelectClient: (id: string) => void;
  devices: number;
  compact: boolean;
}) {
  const clients = useTelemetrySlice(selectClients);
  const [open, setOpen] = useState<"devices" | "sources" | null>(null);
  const macs = scope.redirect_scope === "devices" ? (scope.devices ?? []) : [];
  const names = macs
    .map((m) => deviceName(clients.find((c) => c.mac.toLowerCase() === m.toLowerCase())) || m.toUpperCase())
    .join("、");
  const nodeCount = status.sources.reduce((s, x) => s + x.node_count, 0);
  const item = (key: "devices" | "sources", icon: ReactNode, title: string, summary: ReactNode, extra?: ReactNode) => (
    <button
      type="button"
      aria-expanded={open === key}
      onClick={() => setOpen(open === key ? null : key)}
      className="flex min-h-8 min-w-0 items-center gap-2 text-left"
    >
      {icon}
      <span className="shrink-0 whitespace-nowrap text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{title}</span>
      <span className="shrink-0 whitespace-nowrap text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{summary}</span>
      {extra}
      <IconChevronDown size={14} className={`ml-0.5 shrink-0 text-[var(--u5-ink-3)] transition-transform ${open === key ? "rotate-180" : ""}`} />
    </button>
  );
  return (
    <div className={`border border-[var(--u5-hairline)] bg-[var(--u5-surface)] ${compact ? "u5-m-card px-4 py-1.5" : "rounded-[var(--u5-r-ctrl)] px-3.5 py-1"}`}>
      <div className={`flex min-w-0 ${compact ? "flex-col divide-y divide-[var(--u5-hairline)]" : "flex-wrap items-center gap-x-6 gap-y-1"}`}>
        {item(
          "devices",
          <IconLaptop size={15} className={devices < 0 ? "shrink-0 text-[var(--u5-warn)]" : devices ? "shrink-0 text-[var(--u5-ok)]" : "shrink-0 text-[var(--u5-ink-3)]"} />,
          tr("接管设备"),
          devices < 0 ? <span className="text-[var(--u5-warn)]">{tr("全家都走代理")}</span> : devices ? tr("{0} 台", devices) : tr("未接管"),
          names && <span className="min-w-0 truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{names}</span>,
        )}
        {item(
          "sources",
          <IconLayers size={15} className="shrink-0 text-[var(--u5-ink-3)]" />,
          tr("订阅"),
          tr("{0} 份 · {1} 个节点", status.sources.length, nodeCount),
        )}
      </div>
      {open && (
        <div className="mb-2.5 mt-1 border-t border-[var(--u5-hairline)] pt-3">
          {open === "devices" ? (
            <ProxyDevices bare scope={scope} stats={stats} refresh={refresh} onSelectClient={onSelectClient} />
          ) : (
            <ProxySources bare status={status} devices={devices} refresh={refresh} />
          )}
        </div>
      )}
    </div>
  );
}
