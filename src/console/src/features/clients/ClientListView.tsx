import { traffic, type EnrichedClient } from "./deviceInfo";
import { tr } from "../../i18n/index.ts";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import {
  IconChevronDown as ChevronDown,
  IconChevronRight as ChevronRight,
  IconPencil,
  IconRoute,
  IconTimeMachine as TimeMachine,
  IconSearch as Search,
} from "../../components/v5/KubaiIcons";
import type { ApRadioNode, ClientDevice, NetworkSnapshot } from "../../types/network";
import { HardwareGlyph } from "../../components/HardwareGlyph";
import { deviceControlState, type ControlStatus } from "../../components/control/controlModel";
import { wifiSignalTextClass } from "../../lib/signalTone";
import { CapsuleSeg, InlineSparkline, MobileGlassHeader, OutlineSeg, SignalBars, fmtCompactRate, fmtUptimeZh } from "../../components/v5/ConsolePrimitives";
import { bandText } from "../overview/OverviewClientsSection";
import { ExitTag } from "../dualwan/ExitRules";
import type { DualWan } from "../dualwan/useDualWan";
import { isSupported, useCapabilities } from "../../engine/capabilities";

interface ClientListViewProps {
  snap: NetworkSnapshot;
  compact: boolean;
  selectedClientId: string | null;
  control: ControlStatus | null;
  managedClient: (c: ClientDevice) => boolean;
  dw: DualWan;
  notices: ReactNode;
  unnamedCount: number;
  onOpenNaming: () => void;
  onOpenExitRules: () => void;
  onOpenTimeline?: () => void;
  onSelectClient: (id: string) => void;
}

function resolveClientUplink(c: ClientDevice, apNodes: ApRadioNode[]): string | undefined {
  if (c.hostName) return c.hostName;
  if (c.portLabel && (!c.uplinkNodeId || c.uplinkNodeId === "router")) return c.portLabel;
  if (c.uplinkNodeId === "router" && c.band !== "wired") return c.wireless ? tr("经子路由") : undefined;
  if (c.uplinkLabel) return c.uplinkLabel;
  if (c.uplinkNodeId) {
    const matched = apNodes.find((a) => a.id === c.uplinkNodeId);
    if (matched?.name) return matched.name;
    if (c.uplinkNodeId === "router") return tr("主路由");
    return c.uplinkNodeId;
  }
  return undefined;
}

function shortenApName(raw?: string): string {
  if (!raw) return "";
  let s = raw.trim();
  const noParen = s.replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
  if (noParen) s = noParen;
  const stripped = s
    .replace(/(?:[\s/_-]+(?:(?:wifi|wi-fi)\s*\d+|mesh|pro|max|plus|ultra|lite|router|ap|[a-z]{1,3}\d{2,5}[a-z0-9-]*))+$/i, "")
    .trim();
  return stripped || s;
}

function buildDesktopSubtitle(c: ClientDevice, displayName: string): string {
  const norm = (v?: string) => (v ?? "").trim().toLowerCase();
  const dNorm = norm(displayName);
  const ipNorm = norm(c.ip);
  const hostRaw = (c.hostname ?? "").trim();
  const hostNorm = norm(hostRaw);
  const hostBase = hostNorm.replace(/\.(lan|local)$/i, "");
  const modelRaw = (c.model ?? "").trim();
  const modelNorm = norm(modelRaw);

  const parts: string[] = [];
  const hostValid =
    hostRaw.length > 0 &&
    hostNorm !== ipNorm &&
    hostNorm !== dNorm &&
    hostBase !== dNorm;
  if (hostValid) {
    parts.push(hostRaw);
  }

  const modelValid =
    modelRaw.length > 0 &&
    modelNorm !== ipNorm &&
    modelNorm !== dNorm &&
    !dNorm.includes(modelNorm) &&
    (!hostValid || (modelNorm !== hostNorm && !hostNorm.includes(modelNorm)));
  if (modelValid) {
    parts.push(modelRaw);
  }

  if (parts.length === 0 && c.mac && norm(c.mac) !== dNorm && norm(c.mac) !== ipNorm) {
    parts.push(c.mac);
  }
  return parts.join("  ");
}

