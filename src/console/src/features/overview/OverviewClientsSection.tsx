import { useChannels } from "./OverviewData";
import { tr } from "../../i18n/index.ts";
import { hasWirelessTelemetry, isSupported, useCapabilities } from "../../engine/capabilities";
import { IconChevronRight as ChevronRight } from "../../components/v5/KubaiIcons";
import type { ClientDevice, NetworkSnapshot } from "../../types/network";
import { HardwareGlyph } from "../../components/HardwareGlyph";
import { CapsuleSeg, WifiSignalRuler, fmtCompactRate } from "../../components/v5/ConsolePrimitives";
import { wifiSignalTextClass } from "../../lib/signalTone";

export interface SignalDot {
  id: string;
  name: string;
  dbm: number;
  x: number;
  col: string;
}

export interface OverviewClientsSectionProps {
  snap: NetworkSnapshot;
  onlineClients: ClientDevice[];
  wifiClients: ClientDevice[];
  activeTiles: ClientDevice[];
  topRateClients: ClientDevice[];
  wifiBand: "2.4G" | "5G";
  onWifiBandChange: (band: "2.4G" | "5G") => void;
  signalDots: SignalDot[];
  measuredWifiCount: number;
  strongWifiCount: number;
  mediumWifiCount: number;
  criticalWifiCount: number;
  weakWifiCount: number;
  clientRate: (c: ClientDevice) => number;
  clientVolume: (c: ClientDevice) => number;
  volumeText: (c: ClientDevice) => string;
  onOpenClients: () => void;
  onOpenClientDetail: (id: string) => void;
  onOpenTopology: () => void;
  onOpenDns: () => void;
}

function middleEllipsis(name: string, maxLen: number): string {
  if (name.length <= maxLen) return name;
  const parenIdx = name.lastIndexOf("(");
  if (parenIdx > 2 && name.endsWith(")")) {
    const suffix = name.slice(parenIdx);
    const keepStart = Math.max(3, maxLen - suffix.length - 1);
    if (keepStart + suffix.length + 1 <= maxLen + 2) {
      return `${name.slice(0, keepStart).trimEnd()}…${suffix}`;
    }
  }
  const head = Math.ceil((maxLen - 1) * 0.58);
  const tail = Math.max(2, maxLen - 1 - head);
  return `${name.slice(0, head).trimEnd()}…${name.slice(-tail).trimStart()}`;
}

export function bandText(c: ClientDevice): string {
  if (c.band === "wired") return tr("有线");
  if (c.band === "5g") return "5 GHz";
  if (c.band === "2.4g") return "2.4 GHz";
  if (c.wireless) return "Wi-Fi";
  return c.uplinkNodeId && c.uplinkNodeId !== "router" ? tr("经子路由") : tr("接入方式未知");
}

function compactAccessTag(c: ClientDevice): string {
  if (c.band === "wired") return tr("有线");
  return c.band || c.wireless ? "Wi-Fi" : tr("子路由");
}

function OverviewDnsBlock({ snap, onOpenDns }: { snap: NetworkSnapshot; onOpenDns: () => void }) {
  const a = snap.zte?.adblock;
  const total = a ? a.blocked + a.allowed : 0;
  const metrics = a
    ? [
        { label: tr("今日拦截"), value: a.blocked.toLocaleString(), tone: "text-[var(--u5-blue)]" },
        { label: tr("今日放行"), value: a.allowed.toLocaleString(), tone: "text-[var(--u5-ink)]" },
        { label: tr("拦截比例"), value: total ? `${((a.blocked / total) * 100).toFixed(1)}%` : "—", tone: "text-[var(--u5-ok)]" },
      ]
    : [];
  return (
    <div className="flex flex-col justify-between gap-2.5 lg:col-span-6">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <span className="whitespace-nowrap text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{tr("DNS 过滤")}</span>
        <button type="button" onClick={onOpenDns} className="text-[length:var(--u5-fs-sm)] text-[var(--u5-blue)] hover:underline">
          {tr("管理")}
        </button>
      </div>
      <div className="grid grid-cols-3 gap-3 pt-0.5">
        {metrics.map((item) => (
          <div key={item.label} className="min-w-0">
            <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{item.label}</div>
            <div className={`u5-mono mt-0.5 truncate text-[length:var(--u5-fs-md)] font-semibold leading-tight ${item.tone}`}>{item.value}</div>
          </div>
        ))}
      </div>
      <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] leading-tight text-[var(--u5-ink-3)]">
        {!a ? tr("路由器没有返回过滤状态") : !a.enabled ? tr("未开启") : a.paused ? tr("已暂停") : tr("规则库 {0} 个域名", a.domains.toLocaleString())}
      </div>
    </div>
  );
}

