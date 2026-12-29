import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { tr } from "../../i18n";
import { zte, errText } from "../../engine/zteApi";
import { LiveRefresh, pollVisible } from "../../engine/visiblePolling";
import { classifyAppCategory } from "../../engine/appCategory";
import { useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { DeviceIcon } from "../../components/DeviceIcon";
import { ToggleSwitch } from "../../components/ui/Primitives";
import { DomainBrandIcon } from "../../components/v5/DomainBrandIcon";
import {
  IconCloud,
  IconCode,
  IconCpu,
  IconFilm,
  IconGamepad,
  IconHome,
  IconLaptop,
  IconLayers,
  IconMessages,
  IconSearch,
  IconServer,
} from "../../components/v5/KubaiIcons";
import {
  CapsuleSeg,
  ConfirmDialog,
  DualAreaChart,
  OutlineSeg,
  fmtMbps,
  rateSpanLabel,
} from "../../components/v5/ConsolePrimitives";
import { fmtBytes, fmtCount } from "../../lib/format";
import { proxyLatencyClass } from "../../lib/signalTone";
import { Banner } from "../zte/ui";
import { post, proxyApiBase, safe, type Stats, type StatsWindow } from "./api";
import type { NetworkScope, ProxyTabProps } from "./shared";
import { MODES, ModePicker, scopeEffect, type Mode } from "./ModePicker";
import { selectionPath } from "./PolicyGroupIcon";
import { ExitRegions, NodeName, regionLabel, regionOf, type RegionRow } from "./Regions";

type RankTab = "domains" | "rules" | "proxies" | "clients";
interface RankRow {
  key: string;
  label: string;
  egress: string; // node name, region label or ""
  proxy: boolean;
  up: number;
  down: number;
  n: number;
  clientId?: string;
}

const WINDOWS: { id: StatsWindow; label: string }[] = [
  { id: "1h", label: "1H" },
  { id: "6h", label: "6H" },
  { id: "24h", label: "24H" },
  { id: "7d", label: tr("7 天") },
  { id: "30d", label: tr("30 天") },
  { id: "90d", label: tr("90 天") },
];
const SHORT_RANK: Record<RankTab, string> = { domains: tr("域名"), rules: tr("规则"), proxies: tr("节点"), clients: tr("终端") };
const isDirect = (name: string) => /^DIRECT$/i.test(name.trim());

function scopeCount(scope: NetworkScope) {
  const n = scope.devices?.length ?? 0;
  if (scope.redirect_scope === "lan") return tr("全部设备");
  if (scope.redirect_scope === "devices" && n) return tr("{0} 台", n);
  return tr("未接管");
}

const CATEGORY_ICONS: Record<string, ComponentType<{ size?: number; className?: string }>> = {
  ai: IconCpu,
  streaming: IconFilm,
  dev: IconCode,
  apple: IconLaptop,
  social: IconMessages,
  cloud: IconCloud,
  smart: IconHome,
  gaming: IconGamepad,
  homelab: IconServer,
};

function fmtPeak(mbps: number) {
  return mbps < 0 ? "—" : fmtMbps(mbps);
}
function clock(at: number) {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function fmtLatency(ms: number | null | undefined, direct = false) {
  if (ms != null && ms < 0) return tr("超时");
  if (ms == null || ms === 0) return direct ? tr("直连") : "—";
  return `${Math.round(ms)} ms`;
}
function latencyTone(ms: number | null | undefined, direct = false) {
  if (ms != null && ms < 0) return "text-[var(--u5-bad)]";
  if (ms == null || ms === 0) return direct ? "text-[var(--u5-ok)]" : "text-[var(--u5-ink-3)]";
  return proxyLatencyClass(ms);
}

/** GET stats for the chosen window every 30 s. A window seen before shows at once. */
function useStats(win: StatsWindow) {
  const live = useContext(LiveRefresh);
  const cache = useRef(new Map<StatsWindow, Stats>());
  const [state, setState] = useState<{ data: Stats | null; failed: boolean; error: string }>({ data: null, failed: false, error: "" });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const cached = cache.current.get(win);
    setState((prev) => ({ data: cached ?? prev.data, failed: false, error: "" }));
    let active = true;
    let seq = 0;
    let ctrl: AbortController | undefined;
    const stop = pollVisible(
      async () => {
        const mine = ++seq;
        ctrl?.abort();
        const c = new AbortController();
        ctrl = c;
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          c.abort();
        }, 20000);
        try {
          const s = await zte<Stats>(proxyApiBase() + "stats?window=" + win, "GET", undefined, c.signal);
          if (!active || mine !== seq) return;
          cache.current.set(win, s);
          setState({ data: s, failed: false, error: "" });
        } catch (err) {
          if (!active || mine !== seq) return;
          if (c.signal.aborted && !timedOut) return;
          setState((prev) => ({
            data: cache.current.get(win) ?? prev.data,
            failed: true,
            error: timedOut ? tr("请求超时") : errText(err),
          }));
        } finally {
          clearTimeout(timer);
        }
      },
      () => {
        seq++;
        ctrl?.abort();
      },
      30000,
      live,
    );
    return () => {
      active = false;
      seq++;
      stop();
    };
  }, [win, live, reload]);
  const retry = useCallback(() => setReload((n) => n + 1), []);
  return { ...state, retry };
}