function ClientTableRow({
  client: c,
  showSignal,
  showDualWan,
  apNodes,
  isSelected,
  isPaused,
  dw,
  onSelect,
}: {
  dw: DualWan;
  client: EnrichedClient;
  showSignal: boolean;
  showDualWan: boolean;
  apNodes: ApRadioNode[];
  isSelected: boolean;
  isPaused: boolean;
  onSelect: () => void;
}) {
  const displayName = c.alias || c.name;
  const subtitle = buildDesktopSubtitle(c, displayName);
  const uplinkText = resolveClientUplink(c, apNodes);
  const hasRx24 = typeof c.totalRxGb === "number" && Number.isFinite(c.totalRxGb);
  const hasTx24 = typeof c.totalTxGb === "number" && Number.isFinite(c.totalTxGb);
  const has24 = hasRx24 || hasTx24;
  const linkSpeed = c.linkSpeedMbps;

  return (
    <tr tabIndex={0} onClick={onSelect} onKeyDown={e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelect();
      }
    }} className={`clickable ${isSelected ? "bg-[var(--u5-selected)]" : ""}`}>
      <td>
        <div className="flex min-w-0 items-center gap-2.5">
          <HardwareGlyph kind={c.kind} model={`${c.model} ${c.name} ${c.alias || ""}`} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 font-medium text-[var(--u5-ink)]">
              <span className={`truncate ${c.online ? "" : "text-[var(--u5-ink-3)]"}`}>{displayName}</span>
              <span
                className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                  c.online ? "bg-[var(--u5-ok)]" : "bg-[var(--u5-border-strong)]"
                }`}
              />
              {isPaused && (
                <span className="u5-badge bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]">
                  {tr("已暂停")}
                </span>
              )}
            </div>
            {subtitle && (
              <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                {subtitle}
              </div>
            )}
          </div>
        </div>
      </td>
      <td>
        <div className="u5-mono font-medium text-[var(--u5-blue)]">{c.ip}</div>
        {c.fixedIp && <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("固定 IP")}</div>}
      </td>
      <td>
        <div className="truncate text-[var(--u5-ink)]">{uplinkText || "—"}</div>
        <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
          {c.band === "wired"
            ? typeof linkSpeed === "number" && linkSpeed > 0
              ? tr("有线 {0}", linkSpeed >= 1000 ? `${linkSpeed / 1000}GbE` : `${linkSpeed}M`)
              : tr("有线")
            : c.ssid
              ? `${c.ssid} ${bandText(c)}`
              : bandText(c)}
        </div>
      </td>
      {showSignal && <td className="u5-mono hidden min-[960px]:table-cell">
        {c.band === "wired" ? (
          <span className="text-[var(--u5-ink-2)]">{"—"}</span>
        ) : typeof c.signalDbm === "number" && c.signalDbm < 0 ? (
          <span className={`inline-flex items-center font-medium ${wifiSignalTextClass(c.signalDbm)}`}>
            <SignalBars dbm={c.signalDbm} />
            {c.signalDbm} dBm
          </span>
        ) : (
          <span className="text-[var(--u5-ink-3)]">-</span>
        )}
      </td>}
      {showDualWan && (
        <td>
          <ExitTag dw={dw} mac={c.mac} />
        </td>
      )}
      <td className="u5-mono text-[length:var(--u5-fs-sm)]">
        {c.online ? (
          <div className="flex items-center gap-2">
            <span className="hidden shrink-0 xl:inline-flex">
              <InlineSparkline values={c.historyRx} upValues={c.historyTx ?? []} width={64} height={24} />
            </span>
            <div className="flex min-w-[54px] flex-col leading-[1.35]">
              <span className="text-[var(--rate-up)]">↑ {fmtCompactRate(c.txMbps)}</span>
              <span className="text-[var(--rate-down)]">↓ {fmtCompactRate(c.rxMbps)}</span>
            </div>
          </div>
        ) : (
          <span className="text-[var(--u5-ink-3)]">-</span>
        )}
      </td>
      <td>
        {has24 ? (
          <div className="u5-mono flex flex-col items-end text-[length:var(--u5-fs-sm)] leading-[1.35]">
            <span className="text-[var(--u5-ink-2)]">
              <span className="mr-1 text-[var(--rate-up)]">↑</span>
              {traffic(c.totalTxGb)}
            </span>
            <span className="font-medium text-[var(--u5-ink)]">
              <span className="mr-1 font-normal text-[var(--rate-down)]">↓</span>
              {traffic(c.totalRxGb)}
            </span>
          </div>
        ) : (
          <div className="u5-mono text-right text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">—</div>
        )}
      </td>
      <td className="u5-mono hidden text-right xl:table-cell">{c.online ? c.conns ?? "—" : "—"}</td>
      <td className="hidden text-right xl:table-cell">{c.online && c.uptimeSec ? fmtUptimeZh(c.uptimeSec) : "—"}</td>
    </tr>
  );
}

function ClientMobileRow({
  client: c,
  apNodes,
  isPaused,
  onSelect,
}: {
  client: EnrichedClient;
  apNodes: ApRadioNode[];
  isPaused: boolean;
  onSelect: () => void;
}) {
  const displayName = c.alias || c.name;
  const uplinkText = resolveClientUplink(c, apNodes);
  const shortAp = shortenApName(uplinkText);
  const band = bandText(c);
  const mobileSub = [c.ip, shortAp, band].filter(v => v && v !== displayName).join(" / ") || c.mac || "";
  const rightMetric = (() => {
    if (!c.online) {
      const hasTotal = typeof c.totalRxGb === "number" || typeof c.totalTxGb === "number";
      const total24 = hasTotal
        ? (typeof c.totalRxGb === "number" ? c.totalRxGb : 0) + (typeof c.totalTxGb === "number" ? c.totalTxGb : 0)
        : undefined;
      return (
        <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
          {total24 != null && total24 > 0.01 ? tr("估算 ") + traffic(total24) : tr("离线")}
        </span>
      );
    }
    if (c.band === "wired") {
      const speed = c.linkSpeedMbps;
      const is25g = typeof speed === "number" && speed >= 2500;
      return (
        <span
          className={`u5-mono text-[length:var(--u5-fs-base)] font-medium ${
            is25g ? "text-[var(--u5-port-25g)]" : "text-[var(--u5-port-1g)]"
          }`}
        >
          {is25g ? "2.5GbE" : typeof speed === "number" && speed >= 1000 ? "GbE" : tr("有线")}
        </span>
      );
    }
    if (typeof c.signalDbm === "number" && c.signalDbm < 0) {
      return (
        <span className={`u5-mono text-[length:var(--u5-fs-base)] font-medium ${wifiSignalTextClass(c.signalDbm)}`}>
          {c.signalDbm} dBm
        </span>
      );
    }
    const liveRate =
      (typeof c.rxMbps === "number" && Number.isFinite(c.rxMbps) ? c.rxMbps : 0) +
      (typeof c.txMbps === "number" && Number.isFinite(c.txMbps) ? c.txMbps : 0);
    if (liveRate >= 0.05) {
      return <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{c.info?.rate_source !== "wifi" && tr("估算 ")}{fmtCompactRate(liveRate)}</span>;
    }
    if (band) return null;
    return <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">—</span>;
  })();

  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex min-h-[58px] w-full items-center gap-3 px-4 py-2.5 text-left active:bg-[var(--u5-hover)]"
    >
      <div
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)] ${
          c.online ? "" : "opacity-55"
        }`}
      >
        <HardwareGlyph kind={c.kind} model={`${c.model} ${c.name} ${c.alias || ""}`} size="sm" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[length:var(--u5-fs-md)] font-medium text-[var(--u5-ink)]">
          <span className={`truncate ${c.online ? "" : "text-[var(--u5-ink-3)]"}`}>{displayName}</span>
          {isPaused && (
            <span className="u5-badge bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]">
              {tr("已暂停")}
            </span>
          )}
        </div>
        <div className="mt-0.5 truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
          {mobileSub}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {rightMetric}
        <ChevronRight size={15} className="text-[var(--u5-ink-3)]" />
      </div>
    </button>
  );
}