export function OverviewClientsSection({
  snap,
  onlineClients,
  wifiClients,
  activeTiles,
  topRateClients,
  wifiBand,
  onWifiBandChange,
  signalDots,
  measuredWifiCount,
  strongWifiCount,
  mediumWifiCount,
  criticalWifiCount,
  weakWifiCount,
  clientRate,
  clientVolume,
  volumeText,
  onOpenClients,
  onOpenClientDetail,
  onOpenTopology,
  onOpenDns,
}: OverviewClientsSectionProps) {
  const caps = useCapabilities();
  const wirelessSupported = hasWirelessTelemetry(caps);
  const meshSupported = isSupported(caps, "mesh");
  const dnsFilterSupported = isSupported(caps, "dns_filter");
  const channels = useChannels();
  const apNodes = meshSupported ? snap.apNodes : [];
  const primaryAp = apNodes.find((a) => !/无线|wireless|mesh/i.test(a.backhaul)) ?? apNodes[0];
  const meshAps = apNodes.filter((a) => a.id !== primaryAp?.id);
  const wifiSegments = [
    { key: "ok", count: strongWifiCount, cls: "bg-[var(--u5-ok)]" },
    { key: "warn", count: mediumWifiCount, cls: "bg-[var(--u5-warn)]" },
    { key: "bad", count: criticalWifiCount, cls: "bg-[var(--u5-bad)]" },
  ].filter((seg) => seg.count > 0);
  const bandStatusCls =
    measuredWifiCount === 0
      ? "text-[var(--u5-ink-3)]"
      : criticalWifiCount > 0
        ? "text-[var(--u5-bad)]"
        : weakWifiCount > 0
          ? "text-[var(--u5-warn)]"
          : "text-[var(--u5-ok)]";
  const bandStatusText =
    measuredWifiCount === 0
      ? tr("{0} 暂无采样", wifiBand)
      : weakWifiCount > 0
        ? tr("{0} {1} 台弱信号", wifiBand, weakWifiCount)
        : tr("{0} 覆盖良好", wifiBand);

  const activeNameCounts = new Map<string, number>();
  for (const c of activeTiles) {
    const key = (c.alias || c.name).trim();
    activeNameCounts.set(key, (activeNameCounts.get(key) ?? 0) + 1);
  }
  const topRateNameCounts = new Map<string, number>();
  for (const c of topRateClients) {
    const key = (c.alias || c.name).trim();
    topRateNameCounts.set(key, (topRateNameCounts.get(key) ?? 0) + 1);
  }

  const apRowCount = apNodes.length + meshAps.length;
  const apColSpanCls =
    apRowCount === 1
      ? "lg:col-span-12"
      : apRowCount === 2
        ? "lg:col-span-6"
        : apRowCount === 4
          ? "lg:col-span-6 xl:col-span-3"
          : "lg:col-span-6 xl:col-span-4";

  return (
    <>
      {activeTiles.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-3)]">
              {tr("今日活跃终端（流量为估算）")}
            </span>
          </div>
          <div className="u5-active-strip">
            {activeTiles.map((c) => {
              const baseName = (c.alias || c.name).trim();
              const isDup = (activeNameCounts.get(baseName) ?? 0) > 1;
              const accessTag = compactAccessTag(c);
              const displayName = middleEllipsis(baseName, 14);
              const metricLabel = clientVolume(c) > 0 ? volumeText(c) : fmtCompactRate(clientRate(c));
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onOpenClientDetail(c.id)}
                  className="group flex min-w-0 flex-col items-center gap-1 text-center"
                  title={`${baseName} (${accessTag} / ${c.ip})`}
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)] p-1.5 transition-transform group-hover:scale-105">
                    <HardwareGlyph kind={c.kind} model={`${c.model} ${c.name} ${c.alias || ""}`} size="sm" />
                  </div>
                  <span className="max-w-full truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink)]">
                    {displayName}
                  </span>
                  <span className="u5-mono flex max-w-full items-center justify-center gap-1 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {isDup && (
                      <span className="shrink-0 rounded-[var(--u5-r-xs)] bg-[var(--u5-subtle)] px-1 text-[var(--u5-ink-2)]">
                        {accessTag}
                      </span>
                    )}
                    <span className="truncate">{metricLabel}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {(wirelessSupported || dnsFilterSupported || apNodes.length > 0) && (
      <section className="flex flex-col gap-5">
        <div className="grid grid-cols-1 items-stretch gap-x-6 gap-y-5 border-t border-[var(--u5-hairline)] pt-4 lg:grid-cols-12">
          {wirelessSupported && (
          <div className="flex flex-col justify-between gap-2.5 lg:col-span-6">
            <div className="flex min-h-7 items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{tr("无线体验")}</span>
                <CapsuleSeg
                  ariaLabel={tr("无线体验频段切换")}
                  value={wifiBand}
                  onChange={onWifiBandChange}
                  options={[
                    { id: "5G", label: "5G" },
                    { id: "2.4G", label: "2.4G" },
                  ]}
                />
              </div>
              <a className="text-xs text-[var(--u5-blue)]" href="/hardware?tab=radio">{tr("射频")}</a>
            </div>

            <div className="flex flex-col gap-1.5 pt-0.5">
              <div className="u5-mono flex items-center justify-between text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                <span>{tr("良好")}{" "}<strong className="font-semibold text-[var(--u5-ok)]">{strongWifiCount}</strong></span>
                <span>{tr("偏弱")}{" "}<strong className="font-semibold text-[var(--u5-warn)]">{mediumWifiCount}</strong></span>
                <span>{tr("临界")}{" "}<strong className="font-semibold text-[var(--u5-bad)]">{criticalWifiCount}</strong></span>
              </div>
              {wifiSegments.length > 0 ? (
                <div className="flex h-3 w-full gap-1">
                  {wifiSegments.map((seg) => (
                    <div
                      key={seg.key}
                      className={`h-full rounded-[var(--u5-r-xs)] ${seg.cls}`}
                      style={{ flexGrow: seg.count }}
                    />
                  ))}
                </div>
              ) : (
                <div className="h-3 w-full rounded-[var(--u5-r-xs)] bg-[var(--u5-subtle)]" />
              )}
            </div>

            <div className="u5-mono flex items-center justify-between gap-2 text-[length:var(--u5-fs-xs)] leading-tight text-[var(--u5-ink-3)]">
              <span>{tr("{0} 已采样 {1} / 共 {2} 台无线", wifiBand, measuredWifiCount, wifiClients.length)}</span>
              <span className={bandStatusCls}>
                {measuredWifiCount === 0
                  ? tr("暂无信号样本")
                  : weakWifiCount > 0
                    ? tr("{0} 台弱信号 (<-65 dBm)", weakWifiCount)
                    : tr("本频段覆盖良好")}
              </span>
            </div>
          </div>
          )}

          {dnsFilterSupported && <OverviewDnsBlock snap={snap} onOpenDns={onOpenDns} />}

          {apNodes.map((ap) => {
            const channelSummary = channels(ap) || [ap.channel5g, ap.channel24g].filter(Boolean).join(" / ");
            return (
              <button
                key={ap.id}
                type="button"
                onClick={onOpenTopology}
                className={`flex items-center justify-between gap-2.5 py-1 text-left transition-opacity hover:opacity-80 ${apColSpanCls}`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <HardwareGlyph
                    kind={!/无线|wireless|mesh/i.test(ap.backhaul) ? "router-ap" : "mesh-ap"}
                    model={`${ap.model} ${ap.name}`}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="[overflow-wrap:anywhere] text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">{ap.name}</div>
                    <div className="u5-mono [overflow-wrap:anywhere] text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      {channelSummary || ap.backhaul || ap.location || "—"}
                    </div>
                  </div>
                </div>
                <div className="u5-mono shrink-0 text-right">
                  <div className={`text-[length:var(--u5-fs-sm)] font-medium ${ap.online ? "text-[var(--u5-ok)]" : "text-[var(--u5-ink-3)]"}`}>
                    {ap.online ? tr("在线") : tr("离线")}
                  </div>
                  <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {tr("{0} 台", onlineClients.filter((c) => c.uplinkNodeId === ap.id).length)}
                  </div>
                </div>
              </button>
            );
          })}
          {meshAps.map((ap) => (
            <button
              key={`${ap.id}-backhaul`}
              type="button"
              onClick={onOpenTopology}
              className={`flex items-center justify-between gap-2.5 py-1 text-left transition-opacity hover:opacity-80 ${apRowCount === 3 ? "lg:col-span-12 xl:col-span-4" : apColSpanCls}`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <HardwareGlyph kind="mesh-ap" size="sm" />
                <div className="min-w-0">
                  <div className="truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
                    {meshAps.length > 1 ? tr("{0} 回程", ap.name) : tr("Mesh 回程")}
                  </div>
                  <div className="u5-mono [overflow-wrap:anywhere] text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {typeof ap.backhaulSignalDbm === "number" ? `${ap.backhaulSignalDbm} dBm` : ap.backhaul || "—"}
                  </div>
                </div>
              </div>
              <div className="u5-mono shrink-0 text-right">
                <div className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ok)]">
                  {typeof ap.backhaulSpeedMbps === "number" && ap.backhaulSpeedMbps > 0
                    ? `${Math.round(ap.backhaulSpeedMbps)} Mbps`
                    : "—"}
                </div>
                <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("查看拓扑")}</div>
              </div>
            </button>
          ))}
        </div>

        {wirelessSupported && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[length:var(--u5-fs-sm)]">
            <span className="font-semibold text-[var(--u5-ink)]">
              {tr("无线信号覆盖密度")}{" "}
              <span className={`ml-1.5 font-normal ${bandStatusCls}`}>{bandStatusText}</span>
            </span>
            <a className="text-[var(--u5-blue)]" href="/topology?tab=floorplan">{tr("户型图")}</a>
          </div>
          {signalDots.length > 0 && <WifiSignalRuler dots={signalDots} onSelectClient={onOpenClientDetail} />}
        </div>
        )}
      </section>
      )}

      <section className="flex flex-col gap-2 border-t border-[var(--u5-hairline)] pt-4">
        <div className="flex items-center justify-between">
          <span className="text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{tr("实时高流量终端")}</span>
          <button type="button" onClick={onOpenClients} className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline">
            {tr("全部 {0} 台终端 >", onlineClients.length)}
          </button>
        </div>
        <table className="u5-table w-full table-fixed">
          <colgroup>
            <col style={{ width: "30%" }} />
            <col style={{ width: "18%" }} />
            <col style={{ width: "20%" }} />
            <col style={{ width: "18%" }} />
            <col style={{ width: "14%" }} />
          </colgroup>
          <thead>
            <tr>
              <th>{tr("设备")}</th>
              <th>{tr("接入与 IP")}</th>
              <th>{tr("频段 / 信号")}</th>
              <th>{tr("实时速率（估算）")}</th>
              <th className="text-right">{tr("今日估算")}</th>
            </tr>
          </thead>
          <tbody>
            {!activeTiles.length && (
              <tr>
                <td colSpan={5}>{tr("暂无活跃终端")}</td>
              </tr>
            )}
            {topRateClients.map((c) => {
              const baseName = (c.alias || c.name).trim();
              const isDup = (topRateNameCounts.get(baseName) ?? 0) > 1;
              return (
                <tr key={c.id} onClick={() => onOpenClientDetail(c.id)} className="cursor-pointer">
                  <td className="py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <HardwareGlyph kind={c.kind} model={`${c.model} ${c.name} ${c.alias || ""}`} size="xs" />
                      <span className="truncate font-medium text-[var(--u5-ink)]">{baseName}</span>
                      {isDup && (
                        <span className="u5-badge bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">
                          {compactAccessTag(c)}
                        </span>
                      )}
                    </div>
                  </td>
                <td className="u5-mono py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{c.ip}</td>
                <td className="u5-mono py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                  {c.band === "wired" ? (
                    tr("有线直连")
                  ) : (
                    <>
                      <span>{bandText(c)}</span>
                      {typeof c.signalDbm === "number" && c.signalDbm < 0 && (
                        <span className={`ml-1.5 font-medium ${wifiSignalTextClass(c.signalDbm)}`}>
                          {c.signalDbm} dBm
                        </span>
                      )}
                    </>
                  )}
                </td>
                <td className="u5-mono py-2 text-[length:var(--u5-fs-sm)]">
                  <span className="text-[var(--rate-up)]">↑ {fmtCompactRate(c.txMbps)}</span>{" "}
                  <span className="ml-1 text-[var(--rate-down)]">↓ {fmtCompactRate(c.rxMbps)}</span>
                </td>
                <td className="u5-mono py-2 text-right font-semibold text-[var(--u5-ink)]">
                  {volumeText(c)}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}

export function MobileActiveClientsSection({
  activeTiles,
  onlineCount,
  clientVolume,
  volumeText,
  onOpenClients,
  onOpenClientDetail,
}: {
  activeTiles: ClientDevice[];
  onlineCount: number;
  clientVolume: (c: ClientDevice) => number;
  volumeText: (c: ClientDevice) => string;
  onOpenClients: () => void;
  onOpenClientDetail: (id: string) => void;
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("活跃终端")}</span>
        <button type="button" onClick={onOpenClients} className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-blue)]">
          {tr("全部 {0}", onlineCount)}
        </button>
      </div>
      <div className="u5-m-card divide-y divide-[var(--u5-hairline)]">
        {!activeTiles.length && <p className="px-4 py-4 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">{tr("暂无活跃终端")}</p>}
        {activeTiles.slice(0, 5).map((c) => {
          const liveRate =
            typeof c.rxMbps === "number" || typeof c.txMbps === "number"
              ? (typeof c.rxMbps === "number" ? c.rxMbps : 0) + (typeof c.txMbps === "number" ? c.txMbps : 0)
              : undefined;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onOpenClientDetail(c.id)}
              className="flex min-h-[54px] w-full items-center gap-3 px-4 py-2.5 text-left active:bg-[var(--u5-hover)]"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)]">
                <HardwareGlyph kind={c.kind} model={`${c.model} ${c.name} ${c.alias || ""}`} size="xs" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[length:var(--u5-fs-md)] font-medium text-[var(--u5-ink)]">{c.alias || c.name}</div>
                <div className="u5-mono truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                  {bandText(c)}
                  {c.ip ? `  ${c.ip}` : ""}
                </div>
              </div>
              <span className="u5-mono shrink-0 text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink-2)]">
                {clientVolume(c) > 0 ? volumeText(c) : fmtCompactRate(liveRate)}
              </span>
              <ChevronRight size={15} className="shrink-0 text-[var(--u5-ink-3)]" />
            </button>
          );
        })}
      </div>
    </section>
  );
}