function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-[3px]">
      <span className="shrink-0 text-[var(--u5-ink-2)]">{label}</span>
      <span className="u5-mono flex min-w-0 justify-end text-right font-medium text-[var(--u5-ink)]">{children}</span>
    </div>
  );
}

export function ProxyOverviewTab({
  status,
  metrics,
  statusError,
  metricsError,
  scope,
  refresh,
  onSelectTab,
  onSelectClient,
  version,
  compact,
}: ProxyTabProps & { version?: string; compact: boolean }) {
  const [win, setWin] = useState<StatsWindow>("24h");
  const stats = useStats(win);
  const [rankTab, setRankTab] = useState<RankTab>("domains");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState("");
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [notice, setNotice] = useState<{ tone: "ok" | "bad" | "warn"; text: string } | null>(null);
  const [confirmToggle, setConfirmToggle] = useState(false);
  const clients = useTelemetrySlice((s: TelemetryState) => s.snap.clients);

  const data = stats.data;
  const shownWin = data?.window ?? win;
  const refreshing = shownWin !== win;
  const winLabel = WINDOWS.find((w) => w.id === shownWin)?.label ?? shownWin;
  const total = data ? data.up + data.down : 0;

  async function act(key: string, run: () => Promise<unknown>, done?: string) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(key);
    setNotice(null);
    try {
      const warn = await run();
      await refresh();
      if (!mountedRef.current) return true;
      if (typeof warn === "string" && warn) setNotice({ tone: "warn", text: warn });
      else if (done) setNotice({ tone: "ok", text: done });
      return true;
    } catch (err) {
      if (mountedRef.current) setNotice({ tone: "bad", text: errText(err) || tr("操作未完成，请稍后重试") });
      return false;
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy("");
    }
  }

  // ---- live rate: the stats record (15 s steps, up to an hour), else the last 5 minutes of metrics
  const rate = useMemo(() => {
    const r = data?.rate ?? [];
    if (r.length >= 4) return { points: r, step: 15000, span: rateSpanLabel(r) || tr("近 1 小时"), start: clock(r[0].at) };
    const h = metrics?.history ?? [];
    return { points: h, step: 2000, span: tr("近 5 分钟"), start: clock(Date.now() - h.length * 2000) };
  }, [data?.rate, metrics?.history]);
  const upSeries = useMemo(() => rate.points.map((p) => (p.up * 8) / 1e6), [rate.points]);
  const downSeries = useMemo(() => rate.points.map((p) => (p.down * 8) / 1e6), [rate.points]);
  const peakUp = upSeries.length ? Math.max(0, ...upSeries) : -1;
  const peakDown = downSeries.length ? Math.max(0, ...downSeries) : -1;
  const lastLive = metrics?.history.at(-1);
  const liveMbps = lastLive ? ((lastLive.up + lastLive.down) * 8) / 1e6 : undefined;

  // ---- totals through the plugin: proxy vs DIRECT
  const split = useMemo(() => {
    if (!data) return null;
    let proxy = 0,
      direct = 0;
    for (const n of data.nodes) {
      if (isDirect(n.name)) direct += n.up + n.down;
      else proxy += n.up + n.down;
    }
    return { proxy, direct };
  }, [data]);
  const proxyPct = split && split.proxy + split.direct > 0 ? (split.proxy / (split.proxy + split.direct)) * 100 : null;

  // ---- regions guessed from exit node names
  const regions = useMemo(() => {
    const map = new Map<string, RegionRow>();
    const direct: RegionRow = { code: "DIRECT", bytes: 0, n: 0 };
    for (const n of data?.nodes ?? []) {
      if (isDirect(n.name)) {
        direct.bytes += n.up + n.down;
        direct.n += n.n;
        continue;
      }
      const code = regionOf(n.name);
      const row = map.get(code) ?? { code, bytes: 0, n: 0 };
      row.bytes += n.up + n.down;
      row.n += n.n;
      map.set(code, row);
    }
    return { rows: [...map.values()].sort((a, b) => b.bytes - a.bytes), direct };
  }, [data]);

  // ---- app categories, from the host list
  const categories = useMemo(() => {
    const map = new Map<string, { id: string; label: string; bytes: number }>();
    for (const h of data?.hosts ?? []) {
      const c = classifyAppCategory(h.h);
      const row = map.get(c.id) ?? { id: c.id, label: c.label, bytes: 0 };
      row.bytes += h.up + h.down;
      map.set(c.id, row);
    }
    return [...map.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 6);
  }, [data]);

  // ---- core nodes and their latency
  const coreNodes = useMemo(() => {
    const ms = (name: string, fallback: number | null) => metrics?.latencies[name] ?? fallback;
    const rank = (v: number | null) => (v == null || v === 0 ? 1e9 : v < 0 ? 2e9 : v);
    return status.nodes
      .map((n) => ({ name: n.name, ms: ms(n.name, n.latency) }))
      .sort((a, b) => rank(a.ms) - rank(b.ms))
      .slice(0, 6);
  }, [status.nodes, metrics?.latencies]);
  const testGroups = status.groups.filter((g) => g.type === "url-test" || g.type === "fallback");
  const retest = () =>
    act(
      "delay",
      async () => {
        const jobs = testGroups.length
          ? testGroups.map((g) => () => post("groups/test", { group: g.name }))
          : coreNodes.map((n) => () => post("nodes/probe", { name: n.name }));
        if (!jobs.length) return;
        let failed = 0;
        for (const job of jobs) await job().catch(() => failed++);
        if (failed === jobs.length) throw new Error(tr("测速未完成，请检查节点后重试"));
        if (failed) return tr("{0} 项测速失败", failed);
      },
      tr("延迟测速已完成"),
    );

  // ---- ranking
  const clientByIp = useMemo(() => new Map(clients.map((c) => [c.ip, c])), [clients]);
  const rankRows = useMemo((): RankRow[] => {
    if (!data) return [];
    if (rankTab === "domains")
      return data.hosts.map((h) => ({ key: h.h, label: h.h, egress: h.node, proxy: !isDirect(h.node), up: h.up, down: h.down, n: h.n }));
    if (rankTab === "rules") {
      // A rule's exit comes from the hosts it matched; several exits show the largest one.
      const exits = new Map<string, Map<string, number>>();
      for (const h of data.hosts) {
        const m = exits.get(h.rule) ?? new Map<string, number>();
        m.set(h.node, (m.get(h.node) ?? 0) + h.up + h.down);
        exits.set(h.rule, m);
      }
      return data.rules.map((r) => {
        const m = [...(exits.get(r.name) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1]);
        const node = m[0]?.[0] ?? "";
        return { key: r.name, label: r.name, egress: node, proxy: !!node && !isDirect(node), up: r.up, down: r.down, n: r.n };
      });
    }
    if (rankTab === "proxies")
      return data.nodes.map((n) => {
        const code = regionOf(n.name);
        return {
          key: n.name,
          label: n.name,
          egress: isDirect(n.name) ? "" : code ? regionLabel(code) : "",
          proxy: !isDirect(n.name),
          up: n.up,
          down: n.down,
          n: n.n,
        };
      });
    return data.clients.map((c) => {
      const dev = clientByIp.get(c.ip);
      return { key: c.ip, label: dev?.alias || dev?.name || c.ip, egress: "", proxy: true, up: c.up, down: c.down, n: c.n, clientId: dev?.id };
    });
  }, [data, rankTab, clientByIp]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = [...rankRows].sort((a, b) => b.up + b.down - a.up - a.down);
    return q ? rows.filter((r) => `${r.label} ${r.key} ${r.egress}`.toLowerCase().includes(q)) : rows;
  }, [rankRows, query]);
  const pageRows = expanded ? filtered : filtered.slice(0, compact ? 8 : 12);

  const mode = (["rule", "global", "direct"].includes(status.mode) ? status.mode : "rule") as Mode;
  const changeMode = (next: Mode) => act("mode", () => post("mode", { mode: next }), tr("已切换为{0}", MODES[next].name));
  const canEnable = status.enabled || status.nodes.length > 0 || status.mode === "direct";
  const activeExit = status.active_exit
    ? (selectionPath(status.active_exit, status.groups).at(-1) ?? status.active_exit)
    : "";
  const activeDirect = !!activeExit && isDirect(activeExit);
  const activeMs = activeExit
    ? (metrics?.latencies[activeExit] ?? status.nodes.find((n) => n.name === activeExit)?.latency)
    : undefined;

  if (!status.sources.length) return <NoSources compact={compact} onSelectTab={onSelectTab} />;

  const pollError = statusError || metricsError;
  const notices = (
    <>
      {notice && <Banner tone={notice.tone}>{notice.text}</Banner>}
      {pollError && (
        <Banner tone="warn">
          {statusError ? tr("代理状态刷新失败：{0}", statusError) : tr("实时数据暂不可用：{0}", metricsError!)}{" "}
          <button type="button" className="underline" onClick={() => void refresh()}>
            {tr("重试")}
          </button>
        </Banner>
      )}
      {stats.failed && (
        <Banner tone="warn">
          {stats.error ? tr("该时段统计暂不可用：{0}", stats.error) : tr("该时段统计暂不可用")}{" "}
          <button type="button" className="underline" onClick={stats.retry}>
            {tr("重试")}
          </button>
        </Banner>
      )}
    </>
  );

  const toggleDialog = (
    <ConfirmDialog
      open={confirmToggle}
      title={status.enabled ? tr("暂停代理分流？") : tr("启用代理分流？")}
      description={
        <>
          {status.enabled ? tr("暂停后，接管的设备全部直连。") : tr("启用后，接管的设备按当前模式分流。")}{" "}
          {scopeEffect(scope)}
        </>
      }
      confirmLabel={status.enabled ? tr("暂停") : tr("启用")}
      danger={status.enabled}
      busy={busy === "toggle"}
      onCancel={() => {
        if (busy !== "toggle") setConfirmToggle(false);
      }}
      onConfirm={() => {
        const next = !status.enabled;
        void act("toggle", () => post("toggle", { enabled: next }), next ? tr("已启用代理分流") : tr("已暂停代理分流")).finally(() => {
          if (mountedRef.current) setConfirmToggle(false);
        });
      }}
    />
  );

  const windowSwitch = (
    <CapsuleSeg ariaLabel={tr("统计时段")} value={win} onChange={(w) => { setWin(w); setExpanded(false); }} options={WINDOWS} />
  );
  const statsEmpty = (
    <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
      {stats.failed ? tr("该时段统计暂不可用") : tr("正在加载…")}
    </span>
  );

  const chart = (height: number) => (
    <>
      <div className="[&>div>div:nth-child(2)]:hidden">
        <DualAreaChart downSeries={downSeries} upSeries={upSeries} xLabels={[]} height={height} live={{ endAt: Date.now(), stepMs: rate.step }} />
      </div>
      <div className="u5-mono flex items-center justify-between text-[length:var(--u5-fs-xs)] leading-none text-[var(--u5-ink-3)]">
        <span>{rate.points.length ? rate.start : ""}</span>
        <span>{tr("现在")}</span>
      </div>
    </>
  );
  const peak = (
    <span className="u5-mono inline-flex flex-wrap items-center gap-1.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]">
      <span className="text-[var(--u5-ink-3)]">{tr("峰值")}</span>
      <span className="text-[var(--rate-up)]">↑ {fmtPeak(peakUp)}</span>
      <span className="text-[var(--u5-ink-3)]">/</span>
      <span className="text-[var(--rate-down)]">↓ {fmtPeak(peakDown)}</span>
    </span>
  );

  const regionsBlock = (sub?: ReactNode) =>
    data ? (
      <ExitRegions
        rows={regions.rows}
        direct={regions.direct}
        total={total}
        busy={refreshing}
        headerAction={compact ? undefined : windowSwitch}
        subHeader={sub}
      />
    ) : (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("出口地区")}</span>
          {!compact && windowSwitch}
        </div>
        {sub}
        <div className="flex h-[160px] items-center justify-center">{statsEmpty}</div>
      </div>
    );

  const splitTiles = (
    <div aria-busy={refreshing} className="u5-swap grid grid-cols-2 gap-2">
      {[
        { label: tr("代理"), value: split?.proxy, color: "var(--u5-blue)" },
        { label: tr("直连"), value: split?.direct, color: "var(--u5-ok)" },
      ].map((t) => (
        <div key={t.label} className="flex items-center justify-between gap-2 rounded-[var(--u5-r-sm)] bg-[var(--u5-subtle)] px-3 py-2">
          <span className="inline-flex items-center gap-1.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: t.color }} />
            {t.label}
          </span>
          <span className="u5-mono text-[length:var(--u5-fs-sm)] font-semibold" style={{ color: t.color }}>
            {t.value == null ? "—" : fmtBytes(t.value)}
          </span>
        </div>
      ))}
    </div>
  );

  const rankName = (r: RankRow) =>
    rankTab === "domains" ? (
      <span className="flex min-w-0 items-center gap-2" title={safe(r.label)}>
        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
          <DomainBrandIcon host={r.label} isProxy={r.proxy} size={15} />
        </span>
        <span className="truncate">{safe(r.label)}</span>
      </span>
    ) : rankTab === "clients" ? (
      <span className="flex min-w-0 items-center gap-2" title={r.label}>
        <DeviceIcon ip={r.key} name={r.label} size={20} />
        <span className="truncate font-sans">{r.label}</span>
      </span>
    ) : rankTab === "proxies" ? (
      isDirect(r.label) ? (
        <span className="truncate">DIRECT</span>
      ) : (
        <NodeName name={r.label} className="max-w-full" />
      )
    ) : (
      <span className="block truncate" title={safe(r.label)}>{safe(r.label)}</span>
    );
  const egressBadge = (r: RankRow) =>
    rankTab === "clients" ? null : !r.egress && !isDirect(r.label) && rankTab !== "proxies" ? (
      <span className="text-[var(--u5-ink-3)]">—</span>
    ) : (
      <span
        className={`u5-badge max-w-full ${r.proxy ? "bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]" : "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]"}`}
      >
        {rankTab === "proxies" ? (
          <span className="truncate">{r.proxy ? r.egress || tr("代理") : tr("直连")}</span>
        ) : isDirect(r.egress) ? (
          "DIRECT"
        ) : (
          <NodeName name={r.egress} className="max-w-full" />
        )}
      </span>
    );
  const moreButton = filtered.length > pageRows.length || expanded ? (
    <div className="flex justify-center">
      <button type="button" onClick={() => setExpanded((v) => !v)} className="u5-btn u5-btn-ghost text-[var(--u5-blue)]">
        {expanded ? tr("收起") : tr("展开更多")}
      </button>
    </div>
  ) : null;
  const rankOptions = [
    { id: "domains" as const, label: tr("热门域名") },
    { id: "rules" as const, label: tr("规则命中") },
    { id: "proxies" as const, label: tr("出口节点") },
    { id: "clients" as const, label: tr("活跃终端") },
  ];
  const pickRank = (t: RankTab) => {
    setRankTab(t);
    setQuery("");
    setExpanded(false);
  };
  const search = (
    <div className={`u5-search ${compact ? "u5-search-raised w-full" : "w-[220px]"}`}>
      <IconSearch size={13} className="shrink-0 text-[var(--u5-ink-3)]" />
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("筛选当前排行")} aria-label={tr("筛选流量排行")} />
    </div>
  );
  const emptyRank = data ? (query ? tr("没有匹配的条目") : tr("暂无当前周期排行数据")) : stats.failed ? tr("该时段统计暂不可用") : tr("正在加载…");

  // ======================= phone =======================
  if (compact)
    return (
      <div className="flex w-full flex-col gap-3.5 px-4 py-3">
        {notices}
        <section className="u5-m-card flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <span className="u5-sec-title">{tr("代理核心与分流")}</span>
              <span className={`text-[length:var(--u5-fs-xs)] font-medium ${status.enabled ? "text-[var(--u5-ok)]" : "text-[var(--u5-warn)]"}`}>
                {status.enabled ? tr("运行中") : tr("已暂停")}
              </span>
            </span>
            <ToggleSwitch
              checked={status.enabled}
              disabled={!!busy || !canEnable}
              ariaLabel={tr("代理分流总开关")}
              onChange={() => setConfirmToggle(true)}
            />
          </div>
          <div className="flex">
            <ModePicker mode={mode} scope={scope} compact disabled={!!busy} busy={busy === "mode"} onConfirm={changeMode} />
          </div>
          <div className="grid grid-cols-3 divide-x divide-[var(--u5-hairline)] rounded-[var(--u5-r-sm)] bg-[var(--u5-subtle)] py-2 text-center">
            <button type="button" onClick={() => onSelectTab("flows")} className="flex min-w-0 flex-col gap-0.5 px-1">
              <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("活跃连接")}</span>
              <span className="u5-mono text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-blue)]">{metrics?.active ?? "—"}</span>
            </button>
            <button type="button" onClick={() => onSelectTab("policy")} className="flex min-w-0 flex-col gap-0.5 px-1">
              <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("接管设备")}</span>
              <span className="text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{scopeCount(scope)}</span>
            </button>
            <div className="flex min-w-0 flex-col gap-0.5 px-1">
              <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("出口延迟")}</span>
              <span className={`u5-mono text-[length:var(--u5-fs-base)] font-semibold ${latencyTone(activeMs, activeDirect)}`}>
                {fmtLatency(activeMs, activeDirect)}
              </span>
            </div>
          </div>
        </section>

        <section className="u5-m-card flex flex-col gap-2.5 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="u5-sec-title">{tr("代理实时吞吐")}</span>
            <span className="u5-mono text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-blue)]">
              {tr("实时 {0}", liveMbps == null ? "—" : fmtMbps(liveMbps))}
            </span>
          </div>
          <div className="u5-mono flex flex-wrap items-center justify-between gap-2 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
            <span>{rate.span}</span>
            {peak}
          </div>
          {chart(108)}
        </section>

        <section className="u5-m-card flex flex-col gap-3 p-4">
          {regionsBlock(
            <>
              <OutlineSeg ariaLabel={tr("统计时段")} value={win} onChange={(w) => { setWin(w); setExpanded(false); }} options={WINDOWS} />
              {splitTiles}
            </>,
          )}
        </section>

        <section className="u5-m-card flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <OutlineSeg ariaLabel={tr("热门排行切换")} value={rankTab} onChange={pickRank} options={rankOptions.map((o) => ({ ...o, label: SHORT_RANK[o.id] }))} className="flex-1" />
            <span className="u5-mono shrink-0 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{winLabel}</span>
          </div>
          {search}
          <div aria-busy={refreshing} className="u5-swap flex flex-col gap-2.5">
            {!pageRows.length && <div className="py-6 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{emptyRank}</div>}
            {pageRows.map((r) => {
              const pct = total > 0 ? Math.min(100, ((r.up + r.down) / total) * 100) : 0;
              const Tag = r.clientId ? "button" : "div";
              return (
                <Tag
                  key={r.key}
                  {...(r.clientId ? { type: "button" as const, onClick: () => onSelectClient(r.clientId!) } : {})}
                  className="flex flex-col gap-1 text-left"
                >
                  <div className="flex items-center justify-between gap-2 text-[length:var(--u5-fs-sm)]">
                    <span className="u5-mono min-w-0 flex-1 font-medium text-[var(--u5-ink)]">{rankName(r)}</span>
                    <span className="u5-mono shrink-0 text-[var(--u5-ink-2)]">{fmtBytes(r.up + r.down)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[length:var(--u5-fs-xs)]">
                    <span className="min-w-0">{egressBadge(r)}</span>
                    <span className="u5-mono shrink-0">
                      <span className="text-[var(--rate-up)]">↑{fmtBytes(r.up)}</span>{" "}
                      <span className="text-[var(--rate-down)]">↓{fmtBytes(r.down)}</span>
                    </span>
                  </div>
                  <div className="h-[4px] w-full overflow-hidden rounded-full bg-[var(--u5-subtle)]">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${pct.toFixed(1)}%`, minWidth: r.up + r.down > 0 ? 2 : undefined, background: r.proxy ? "var(--u5-blue)" : "var(--u5-ok)" }}
                    />
                  </div>
                </Tag>
              );
            })}
          </div>
          {moreButton}
        </section>
        {toggleDialog}
      </div>
    );

  // ======================= desktop =======================
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[268px_minmax(0,1fr)] overflow-hidden bg-[var(--u5-canvas)] lg:grid-cols-[312px_minmax(0,1fr)] xl:grid-cols-[328px_minmax(0,1fr)]">
      <aside className="u5-sticky-rail u5-pane-scroll flex min-h-0 flex-col justify-start gap-3 border-r border-[var(--u5-hairline)] bg-[var(--u5-canvas)] px-4 py-4">
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{tr("代理核心与分流")}</span>
            <span className={`text-[length:var(--u5-fs-xs)] font-medium ${status.enabled ? "text-[var(--u5-ok)]" : "text-[var(--u5-warn)]"}`}>
              {status.enabled ? tr("运行中") : tr("已暂停")}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <ModePicker mode={mode} scope={scope} disabled={!!busy} busy={busy === "mode"} onConfirm={changeMode} />
            <ToggleSwitch
              checked={status.enabled}
              disabled={!!busy || !canEnable}
              ariaLabel={tr("代理分流总开关")}
              onChange={() => setConfirmToggle(true)}
            />
          </div>
          <div className="flex flex-col text-[length:var(--u5-fs-sm)]">
            <Row label={tr("插件版本")}>{version ? "v" + version : "—"}</Row>
            <Row label={tr("插件内存")}>{metrics ? fmtBytes(metrics.rss) : "—"}</Row>
            <Row label={tr("活跃连接")}>
              <button type="button" onClick={() => onSelectTab("flows")} className="text-[var(--u5-blue)] hover:underline">
                {metrics ? tr("{0} 条明细", metrics.active) : "—"}
              </button>
            </Row>
            <Row label={tr("接管设备")}>
              <button type="button" onClick={() => onSelectTab("policy")} className="font-sans hover:text-[var(--u5-blue)]">
                {scopeCount(scope)}
              </button>
            </Row>
            <Row label={tr("当前出口")}>
              <span className="flex min-w-0 items-baseline gap-1.5">
                {activeExit ? (
                  activeDirect ? (
                    <span className="truncate font-sans text-[var(--u5-ok)]">{tr("直连")}</span>
                  ) : (
                    <NodeName name={activeExit} className="font-sans" />
                  )
                ) : (
                  "—"
                )}
                {!activeDirect && activeMs != null && activeMs !== 0 && (
                  <span className={`shrink-0 ${latencyTone(activeMs)}`}>
                    {fmtLatency(activeMs)}
                  </span>
                )}
              </span>
            </Row>
            <Row label={tr("DNS 直连 / 代理 / 失败")}>
              {metrics ? (
                <>
                  {metrics.dns_direct} / {metrics.dns_proxy} /{" "}
                  <span className={metrics.dns_failures ? "pl-1 text-[var(--u5-bad)]" : "pl-1"}>{metrics.dns_failures}</span>
                </>
              ) : (
                "—"
              )}
            </Row>
          </div>
        </section>

        <section aria-busy={refreshing} className="u5-swap flex flex-col gap-2 border-t border-[var(--u5-hairline)] pt-3">
          <div className="flex items-center justify-between text-[length:var(--u5-fs-sm)]">
            <span className="font-semibold text-[var(--u5-ink)]">{tr("经插件流量 ({0})", winLabel)}</span>
            <span className="u5-mono font-medium text-[var(--u5-blue)]">
              {proxyPct == null ? "—" : tr("{0}% 代理", Math.round(proxyPct * 10) / 10)}
            </span>
          </div>
          <div className="flex h-[6px] w-full overflow-hidden rounded-full bg-[var(--u5-subtle)]">
            <div className="h-full bg-[var(--u5-blue)]" style={{ width: `${proxyPct ?? 0}%` }} />
            <div className="h-full bg-[var(--u5-ok)]" style={{ width: `${proxyPct == null ? 0 : 100 - proxyPct}%` }} />
          </div>
          <div className="flex flex-col text-[length:var(--u5-fs-sm)]">
            {[
              { label: tr("代理"), value: split?.proxy, color: "var(--u5-blue)" },
              { label: tr("直连 (DIRECT)"), value: split?.direct, color: "var(--u5-ok)" },
            ].map((t) => (
              <div key={t.label} className="flex items-center justify-between py-0.5">
                <span className="inline-flex items-center gap-1.5 text-[var(--u5-ink-2)]">
                  <span className="h-2 w-2 rounded-full" style={{ background: t.color }} />
                  {t.label}
                </span>
                <span className="u5-mono font-semibold" style={{ color: t.color }}>
                  {t.value == null ? "—" : fmtBytes(t.value)}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-1 border-t border-[var(--u5-hairline)] pt-3">
          <div className="flex items-center justify-between">
            <span className="text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-ink)]">{tr("核心节点延迟")}</span>
            <button
              type="button"
              disabled={!!busy || !coreNodes.length}
              onClick={() => void retest()}
              className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline disabled:opacity-50"
            >
              {busy === "delay" ? tr("测延迟中...") : tr("重测延迟")}
            </button>
          </div>
          <div className="flex flex-col">
            {!coreNodes.length && <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("暂无节点")}</span>}
            {coreNodes.map((n) => (
              <button
                key={n.name}
                type="button"
                onClick={() => onSelectTab("policy")}
                className="-mx-2 flex items-center justify-between gap-2 rounded-[var(--u5-r-xs)] px-2 py-1 text-left text-[length:var(--u5-fs-sm)] transition hover:bg-[var(--u5-hover)]"
              >
                <NodeName name={n.name} className="font-medium text-[var(--u5-ink)]" />
                <span className={`u5-mono shrink-0 font-medium ${latencyTone(n.ms)}`}>
                  {fmtLatency(n.ms)}
                </span>
              </button>
            ))}
          </div>
        </section>

        <section aria-busy={refreshing} className="u5-swap flex flex-col gap-1.5 border-t border-[var(--u5-hairline)] pt-3">
          <div className="text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-ink)]">{tr("应用流量 ({0})", winLabel)}</div>
          <div className="flex flex-col">
            {!categories.length && (data ? <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("暂无数据")}</span> : statsEmpty)}
            {categories.map((c) => {
              const Icon = CATEGORY_ICONS[c.id] ?? IconLayers;
              return (
                <div
                  key={c.id}
                  className="-mx-1.5 flex items-center justify-between gap-2 rounded-[var(--u5-r-sm)] px-1.5 py-1 text-[length:var(--u5-fs-sm)] transition-colors hover:bg-[var(--u5-hover)]"
                >
                  <span className="flex min-w-0 items-center gap-2 font-medium text-[var(--u5-ink)]">
                    <Icon size={16} className="shrink-0 text-[var(--u5-ink-2)]" />
                    <span className="truncate">{c.label}</span>
                  </span>
                  <span className="u5-mono shrink-0 text-[var(--u5-ink-2)]">{fmtBytes(c.bytes)}</span>
                </div>
              );
            })}
          </div>
        </section>
      </aside>

      <main className="u5-pane-scroll flex min-h-0 min-w-0 flex-col gap-6 bg-[var(--u5-canvas)] px-4 py-6 lg:px-8">
        {notices}
        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("代理实时吞吐")}</span>
              <span className="u5-badge u5-mono bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">{rate.span}</span>
              <span className="u5-mono text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)]">
                {tr("实时 {0}", liveMbps == null ? "—" : fmtMbps(liveMbps))}
              </span>
            </div>
            {peak}
          </div>
          {chart(164)}
        </section>

        <section className="flex flex-col gap-4 border-t border-[var(--u5-hairline)] pt-5">{regionsBlock()}</section>

        <section className="flex flex-col gap-3 border-t border-[var(--u5-hairline)] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CapsuleSeg ariaLabel={tr("热门排行切换")} className="[&>button]:!px-3.5" value={rankTab} onChange={pickRank} options={rankOptions} />
            {search}
          </div>
          <div aria-busy={refreshing} className="u5-swap overflow-x-auto">
            <table className="u5-table u5-ranks w-full min-w-[640px] table-fixed">
              <colgroup>
                <col />
                {rankTab !== "clients" && <col className="w-[20%] xl:w-[18%]" />}
                <col className="w-[12%] xl:w-[14%]" />
                <col className="w-[150px] xl:w-[164px]" />
                <col className="w-[58px] xl:w-[68px]" />
                <col className="w-[82px] xl:w-[90px]" />
              </colgroup>
              <thead>
                <tr>
                  <th>
                    {rankTab === "domains"
                      ? tr("目标域名")
                      : rankTab === "rules"
                        ? tr("命中规则")
                        : rankTab === "proxies"
                          ? tr("出口节点")
                          : tr("局域网终端")}
                  </th>
                  {rankTab !== "clients" && <th>{rankTab === "proxies" ? tr("出口地区") : tr("出口")}</th>}
                  <th>{tr("流量占比")}</th>
                  <th className="text-right">{tr("上传 / 下载")}</th>
                  <th className="text-right">{tr("连接")}</th>
                  <th className="text-right">{tr("{0} 累计", winLabel)}</th>
                </tr>
              </thead>
              <tbody>
                {!pageRows.length ? (
                  <tr>
                    <td colSpan={rankTab === "clients" ? 5 : 6} className="py-8 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                      {emptyRank}
                    </td>
                  </tr>
                ) : (
                  pageRows.map((r) => {
                    const bytes = r.up + r.down;
                    const pct = total > 0 ? Math.min(100, (bytes / total) * 100) : 0;
                    return (
                      <tr
                        key={r.key}
                        tabIndex={r.clientId ? 0 : undefined}
                        className={r.clientId ? "cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--u5-blue)]" : undefined}
                        onClick={r.clientId ? () => onSelectClient(r.clientId!) : undefined}
                        onKeyDown={
                          r.clientId
                            ? (e) => {
                                if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                                  e.preventDefault();
                                  onSelectClient(r.clientId!);
                                }
                              }
                            : undefined
                        }
                      >
                        <td className="u5-mono truncate font-medium text-[var(--u5-ink)]">{rankName(r)}</td>
                        {rankTab !== "clients" && <td className="text-[length:var(--u5-fs-sm)]">{egressBadge(r)}</td>}
                        <td>
                          <div className="h-[5px] w-full overflow-hidden rounded-full bg-[var(--u5-subtle)]">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${pct.toFixed(1)}%`, minWidth: bytes > 0 ? 2 : undefined, background: r.proxy ? "var(--u5-blue)" : "var(--u5-ok)" }}
                            />
                          </div>
                        </td>
                        <td className="u5-mono whitespace-nowrap text-right text-[length:var(--u5-fs-sm)]">
                          <span className="text-[var(--rate-up)]">↑{fmtBytes(r.up)}</span>{" "}
                          <span className="text-[var(--rate-down)]">↓{fmtBytes(r.down)}</span>
                        </td>
                        <td className="u5-mono text-right text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{r.n > 0 ? fmtCount(r.n) : "-"}</td>
                        <td className="u5-mono text-right font-semibold text-[var(--u5-ink)]">{fmtBytes(bytes)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {data && data.more > 0 && rankTab === "domains" && expanded && (
            <p className="text-center text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("另有 {0} 个域名未列出", data.more)}</p>
          )}
          {moreButton}
        </section>
      </main>
      {toggleDialog}
    </div>
  );
}

function NoSources({ compact, onSelectTab }: { compact: boolean; onSelectTab: (tab: string) => void }) {
  return (
    <div className={compact ? "px-4 py-3" : "p-6 lg:p-8"}>
      <div className="px-console">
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
              <circle key={x + "-" + y} cx={x} cy={y} r="6" fill="var(--u5-canvas)" />
            ))}
          </svg>
          <h2>{tr("还没有订阅")}</h2>
          <p>{tr("导入订阅后才有出口节点，流量去向和排行会显示在这里。")}</p>
          <button type="button" className="u5-btn u5-btn-primary" onClick={() => onSelectTab("policy")}>
            {tr("去分流策略添加订阅")}
          </button>
        </div>
      </div>
    </div>
  );
}

