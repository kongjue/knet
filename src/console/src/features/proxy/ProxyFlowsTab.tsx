import { useEffect, useMemo, useRef, useState } from "react";
import { tr } from "../../i18n";
import { errText } from "../../engine/zteApi";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { DeviceIcon } from "../../components/DeviceIcon";
import { DomainBrandIcon } from "../../components/v5/DomainBrandIcon";
import { IconChevronRight, IconCircleX, IconPause, IconPlay, IconSearch, IconSliders } from "../../components/v5/KubaiIcons";
import { CapsuleSeg, CenteredModal, ModalHeader, ConsoleSelect } from "../../components/v5/ConsolePrimitives";
import { useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import type { ClientDevice } from "../../types/network";
import { bytes, post, safe, type Flow } from "./api";
import type { ProxyTabProps } from "./shared";
import { NodeName, cleanPolicyGroupName, isDirectTarget, ruleLabel } from "./PolicyGroupIcon";
import { deviceName } from "./ProxyDevices";
import "./policy.css";

type Route = "all" | "proxy" | "direct" | "block";
const selectClients = (s: TelemetryState) => s.snap.clients;

const routeOf = (f: Flow): Exclude<Route, "all"> =>
  /^REJECT/i.test(f.node) ? "block" : isDirectTarget(f.node) ? "direct" : "proxy";

const target = (f: Flow) => {
  const host = safe(f.host);
  return f.port ? (host.includes(":") && !host.startsWith("[") ? `[${host}]` : host) + ":" + f.port : host;
};

function age(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return "—";
  const s = Math.floor(sec);
  if (s < 60) return tr("{0} 秒", s);
  if (s < 3600) return tr("{0} 分", Math.floor(s / 60));
  if (s < 86400) return tr("{0} 时 {1} 分", Math.floor(s / 3600), Math.floor((s % 3600) / 60));
  return tr("{0} 天", Math.floor(s / 86400));
}

const rate = (n: number | undefined) => (n == null ? "—" : bytes(n) + "/s");

function badgeClass(r: Exclude<Route, "all">) {
  const base = "u5-badge inline-flex max-w-full whitespace-nowrap ";
  if (r === "proxy") return base + "bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]";
  if (r === "block") return base + "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]";
  return base + "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]";
}

function Egress({ f }: { f: Flow }) {
  const r = routeOf(f);
  return <span className={badgeClass(r)}>{r === "proxy" ? <NodeName name={f.node} /> : r === "block" ? tr("拦截") : "DIRECT"}</span>;
}

/** Rule chain "GEOSITE,proxy → PROXY → AUTO → node", group names without emoji. */
const chain = (rule: string) =>
  safe(rule)
    .split(/\s*→\s*/)
    .map((s) => cleanPolicyGroupName(s))
    .join(" → ");

export function ProxyFlowsTab({ metrics, statusError, metricsError, refresh, onSelectClient }: ProxyTabProps) {
  const compact = useCompactLayout();
  const pageSize = compact ? 80 : 120;
  const clients = useTelemetrySlice(selectClients);
  const [paused, setPaused] = useState<ProxyTabProps["metrics"]>(null);
  const [query, setQuery] = useState("");
  const [route, setRoute] = useState<Route>("all");
  const [node, setNode] = useState("all");
  const [device, setDevice] = useState("all");
  const [limit, setLimit] = useState(pageSize);
  const [selected, setSelected] = useState<Flow | null>(null);
  const [closing, setClosing] = useState<number | null>(null);
  const closingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [closed, setClosed] = useState<Set<number>>(() => new Set());
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const m = paused ?? metrics;

  useEffect(() => {
    setLimit(pageSize);
  }, [query, route, node, device, pageSize]);

  // Per-connection speed from the byte counters of two samples in a row; prune closed IDs once gone from server.
  const last = useRef<{ at: number; bytes: Map<number, [number, number]> } | null>(null);
  const [rates, setRates] = useState<Map<number, [number, number]>>(() => new Map());
  useEffect(() => {
    if (!metrics) return;
    const now = performance.now();
    const prev = last.current;
    const cur = new Map(metrics.connections.map((f) => [f.id, [f.up, f.down] as [number, number]]));
    if (prev && now - prev.at > 500) {
      const dt = (now - prev.at) / 1000;
      const next = new Map<number, [number, number]>();
      for (const [id, [up, down]] of cur) {
        const p = prev.bytes.get(id);
        if (p && up >= p[0] && down >= p[1]) next.set(id, [(up - p[0]) / dt, (down - p[1]) / dt]);
      }
      setRates(next);
    }
    last.current = { at: now, bytes: cur };
    setClosed((prevClosed) => {
      if (!prevClosed.size) return prevClosed;
      let changed = false;
      const nextClosed = new Set<number>();
      for (const id of prevClosed) {
        if (cur.has(id)) nextClosed.add(id);
        else changed = true;
      }
      return changed ? nextClosed : prevClosed;
    });
  }, [metrics]);

  const byIp = useMemo(() => new Map(clients.filter((c) => c.ip).map((c) => [c.ip, c])), [clients]);
  const flows = useMemo(() => (m?.connections ?? []).filter((f) => !closed.has(f.id)), [m, closed]);
  const counts = useMemo(() => {
    const c = { all: flows.length, proxy: 0, direct: 0, block: 0 };
    for (const f of flows) c[routeOf(f)]++;
    return c;
  }, [flows]);
  const nodes = useMemo(() => {
    const list = [...new Set(flows.filter((f) => routeOf(f) === "proxy").map((f) => f.node))];
    if (node !== "all" && !list.includes(node)) list.push(node);
    return list.sort();
  }, [flows, node]);
  const devices = useMemo(() => {
    const list = [...new Set(flows.map((f) => f.client))];
    if (device !== "all" && !list.includes(device)) list.push(device);
    return list.sort();
  }, [flows, device]);

  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      flows.filter((f) => {
        if (route !== "all" && routeOf(f) !== route) return false;
        if (node !== "all" && f.node !== node) return false;
        if (device !== "all" && f.client !== device) return false;
        if (!q) return true;
        const c = byIp.get(f.client);
        return `${f.client} ${deviceName(c)} ${f.host} ${f.node} ${f.rule}`.toLowerCase().includes(q);
      }),
    [flows, route, node, device, q, byIp],
  );
  const total = useMemo(
    () =>
      shown.reduce(
        (s, f) => {
          const r = rates.get(f.id);
          return { up: s.up + f.up, down: s.down + f.down, rup: s.rup + (r?.[0] ?? 0), rdown: s.rdown + (r?.[1] ?? 0) };
        },
        { up: 0, down: 0, rup: 0, rdown: 0 },
      ),
    [shown, rates],
  );
  const haveRates = !paused && rates.size > 0;

  async function close(f: Flow) {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(f.id);
    setError("");
    try {
      const r = await post<{ ok?: boolean }>("connections/close", { id: f.id });
      if (!mountedRef.current) return;
      if (r.ok === false) {
        setError(tr("连接已结束或无法断开"));
      } else {
        setClosed((s) => new Set(s).add(f.id));
        setSelected(null);
      }
      await refresh();
    } catch (err) {
      if (mountedRef.current) setError(tr("断开失败：{0}", errText(err)));
    } finally {
      closingRef.current = false;
      if (mountedRef.current) setClosing(null);
    }
  }

  const clientCell = (f: Flow, c: ClientDevice | undefined, small = false) => (
    <button
      type="button"
      disabled={!c}
      onClick={(e) => {
        e.stopPropagation();
        if (c) onSelectClient(c.id);
      }}
      title={c ? tr("查看设备详情") : undefined}
      className="group/dev flex min-w-0 items-center gap-2 text-left disabled:cursor-default"
    >
      <DeviceIcon kind={c?.kind} mac={c?.mac} ip={f.client} name={deviceName(c)} size={small ? 20 : 24} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-[var(--u5-ink)] group-enabled/dev:group-hover/dev:text-[var(--u5-blue)]">
          {deviceName(c) || tr("未知设备")}
        </div>
        {!small && <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{f.client}</div>}
      </div>
    </button>
  );

  const routeOptions = [
    { id: "all" as const, label: tr("全部"), n: counts.all },
    { id: "proxy" as const, label: tr("代理"), n: counts.proxy },
    { id: "direct" as const, label: tr("直连"), n: counts.direct },
    ...(counts.block ? [{ id: "block" as const, label: tr("拦截"), n: counts.block }] : []),
  ];
  const selects = (
    <>
      <ConsoleSelect
        ariaLabel={tr("出口节点")}
        className="max-sm:min-w-0 max-sm:flex-1"
        value={node}
        onChange={setNode}
        options={[{ value: "all", label: tr("全部出口") }, ...nodes.map((n) => ({ value: n, label: cleanPolicyGroupName(n) }))]}
      />
      <ConsoleSelect
        ariaLabel={tr("设备")}
        className="max-sm:min-w-0 max-sm:flex-1"
        value={device}
        onChange={setDevice}
        options={[
          { value: "all", label: tr("全部设备") },
          ...devices.map((ip) => ({
            value: ip,
            label: deviceName(byIp.get(ip)) || ip,
            icon: <DeviceIcon ip={ip} name={deviceName(byIp.get(ip))} size={16} />,
          })),
        ]}
      />
    </>
  );
  const search = (
    <div className={`u5-search ${compact ? "u5-search-raised min-w-0 flex-1" : "w-[252px]"}`}>
      <IconSearch size={compact ? 15 : 14} className="shrink-0 text-[var(--u5-ink-3)]" />
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={tr("搜索域名 / 终端 / 出口节点")}
        aria-label={tr("搜索实时连接")}
      />
    </div>
  );
  const pauseButton = (
    <button
      type="button"
      className={`u5-btn u5-btn-secondary shrink-0 ${paused ? "!border-[var(--u5-blue)] !text-[var(--u5-blue)]" : ""}`}
      aria-pressed={!!paused}
      disabled={!metrics && !paused}
      onClick={() => setPaused(paused ? null : metrics)}
    >
      {paused ? <IconPlay size={12} /> : <IconPause size={12} />}
      <span>{paused ? tr("继续刷新") : tr("暂停刷新")}</span>
    </button>
  );
  const summary = (
    <div className="u5-mono flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
      <span>{tr("{0} 条连接", shown.length)}</span>
      <span>
        <span className="text-[var(--rate-up)]">↑ {haveRates ? rate(total.rup) : "—"}</span>
        <span className="ml-2 text-[var(--rate-down)]">↓ {haveRates ? rate(total.rdown) : "—"}</span>
      </span>
      <span className="text-[var(--u5-ink-3)]">
        {tr("累计")} ↑ {bytes(total.up)} ↓ {bytes(total.down)}
      </span>
    </div>
  );
  const filtered = node !== "all" || device !== "all";

  const toolbar = compact ? (
    <div className="flex flex-col gap-2.5">
      <div className="grid border-b border-[var(--u5-hairline)]" style={{ gridTemplateColumns: `repeat(${routeOptions.length}, minmax(0, 1fr))` }} role="tablist" aria-label={tr("连接路由筛选")}>
        {routeOptions.map((o) => (
          <button
            key={o.id}
            type="button"
            role="tab"
            aria-selected={route === o.id}
            onClick={() => setRoute(o.id)}
            className={`-mb-px border-b-2 py-2 text-center text-[length:var(--u5-fs-sm)] font-medium transition ${
              route === o.id ? "border-[var(--u5-blue)] text-[var(--u5-blue)]" : "border-transparent text-[var(--u5-ink-2)]"
            }`}
          >
            {o.label} {o.n}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        {search}
        <button
          type="button"
          className={`u5-btn u5-btn-secondary u5-btn-icon shrink-0 ${more || filtered ? "!border-[var(--u5-blue)] !text-[var(--u5-blue)]" : ""}`}
          aria-expanded={more}
          aria-label={tr("更多筛选")}
          onClick={() => setMore(!more)}
        >
          <IconSliders size={15} />
        </button>
      </div>
      {more && (
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">{selects}</div>
          <div className="flex items-center justify-between gap-2">
            {summary}
            {pauseButton}
          </div>
        </div>
      )}
      {!more && paused && <div className="flex justify-end">{pauseButton}</div>}
    </div>
  ) : (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <CapsuleSeg
          ariaLabel={tr("连接路由筛选")}
          className="max-w-full"
          value={route}
          onChange={setRoute}
          options={routeOptions.map((o) => ({ id: o.id, label: tr("{0} ({1})", o.label, o.n) }))}
        />
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
          {selects}
          {search}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {summary}
        {pauseButton}
      </div>
    </div>
  );
  const pollError = metricsError || statusError;
  const pollBanner = pollError && (
    <div role="status" className="rounded-[var(--u5-r-ctrl)] bg-[var(--u5-warn-soft)] px-3.5 py-2 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-warn)]">
      {metricsError ? tr("实时连接刷新失败：{0}", metricsError) : tr("代理状态刷新失败：{0}", statusError!)}{" "}
      <button type="button" className="underline" onClick={() => void refresh()}>
        {tr("重试")}
      </button>
    </div>
  );
  const errorBanner = error && (
    <div role="alert" className="rounded-[var(--u5-r-ctrl)] bg-[var(--u5-bad-soft)] px-3.5 py-2 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-bad)]">
      {error}
    </div>
  );

  const empty = !m ? (metricsError ? tr("实时连接暂不可用") : tr("正在读取连接…")) : flows.length ? tr("暂无匹配的活跃连接") : tr("暂无活跃连接");
  const visible = shown.slice(0, limit);
  const loadMore = shown.length > limit && (
    <div className="flex items-center justify-center pt-1">
      <button
        type="button"
        onClick={() => setLimit((n) => n + pageSize)}
        className="u5-btn u5-btn-secondary text-[var(--u5-blue)]"
      >
        {tr("已显示 {0} / {1} 条，加载更多", visible.length, shown.length)}
      </button>
    </div>
  );
  const sel = selected && (flows.find((f) => f.id === selected.id) ?? selected);
  const selGone = !!selected && !flows.some((f) => f.id === selected.id);

  return (
    <div className="px-policy mx-auto flex w-full max-w-[1440px] flex-col gap-3.5 px-3.5 py-3 lg:gap-5 lg:px-8 lg:py-6">
      {toolbar}
      {pollBanner}
      {errorBanner}
      {compact ? (
        <section className="u5-m-card flex flex-col divide-y divide-[var(--u5-hairline)] overflow-hidden">
          {shown.length === 0 ? (
            <div className="py-10 text-center text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">{empty}</div>
          ) : (
            visible.map((f) => {
              const c = byIp.get(f.client);
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setError("");
                    setSelected(f);
                  }}
                  className="flex w-full min-w-0 items-center gap-2.5 px-4 py-3 text-left active:bg-[var(--u5-hover)]"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)]">
                    <DomainBrandIcon host={f.host} isProxy={routeOf(f) === "proxy"} size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="u5-mono truncate text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-ink)]">{target(f)}</div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      <DeviceIcon kind={c?.kind} ip={f.client} name={deviceName(c)} size={14} />
                      <span className="truncate">{deviceName(c) || f.client}</span>
                      <span className="u5-mono shrink-0">{age(f.age)}</span>
                    </div>
                  </div>
                  <div className="flex min-w-0 max-w-[45%] shrink-0 flex-col items-end gap-1">
                    <Egress f={f} />
                    <span className="u5-mono whitespace-nowrap text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]">
                      {bytes(f.up + f.down)}
                    </span>
                  </div>
                  <IconChevronRight size={14} className="shrink-0 text-[var(--u5-ink-3)]" />
                </button>
              );
            })
          )}
        </section>
      ) : (
        <div className="overflow-x-auto">
          <table className="u5-table w-full min-w-[860px] table-fixed">
            <colgroup>
              <col style={{ width: "18%" }} />
              <col style={{ width: "26%" }} />
              <col style={{ width: "20%" }} />
              <col style={{ width: "14%" }} />
              <col style={{ width: "96px" }} />
              <col style={{ width: "88px" }} />
              <col style={{ width: "100px" }} />
            </colgroup>
            <thead>
              <tr>
                <th>{tr("终端##表头")}</th>
                <th>{tr("目标地址")}</th>
                <th>{tr("命中规则")}</th>
                <th>{tr("出口")}</th>
                <th className="text-right">{tr("流量")}</th>
                <th className="text-right">{tr("时长")}</th>
                <th className="text-right">{tr("操作")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[var(--u5-ink-3)]">
                    {empty}
                  </td>
                </tr>
              ) : (
                visible.map((f) => {
                  const c = byIp.get(f.client);
                  const r = rates.get(f.id);
                  return (
                    <tr
                      key={f.id}
                      tabIndex={0}
                      onClick={() => {
                        setError("");
                        setSelected(f);
                      }}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          setError("");
                          setSelected(f);
                        }
                      }}
                      className="group cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--u5-blue)]"
                    >
                      <td>{clientCell(f, c)}</td>
                      <td>
                        <div className="flex min-w-0 items-center gap-2" title={target(f)}>
                          <DomainBrandIcon host={f.host} isProxy={routeOf(f) === "proxy"} size={15} />
                          <span className="u5-mono truncate font-medium text-[var(--u5-ink)]">{target(f)}</span>
                        </div>
                      </td>
                      <td className="truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]" title={chain(f.rule)}>
                        {ruleLabel(f.rule) || "MATCH"}
                      </td>
                      <td className="overflow-hidden">
                        <Egress f={f} />
                      </td>
                      <td className="u5-mono whitespace-nowrap text-right" title={`↑ ${bytes(f.up)}  ↓ ${bytes(f.down)}`}>
                        <div>{bytes(f.up + f.down)}</div>
                        {haveRates && r && r[0] + r[1] >= 1024 && (
                          <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-blue)]">{rate(r[0] + r[1])}</div>
                        )}
                      </td>
                      <td className="u5-mono whitespace-nowrap text-right text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{age(f.age)}</td>
                      <td className="text-right">
                        <button
                          type="button"
                          disabled={closing != null || !!paused}
                          aria-label={tr("断开 {0}", target(f))}
                          title={paused ? tr("暂停时不能断开，先继续刷新") : undefined}
                          onClick={(e) => {
                            e.stopPropagation();
                            void close(f);
                          }}
                          className="whitespace-nowrap rounded-[var(--u5-r-xs)] px-2 py-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)] transition-colors group-hover:text-[var(--u5-bad)] hover:bg-[var(--u5-bad-soft)] hover:text-[var(--u5-bad)] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {closing === f.id ? tr("断开中") : tr("断开")}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
      {loadMore}
      <p className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
        {tr("只列出经过代理插件的 IPv4 TCP 连接；UDP、QUIC 和多数国内直连网站不经过插件，不在此列。")}
      </p>

      <CenteredModal open={!!sel} onClose={() => setSelected(null)} maxWidth={560} ariaLabel={tr("连接详情")}>
        {sel && (
          <>
            <ModalHeader
              title={
                <span className="flex flex-wrap items-center gap-2 whitespace-normal [overflow-wrap:anywhere]">
                  <DomainBrandIcon host={sel.host} isProxy={routeOf(sel) === "proxy"} size={16} />
                  <span>{target(sel)}</span>
                  {selGone && <span className="u5-badge bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]">{tr("连接已结束")}</span>}
                </span>
              }
              onClose={() => setSelected(null)}
            />
            <div className="flex flex-col gap-3 px-5 pb-5 text-[length:var(--u5-fs-sm)] [overflow-wrap:anywhere]">
              {errorBanner}
              <div className="u5-tile-soft p-3">{clientCell(sel, byIp.get(sel.client))}</div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="u5-tile-soft col-span-2 p-3">
                  <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("命中规则")}</div>
                  <div className="mt-1 font-medium text-[var(--u5-ink)]">{ruleLabel(sel.rule) || "MATCH"}</div>
                  {chain(sel.rule).includes("→") && (
                    <div className="u5-mono mt-1 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]">{chain(sel.rule)}</div>
                  )}
                </div>
                <div className="u5-tile-soft p-3">
                  <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("出口节点")}</div>
                  <div className="mt-1">
                    <Egress f={sel} />
                  </div>
                </div>
                <div className="u5-tile-soft p-3">
                  <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("时长")}</div>
                  <div className="u5-mono mt-1 font-medium text-[var(--u5-ink)]">{age(sel.age)}</div>
                </div>
                <div className="u5-tile-soft p-3">
                  <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("累计流量")}</div>
                  <div className="u5-mono mt-1 font-medium">
                    <span className="text-[var(--rate-up)]">↑ {bytes(sel.up)}</span> <span className="text-[var(--rate-down)]">↓ {bytes(sel.down)}</span>
                  </div>
                </div>
                <div className="u5-tile-soft p-3">
                  <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("实时速率")}</div>
                  <div className="u5-mono mt-1 font-medium">
                    {selGone ? (
                      tr("已断开")
                    ) : haveRates && rates.get(sel.id) ? (
                      <>
                        <span className="text-[var(--rate-up)]">↑ {rate(rates.get(sel.id)![0])}</span>{" "}
                        <span className="text-[var(--rate-down)]">↓ {rate(rates.get(sel.id)![1])}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </div>
                </div>
              </div>
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={selGone || closing != null || !!paused}
                  onClick={() => void close(sel)}
                  className="u5-btn u5-btn-danger disabled:cursor-not-allowed"
                >
                  <IconCircleX size={14} />
                  {closing === sel.id
                    ? tr("断开中…")
                    : selGone
                      ? tr("连接已结束")
                      : paused
                        ? tr("暂停时不能断开")
                        : tr("立即断开连接")}
                </button>
              </div>
            </div>
          </>
        )}
      </CenteredModal>
    </div>
  );
}