type ClientScope = "all" | "online" | "5g" | "2.4g" | "wired" | "wan2" | "managed";

export function ClientListView({
  snap,
  compact,
  selectedClientId,
  control,
  managedClient,
  dw,
  notices,
  unnamedCount,
  onOpenNaming,
  onOpenExitRules,
  onOpenTimeline,
  onSelectClient,
}: ClientListViewProps) {
  const caps = useCapabilities();
  const dualWanSupported = isSupported(caps, "dual_wan");
  const historySupported = isSupported(caps, "history");
  const [scope, setScope] = useState<ClientScope>("all");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<"traffic" | "rate" | "name">("traffic");
  const sortControl = (
    <span className="relative inline-flex items-center text-[var(--u5-blue)]">
    <select aria-label={tr("终端排序")} value={sortBy} onChange={e => setSortBy(e.target.value as typeof sortBy)}
      className="cursor-pointer !border-0 !bg-transparent !bg-none !pl-0 !pr-4 !shadow-none text-[length:var(--u5-fs-sm)] font-medium !text-[var(--u5-blue)] [&>option]:bg-[var(--u5-surface)]">
      <option value="traffic">{tr("按今日流量")}</option>
      <option value="rate">{tr("按实时速率")}</option>
      <option value="name">{tr("按名称排序")}</option>
    </select>
    <ChevronDown size={12} className="pointer-events-none absolute right-0" />
    </span>
  );

  const onWan2 = useCallback((c: ClientDevice) => [0, 1].some((f) => ["wan2", "paused"].includes(dw.exitOf(c.mac, f as 0 | 1))), [dw.exitOf]);

  const counts = useMemo(() => {
    const all = snap.clients.length;
    const online = snap.clients.filter((c) => c.online).length;
    const g5 = snap.clients.filter((c) => c.online && c.band === "5g").length;
    const g24 = snap.clients.filter((c) => c.online && (c.band === "2.4g" || c.band === "iot")).length;
    const wired = snap.clients.filter((c) => c.online && c.band === "wired").length;
    const managed = snap.clients.filter(managedClient).length;
    const wan2 = snap.clients.filter(onWan2).length;
    return { all, online, g5, g24, wired, managed, wan2 };
  }, [snap.clients, managedClient, onWan2]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snap.clients
      .filter((c) => {
        if (scope === "online" && !c.online) return false;
        if (scope === "5g" && c.band !== "5g") return false;
        if (scope === "2.4g" && c.band !== "2.4g" && c.band !== "iot") return false;
        if (scope === "wired" && c.band !== "wired") return false;
        if (scope === "wan2" && !onWan2(c)) return false;
        if (scope === "managed" && !managedClient(c)) return false;
        if (q) {
          const hay = `${c.alias || ""} ${c.name} ${c.hostname} ${c.ip} ${c.mac} ${c.model} ${c.vendor ?? ""} ${c.portLabel ?? ""} ${c.uplinkLabel ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        if (sortBy === "rate") {
          const score = (x: ClientDevice) =>
            typeof x.rxMbps === "number" || typeof x.txMbps === "number"
              ? (typeof x.rxMbps === "number" ? x.rxMbps : 0) + (typeof x.txMbps === "number" ? x.txMbps : 0)
              : -1;
          return score(b) - score(a);
        }
        if (sortBy === "name") return (a.alias || a.name).localeCompare(b.alias || b.name, "zh-CN");
        const traffic = (x: ClientDevice) =>
          typeof x.totalRxGb === "number" || typeof x.totalTxGb === "number"
            ? (typeof x.totalRxGb === "number" ? x.totalRxGb : 0) + (typeof x.totalTxGb === "number" ? x.totalTxGb : 0)
            : -1;
        return traffic(b) - traffic(a);
      });
  }, [snap.clients, scope, query, sortBy, managedClient, onWan2]);

  const isClientPaused = (c: ClientDevice) =>
    control && c.mac ? deviceControlState(control, c.mac) === "paused" : Boolean(c.internetPaused);

  const onlineRows = filtered.filter((c) => c.online);
  const showSignal = snap.clients.some(c => c.signalDbm != null && c.signalDbm < 0);
  const offlineRows = filtered.filter((c) => !c.online);

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 px-4 py-4 lg:gap-6 lg:px-8 lg:py-6">
      <div className="flex flex-col gap-3 md:hidden">
        <MobileGlassHeader
          title={tr("网络终端")}
          right={
            (dualWanSupported || historySupported) ? (
              <div className="u5-glass-pill">
                {dualWanSupported && (
                  <button type="button" onClick={onOpenExitRules} aria-label={tr("宽带出口规则")} title={tr("宽带出口规则")}>
                    <IconRoute size={16.5} strokeWidth={1.9} />
                  </button>
                )}
                {historySupported && (
                  <button type="button" onClick={() => onOpenTimeline?.()} aria-label={tr("时光机")} title={tr("时光机")}>
                    <TimeMachine size={16.5} strokeWidth={1.9} />
                  </button>
                )}
              </div>
            ) : undefined
          }
        />

        <div className="flex flex-col gap-2">
          <div className="u5-search u5-search-raised w-full">
            <Search size={15} className="shrink-0" />
            <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tr("搜索设备 / IP / MAC")}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenNaming}
              className="inline-flex h-[var(--u5-ctrl-h)] shrink-0 items-center gap-1.5 rounded-[var(--u5-r-ctrl)] border border-[var(--u5-border)] bg-[var(--u5-surface)] px-2.5 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)] whitespace-nowrap transition active:bg-[var(--u5-hover)]"
            >
              <IconPencil size={13} className="text-[var(--u5-blue)]" />
              <span>{tr("整理名称")}</span>
              <span
                className={`u5-mono rounded-full px-1.5 py-0.5 text-[length:var(--u5-fs-xs)] leading-none ${
                  unnamedCount > 0
                    ? "bg-[var(--u5-selected)] text-[var(--u5-blue)]"
                    : "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]"
                }`}
              >
                {unnamedCount}
              </span>
            </button>

            {(
              [
                ...(dualWanSupported ? [{ id: "wan2" as const, label: tr("走副宽带"), count: counts.wan2 }] : []),
                { id: "managed" as const, label: tr("已管控"), count: counts.managed },
              ]
            ).map((chip) => {
              const active = scope === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setScope(active ? "all" : chip.id)}
                  className={`inline-flex h-[var(--u5-ctrl-h)] shrink-0 items-center gap-1 rounded-[var(--u5-r-ctrl)] border px-2.5 text-[length:var(--u5-fs-sm)] whitespace-nowrap transition ${
                    active
                      ? "border-[var(--u5-blue)] bg-[var(--u5-selected)] font-medium text-[var(--u5-blue)]"
                      : "border-[var(--u5-border)] bg-[var(--u5-surface)] font-medium text-[var(--u5-ink-2)] active:bg-[var(--u5-hover)]"
                  }`}
                >
                  <span>{chip.label}</span>
                  <span className="u5-mono text-[length:var(--u5-fs-xs)] opacity-75">{chip.count}</span>
                </button>
              );
            })}
          </div>
        </div>

        <OutlineSeg<ClientScope>
          ariaLabel={tr("终端筛选")}
          value={scope}
          onChange={setScope}
          options={[
            { id: "all", label: tr("全部 ({0})", counts.all) },
            { id: "online", label: tr("在线 ({0})", counts.online) },
            { id: "5g", label: `5G (${counts.g5})` },
            { id: "wired", label: tr("有线 ({0})", counts.wired) },
          ]}
        />
      </div>

      <div className="hidden flex-wrap items-center justify-between gap-3 md:flex">
        <div className="flex flex-wrap items-center gap-2">
          <CapsuleSeg
            value={scope}
            onChange={setScope}
            options={[
              { id: "all", label: tr("全部 {0}", counts.all) },
              { id: "online", label: tr("在线 {0}", counts.online) },
              { id: "5g", label: `5G ${counts.g5}` },
              { id: "2.4g", label: `2.4G ${counts.g24}` },
              { id: "wired", label: tr("有线 {0}", counts.wired) },
              ...(dualWanSupported ? [{ id: "wan2" as const, label: tr("走副宽带 {0}", counts.wan2) }] : []),
              { id: "managed", label: tr("已管控 {0}", counts.managed) },
            ]}
          />

          <div className="u5-search w-[240px]">
            <Search size={13.5} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr("搜索设备名称 / IP / MAC")}
            />
          </div>

          <button
            type="button"
            onClick={onOpenNaming}
            className="u5-btn u5-btn-secondary gap-1.5"
          >
            <IconPencil size={13} className="text-[var(--u5-blue)]" />
            <span>{tr("整理名称")}</span>
            <span
              className={`u5-mono rounded-full px-1.5 py-0.5 text-[length:var(--u5-fs-xs)] leading-none ${
                unnamedCount > 0
                  ? "bg-[var(--u5-selected)] text-[var(--u5-blue)]"
                  : "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]"
              }`}
            >
              {unnamedCount}
            </span>
          </button>
        </div>

        <div className="u5-mono flex items-center gap-4 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <span>
            {tr("全网上行")}{" "}<strong className="font-medium text-[var(--rate-up)]">{fmtCompactRate(snap.router.wan1UpMbps)}</strong>
          </span>
          <span>
            {tr("全网下行")}{" "}<strong className="font-medium text-[var(--rate-down)]">{fmtCompactRate(snap.router.wan1DownMbps)}</strong>
          </span>
          {dualWanSupported && (
            <button type="button" onClick={onOpenExitRules} className="font-medium text-[var(--u5-blue)] hover:underline">
              {tr("宽带出口规则")}
            </button>
          )}
          {sortControl}
        </div>
      </div>

      {notices}

      {!compact && (
        <div className="overflow-x-auto">
          <table className="u5-tbl w-full table-fixed xl:min-w-[1150px]">
            <thead>
              <tr>
                <th className={showSignal ? "w-[28%] min-[960px]:w-[25%] xl:w-[21%]" : "w-[28%] xl:w-[25%]"}>{tr("终端设备")}</th>
                <th className={showSignal ? "w-[17%] min-[960px]:w-[15%] xl:w-[12%]" : "w-[17%] xl:w-[13%]"}>{tr("IP 地址")}</th>
                <th className={showSignal ? "w-[18%] min-[960px]:w-[16%] xl:w-[12%]" : "w-[18%] xl:w-[14%]"}>{tr("接入上联")}</th>
                {showSignal && <th className="hidden min-[960px]:table-cell min-[960px]:w-[12%] xl:w-[9%]">{tr("信号体验")}</th>}
                {dualWanSupported && <th className="w-[10%] min-[960px]:w-[8%]">{tr("宽带出口")}</th>}
                <th className="w-[14%] min-[960px]:w-[12%] xl:w-[15%]">{tr("实时速率")}{snap.clients.some((c: EnrichedClient) => c.online && c.info?.rate_source !== "wifi") && tr("（估算）")}</th>
                <th className="w-[13%] min-[960px]:w-[12%] xl:w-[10%] text-right">{tr("今日估算")}</th>
                <th className={`hidden text-right xl:table-cell ${showSignal ? "xl:w-[5%]" : "xl:w-[6%]"}`}>{tr("连接")}</th>
                <th className={`hidden text-right xl:table-cell ${showSignal ? "xl:w-[8%]" : "xl:w-[9%]"}`}>{tr("在线时长")}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <ClientTableRow
                  showSignal={showSignal}
                  showDualWan={dualWanSupported}
                  key={c.id}
                  client={c}
                  apNodes={snap.apNodes}
                  isSelected={c.id === selectedClientId}
                  dw={dw}
                  isPaused={isClientPaused(c)}
                  onSelect={() => onSelectClient(c.id)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {compact &&
        (filtered.length === 0 ? (
          <section className="u5-m-card px-4 py-12 text-center text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">
            {tr("暂无匹配终端")}
          </section>
        ) : (
          <div className="flex flex-col gap-4">
            {onlineRows.length > 0 && (
              <section className="flex flex-col gap-2">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-3)]">{tr("在线")}</h2>
                  {sortControl}
                </div>
                <div className="u5-m-card divide-y divide-[var(--u5-hairline)]">
                  {onlineRows.map((c) => (
                    <ClientMobileRow
                      key={c.id}
                      client={c}
                      apNodes={snap.apNodes}
                      isPaused={isClientPaused(c)}
                      onSelect={() => onSelectClient(c.id)}
                    />
                  ))}
                </div>
              </section>
            )}
            {offlineRows.length > 0 && (
              <section className="flex flex-col gap-2">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-3)]">{tr("离线")}</h2>
                  {!onlineRows.length && sortControl}
                </div>
                <div className="u5-m-card divide-y divide-[var(--u5-hairline)]">
                  {offlineRows.map((c) => (
                    <ClientMobileRow
                      key={c.id}
                      client={c}
                      apNodes={snap.apNodes}
                      isPaused={isClientPaused(c)}
                      onSelect={() => onSelectClient(c.id)}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        ))}
    </div>
  );
}
