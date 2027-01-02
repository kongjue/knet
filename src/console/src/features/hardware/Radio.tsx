import { useMemo, useState } from "react";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { tr } from "../../i18n";
import { zte } from "../../engine/zteApi";
import { capOf, isSr1010Chassis, useCapabilities } from "../../engine/capabilities";
import { useTelemetrySlice } from "../../store/telemetryStore";
import { DeviceIcon } from "../../components/DeviceIcon";
import { IconChevronRight as ChevronRight } from "../../components/v5/KubaiIcons";
import { CapsuleSeg, OutlineSeg, SignalBars } from "../../components/v5/ConsolePrimitives";
import { fmtCompactRate } from "../../lib/format";
import { classifyWifiRssi, isWeakWifiRssi, wifiSignalLabel, wifiSignalTextClass } from "../../lib/signalTone";
import type { ClientDevice } from "../../types/network";
import { useRouterData } from "../zte/ui";
import {
  CountBarChart,
  SignalTrendChart,
  SpectrumChart,
  bandKey,
  channelSpan,
  spansOverlap,
  type BandKey,
} from "./RadioCharts";

interface Band {
  iface: string;
  band: string;
  channel: number;
  width_mhz?: number;
  client_count?: number;
}
interface AP {
  mac: string;
  ip: string;
  radios?: Band[];
  ssids?: { iface?: string; band: string; ssid: string }[];
  stations?: number;
}
interface HistoryPoint {
  at: number;
  radios?: { mac: string; band: string; clients?: number; signal?: number }[];
}
interface Report {
  aps?: AP[];
  history?: HistoryPoint[];
}

type ClientFilter = "all" | "5g" | "2.4g" | "weak";

const AP_COLORS = ["var(--u5-blue)", "var(--u5-warn)"];
const BAND_LABEL: Record<BandKey, string> = { "5g": "5 GHz", "2.4g": "2.4 GHz" };

interface Row {
  key: string;
  ap: AP;
  apName: string;
  color: string;
  radio: Band;
  band: BandKey;
  ssid: string;
  clients: ClientDevice[];
  avgSignal: number | null;
  maxLink: number | null;
  overlapWith: string[];
}

const dbmOf = (c: ClientDevice) => (typeof c.signalDbm === "number" && c.signalDbm < 0 ? c.signalDbm : null);
const clientBand = (c: ClientDevice): BandKey | null => (c.band === "5g" ? "5g" : c.band === "2.4g" || c.band === "iot" ? "2.4g" : null);
const clientHref = (c: ClientDevice) => `/clients?client=${encodeURIComponent(c.id)}`;

/** Opens the device page in place, the same way the router's own links do. */
function openClient(e: React.MouseEvent, c: ClientDevice) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const hlRoute = { module: "clients", tab: "list", clientId: c.id, policyMac: "" };
  window.history.pushState({ hlRoute }, "", clientHref(c));
  window.dispatchEvent(new PopStateEvent("popstate", { state: { hlRoute } }));
}

function signalBadgeClass(dbm: number | null): string {
  const tier = classifyWifiRssi(dbm);
  if (tier === "excellent" || tier === "good") return "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]";
  if (tier === "fair") return "bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]";
  if (tier === "poor") return "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]";
  return "text-[var(--u5-ink-3)]";
}

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, v) => s + v, 0) / xs.length) : null);
const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const flat = "lg:!rounded-none lg:!border-0 lg:!bg-transparent lg:!shadow-none";

export function Radio() {
  const compact = useCompactLayout();
  const caps = useCapabilities();
  const wifiRadioUnsupported = capOf(caps, "wifi_radio").state === "unsupported";
  const sr1010 = isSr1010Chassis(caps);
  const { data, error } = useRouterData(() => zte<Report>("ap-report"), 15000);
  const clients = useTelemetrySlice((s) => s.snap.clients);
  const [specBand, setSpecBand] = useState<BandKey>("5g");
  const [filter, setFilter] = useState<ClientFilter>("all");

  const nodes = useMemo(() => clients.filter((c) => c.kind === "mesh-ap"), [clients]);
  const aps = useMemo(() => [...(data?.aps ?? [])].sort((a, b) => a.mac.localeCompare(b.mac)), [data]);
  const nodeOf = (ap: AP) => nodes.find((c) => c.mac.toLowerCase() === ap.mac.toLowerCase() || c.ip === ap.ip);
  const apName = (ap: AP) => {
    const n = nodeOf(ap);
    return n?.alias || n?.name || ap.ip;
  };

  const wifi = useMemo(
    () =>
      clients
        .filter((c) => c.online && c.kind !== "mesh-ap" && (c.wireless || clientBand(c) != null || dbmOf(c) != null))
        .sort((a, b) => (dbmOf(a) ?? Infinity) - (dbmOf(b) ?? Infinity)),
    [clients],
  );

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    aps.forEach((ap, i) => {
      const radios = [...(ap.radios ?? [])].sort((a, b) => Number(bandKey(b.band) === "5g") - Number(bandKey(a.band) === "5g"));
      for (const radio of radios) {
        const band = bandKey(radio.band);
        const on = wifi.filter((c) => c.uplinkNodeId?.toLowerCase() === ap.mac.toLowerCase() && clientBand(c) === band);
        const links = on.map((c) => c.linkSpeedMbps ?? 0).filter((v) => v > 0);
        const ssid =
          ap.ssids?.find((s) => s.iface === radio.iface)?.ssid ||
          ap.ssids?.find((s) => s.band === radio.band && !/^ZMESH/i.test(s.ssid))?.ssid ||
          "";
        out.push({
          key: `${ap.mac}-${radio.iface}`,
          ap,
          apName: apName(ap),
          color: AP_COLORS[i % AP_COLORS.length],
          radio,
          band,
          ssid,
          clients: on,
          avgSignal: avg(on.map(dbmOf).filter((v): v is number => v != null)),
          maxLink: links.length ? Math.max(...links) : null,
          overlapWith: [],
        });
      }
    });
    for (const a of out)
      for (const b of out)
        if (a !== b && a.ap !== b.ap && a.band === b.band && spansOverlap(channelSpan(a.radio.band, a.radio.channel, a.radio.width_mhz), channelSpan(b.radio.band, b.radio.channel, b.radio.width_mhz)))
          a.overlapWith.push(b.apName);
    return out;
  }, [aps, wifi, nodes]);

  const missing = data ? nodes.filter((n) => !aps.some((ap) => nodeOf(ap) === n)) : [];

  const bandSummary = (band: BandKey) => {
    const rs = rows.filter((r) => r.band === band && r.radio.channel > 0);
    if (!rs.length) return { status: "—", tone: "text-[var(--u5-ink-3)]", channels: "", sub: tr("暂无射频数据") };
    const overlap = rs.some((r) => r.overlapWith.length);
    return {
      status: rs.length < 2 ? tr("单台") : overlap ? tr("重叠") : tr("错开"),
      tone: overlap ? "text-[var(--u5-warn)]" : "text-[var(--u5-ok)]",
      channels: rs.map((r) => `CH ${r.radio.channel}`).join(" / "),
      sub: rs.map((r) => (r.radio.width_mhz ? `${r.radio.width_mhz} MHz` : "—")).join(" / "),
    };
  };

  const w5 = wifi.filter((c) => clientBand(c) === "5g");
  const w24 = wifi.filter((c) => clientBand(c) === "2.4g");
  const links5 = w5.map((c) => c.linkSpeedMbps ?? 0).filter((v) => v > 0);
  const max5 = links5.length ? Math.max(...links5) : null;
  const weak = wifi.filter((c) => isWeakWifiRssi(c.signalDbm));
  const tiers = { excellent: 0, good: 0, fair: 0, poor: 0, unknown: 0 };
  for (const c of wifi) tiers[classifyWifiRssi(c.signalDbm)] += 1;
  const sampled = wifi.length - tiers.unknown;
  const denom = Math.max(1, sampled);
  const overlapCount = rows.filter((r) => r.overlapWith.length).length;
  const healthy = overlapCount === 0 && weak.length === 0;

  const filtered = wifi.filter((c) =>
    filter === "5g" ? clientBand(c) === "5g" : filter === "2.4g" ? clientBand(c) === "2.4g" : filter === "weak" ? isWeakWifiRssi(c.signalDbm) : true,
  );

  const history = data?.history ?? [];
  const hist = history.map((h) => {
    const rs = (h.radios ?? []).filter((r) => bandKey(r.band) === specBand);
    const withSig = rs.filter((r) => typeof r.signal === "number" && r.signal < 0);
    const weight = withSig.reduce((s, r) => s + Math.max(1, r.clients ?? 0), 0);
    return {
      signal: withSig.length ? Math.round(withSig.reduce((s, r) => s + (r.signal ?? 0) * Math.max(1, r.clients ?? 0), 0) / weight) : null,
      clients: rs.reduce((s, r) => s + (r.clients ?? 0), 0),
    };
  });
  const histLabels = history.length >= 2 ? [hhmm(history[0].at), hhmm(history[Math.floor(history.length / 2)].at), tr("现在")] : [];
  const lastSignal = [...hist].reverse().find((h) => h.signal != null)?.signal ?? null;
  const lastClients = hist.length ? hist[hist.length - 1].clients : null;

  const apLabel = (c: ClientDevice) =>
    c.uplinkLabel || (c.uplinkNodeId && (() => {
      const n = nodes.find((x) => x.mac.toLowerCase() === c.uplinkNodeId?.toLowerCase());
      return n ? n.alias || n.name : "";
    })()) || "—";

  const ssidOf = (c: ClientDevice) =>
    c.ssid || rows.find((r) => r.ap.mac.toLowerCase() === c.uplinkNodeId?.toLowerCase() && r.band === clientBand(c))?.ssid || "";

  const cards = [
    { key: "5g", title: tr("5 GHz 信道"), info: bandSummary("5g"), pad: "lg:pr-5" },
    { key: "24g", title: tr("2.4 GHz 信道"), info: bandSummary("2.4g"), pad: "lg:px-5" },
  ];

  const notes = (
    <div className="flex flex-col gap-0.5 px-4 pb-3 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)] lg:px-0 lg:pb-0">
      {error && <span className="text-[var(--u5-bad)]">{tr("无法读取射频上报")}</span>}
      {missing.map((n) => (
        <span key={n.id}>{tr("{0} 尚未上报射频数据。", n.alias || n.name)}</span>
      ))}
      {data && !aps.length && !nodes.length && <span>{tr("暂无子路由上报。")}</span>}
      {wifiRadioUnsupported && (
        <span>
          {sr1010
            ? tr("主路由 SR1010 没有 Wi-Fi，无法提供无线信道数据。")
            : tr("主路由没有 Wi-Fi，无法提供无线信道数据。")}
        </span>
      )}
    </div>
  );

  const evalBadge = (r: Row) =>
    r.overlapWith.length ? (
      <span className="u5-badge bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]">{tr("同频重叠")}</span>
    ) : isWeakWifiRssi(r.avgSignal) ? (
      <span className="u5-badge bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]">{tr("信号偏弱")}</span>
    ) : (
      <span className="u5-badge bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]">{tr("良好")}</span>
    );
  const chText = (r: Row) => `CH ${r.radio.channel || "—"} / ${r.radio.width_mhz ? `${r.radio.width_mhz} MHz` : "—"}`;
  const subText = (r: Row) =>
    [r.radio.iface, r.ssid, tr("{0} 台终端", r.radio.client_count ?? r.clients.length)].filter(Boolean).join(" / ");
  const overlapText = (r: Row) => (r.overlapWith.length ? r.overlapWith.join("、") : tr("无"));

  return (
    <>
      <div className={`u5-m-card grid grid-cols-2 gap-x-4 gap-y-3.5 p-4 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-[var(--u5-hairline)] lg:!border-b lg:!border-[var(--u5-hairline)] lg:px-0 lg:pb-5 lg:pt-0 ${flat}`}>
        {cards.map(({ key, title, info, pad }) => (
          <div key={key} className={`min-w-0 ${pad}`}>
            <div className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{title}</div>
            <div className="mt-1 flex min-w-0 items-baseline gap-2">
              <span className={`shrink-0 text-[length:var(--u5-fs-lg)] font-semibold leading-tight ${info.tone}`}>{info.status}</span>
              {info.channels && <span className="u5-mono truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{info.channels}</span>}
            </div>
            <div className="u5-mono mt-1 truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]" title={info.sub}>
              {info.sub}
            </div>
          </div>
        ))}
        <div className="min-w-0 border-t border-[var(--u5-hairline)] pt-3 lg:border-t-0 lg:px-5 lg:pt-0">
          <div className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("5G 最高协商速率")}</div>
          <div className="u5-mono mt-1 flex items-baseline gap-1">
            <span className="text-[length:var(--u5-fs-lg)] font-semibold leading-tight text-[var(--u5-ink)]">{max5 != null ? max5.toLocaleString() : "—"}</span>
            <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">Mbps</span>
          </div>
          <div className="u5-mono mt-1 truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("{0} 台 5G 终端", w5.length)}</div>
        </div>
        <div className="min-w-0 border-t border-[var(--u5-hairline)] pt-3 lg:border-t-0 lg:pl-5 lg:pt-0">
          <div className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("弱信号终端")}</div>
          <div className="u5-mono mt-1">
            <span className={`text-[length:var(--u5-fs-lg)] font-semibold leading-tight ${weak.length ? "text-[var(--u5-warn)]" : "text-[var(--u5-ok)]"}`}>
              {tr("{0} 台", weak.length)}
            </span>
          </div>
          <div className="u5-mono mt-1 truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
            {tr("已采 RSSI {0} / 在线 {1} 台", sampled, wifi.length)}
          </div>
        </div>
      </div>

      <div className={`u5-m-card ${flat}`}>
        <div className="mb-2 flex items-center justify-between px-4 pt-4 lg:mb-3 lg:px-0 lg:pt-0">
          <span className="u5-sec-title">{tr("AP 射频与干扰")}</span>
        </div>
        {compact ? (
          <div className="flex flex-col divide-y divide-[var(--u5-hairline)] px-4 pb-1">
            {!rows.length && <div className="py-8 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{data ? tr("暂无射频数据") : tr("读取中…")}</div>}
            {rows.map((r) => (
              <details key={r.key} className="group">
                <summary className="flex cursor-pointer list-none flex-col gap-1 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} />
                      <span className="truncate text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{r.apName}</span>
                      <span className="u5-mono shrink-0 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{BAND_LABEL[r.band]}</span>
                    </div>
                    {evalBadge(r)}
                  </div>
                  <div className="u5-mono flex items-center justify-between gap-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                    <span>{chText(r)}</span>
                    <span className="inline-flex items-center gap-1 text-[var(--u5-ink-3)]">
                      <span>{tr("{0} 台", r.radio.client_count ?? r.clients.length)}</span>
                      <ChevronRight size={12} className="transition-transform group-open:rotate-90" />
                    </span>
                  </div>
                </summary>
                <div className="u5-mono mb-3 grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-[var(--u5-r-panel)] bg-[var(--u5-subtle)]/70 px-3 py-2.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] [overflow-wrap:anywhere]">
                  <span className="col-span-2">{subText(r)}</span>
                  <span>{tr("平均信号 {0}", r.avgSignal != null ? `${r.avgSignal} dBm` : "—")}</span>
                  <span>{tr("最高协商 {0}", r.maxLink != null ? `${r.maxLink} Mbps` : "—")}</span>
                  <span className={`col-span-2 ${r.overlapWith.length ? "text-[var(--u5-warn)]" : ""}`}>{tr("同频重叠 {0}", overlapText(r))}</span>
                </div>
              </details>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto px-4 pb-4 lg:px-0 lg:pb-0">
            <table className="u5-table w-full table-fixed">
              <colgroup>
                <col style={{ width: "21%" }} />
                <col style={{ width: "8%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "7%" }} />
                <col style={{ width: "10%" }} />
                <col style={{ width: "11%" }} />
                <col style={{ width: "17%" }} />
                <col style={{ width: "12%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th>{tr("AP 与接口")}</th>
                  <th>{tr("频段")}</th>
                  <th>{tr("信道 / 频宽")}</th>
                  <th>{tr("终端##表头")}</th>
                  <th>{tr("平均信号")}</th>
                  <th>{tr("最高协商")}</th>
                  <th>{tr("同频重叠")}</th>
                  <th className="text-right">{tr("评估")}</th>
                </tr>
              </thead>
              <tbody>
                {!rows.length ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-[var(--u5-ink-3)]">
                      {data ? tr("暂无射频数据") : tr("读取中…")}
                    </td>
                  </tr>
                ) : (
                  rows.map((r) => (
                    <tr key={r.key}>
                      <td>
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} />
                          <span className="truncate font-medium text-[var(--u5-ink)]" title={r.apName}>{r.apName}</span>
                        </div>
                        <div className="u5-mono truncate pl-4 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]" title={subText(r)}>{subText(r)}</div>
                      </td>
                      <td className="u5-mono whitespace-nowrap">{BAND_LABEL[r.band]}</td>
                      <td className="u5-mono whitespace-nowrap font-medium">{chText(r)}</td>
                      <td className="u5-mono whitespace-nowrap">{r.radio.client_count ?? r.clients.length}</td>
                      <td className={`u5-mono whitespace-nowrap ${wifiSignalTextClass(r.avgSignal)}`}>{r.avgSignal != null ? `${r.avgSignal} dBm` : "—"}</td>
                      <td className="u5-mono whitespace-nowrap font-medium text-[var(--u5-ink)]">{r.maxLink != null ? `${r.maxLink.toLocaleString()} Mbps` : "—"}</td>
                      <td className={`truncate ${r.overlapWith.length ? "text-[var(--u5-warn)]" : ""}`} title={overlapText(r)}>{overlapText(r)}</td>
                      <td className="text-right">{evalBadge(r)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
        <div className="lg:mt-2">{notes}</div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-6">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2 lg:gap-6">
          <div className={`u5-m-card p-4 lg:p-0 ${flat}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="u5-sec-title">{tr("频谱与信道")}</span>
              {compact ? (
                <div className="w-[164px]">
                  <OutlineSeg
                    ariaLabel={tr("频谱频段切换")}
                    value={specBand}
                    onChange={setSpecBand}
                    options={[
                      { id: "5g", label: "5 GHz" },
                      { id: "2.4g", label: "2.4 GHz" },
                    ]}
                  />
                </div>
              ) : (
                <CapsuleSeg
                  ariaLabel={tr("频谱频段切换")}
                  value={specBand}
                  onChange={setSpecBand}
                  options={[
                    { id: "5g", label: "5 GHz" },
                    { id: "2.4g", label: "2.4 GHz" },
                  ]}
                />
              )}
            </div>
            <SpectrumChart
              band={specBand}
              compact={compact}
              radios={rows
                .filter((r) => r.band === specBand && r.radio.channel > 0)
                .map((r) => ({ key: r.key.replace(/[^a-z0-9]/gi, ""), name: r.apName, channel: r.radio.channel, widthMhz: r.radio.width_mhz, color: r.color }))}
            />
          </div>

          {history.length >= 2 && (
            <div className={`u5-m-card grid grid-cols-1 gap-5 p-4 md:grid-cols-2 lg:!border-t lg:!border-[var(--u5-hairline)] lg:px-0 lg:pb-0 lg:pt-5 ${flat}`}>
              <div className="min-w-0">
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[length:var(--u5-fs-sm)]">
                  <span className="font-semibold text-[var(--u5-ink)]">{tr("24h {0} 平均信号", BAND_LABEL[specBand])}</span>
                  <span className={`u5-mono font-medium ${wifiSignalTextClass(lastSignal)}`}>{tr("当前 {0}", lastSignal != null ? `${lastSignal} dBm` : "—")}</span>
                </div>
                <SignalTrendChart values={hist.map((h) => h.signal)} xLabels={histLabels} />
              </div>
              <div className="min-w-0">
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[length:var(--u5-fs-sm)]">
                  <span className="font-semibold text-[var(--u5-ink)]">{tr("24h {0} 在线终端数", BAND_LABEL[specBand])}</span>
                  <span className="u5-mono font-medium text-[var(--u5-ink-2)]">{tr("当前 {0}", lastClients != null ? tr("{0} 台", lastClients) : "—")}</span>
                </div>
                <CountBarChart values={hist.map((h) => h.clients)} xLabels={histLabels} />
              </div>
            </div>
          )}
        </div>

        <div className={`u5-m-card flex flex-col gap-3 p-4 lg:p-0 ${flat}`}>
          <div className="flex items-center justify-between">
            <span className="u5-sec-title">{tr("无线健康诊断")}</span>
            <span className={`text-[length:var(--u5-fs-sm)] font-semibold ${healthy ? "text-[var(--u5-ok)]" : "text-[var(--u5-warn)]"}`}>
              {healthy ? tr("优秀") : tr("需关注")}
            </span>
          </div>
          {overlapCount > 0 && (
            <div className="rounded-[var(--u5-r-panel)] bg-[var(--u5-warn-soft)] px-3 py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-warn)]">
              {tr("两台子路由的信道有重叠，会互相抢占空口，建议把其中一台换到不重叠的信道。")}
            </div>
          )}
          <div className="flex flex-col gap-1.5 py-1">
            <div className="flex items-center justify-between gap-2 text-[length:var(--u5-fs-sm)]">
              <span className="font-medium text-[var(--u5-ink)]">{tr("信号分布")}</span>
              <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("在线 {0} 台 / RSSI 采样 {1} 台", wifi.length, sampled)}</span>
            </div>
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--u5-subtle)]">
              <div style={{ width: `${(tiers.excellent / denom) * 100}%` }} className="bg-[var(--u5-ok)]" />
              <div style={{ width: `${(tiers.good / denom) * 100}%` }} className="bg-[var(--u5-ok)]/55" />
              <div style={{ width: `${(tiers.fair / denom) * 100}%` }} className="bg-[var(--u5-warn)]" />
              <div style={{ width: `${(tiers.poor / denom) * 100}%` }} className="bg-[var(--u5-bad)]" />
            </div>
            <div className="u5-mono flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[var(--u5-ok)]" />{tr("极佳 {0}", tiers.excellent)}</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[var(--u5-ok)]/55" />{tr("良好 {0}", tiers.good)}</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[var(--u5-warn)]" />{tr("偏弱 {0}", tiers.fair)}</span>
              {tiers.poor > 0 && (
                <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[var(--u5-bad)]" />{tr("临界 {0}", tiers.poor)}</span>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-1 border-t border-[var(--u5-hairline)] pt-2.5 text-[length:var(--u5-fs-sm)]">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-medium text-[var(--u5-ink)]">{tr("弱信号终端 (<-65 dBm)")}</span>
              <span className={`u5-mono ${weak.length ? "text-[var(--u5-warn)]" : "text-[var(--u5-ok)]"}`}>{tr("{0} 台", weak.length)}</span>
            </div>
            {!weak.length ? (
              <div className="text-[var(--u5-ink-3)]">{sampled ? tr("全部优于 -65 dBm") : tr("暂无终端信号数据")}</div>
            ) : (
              weak.slice(0, 6).map((c) => (
                <a
                  key={c.id}
                  href={clientHref(c)}
                  onClick={(e) => openClient(e, c)}
                  className="flex items-center justify-between gap-2 rounded-[var(--u5-r-sm)] px-2 py-1.5 hover:bg-[var(--u5-hover)]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)]">
                      <DeviceIcon kind={c.kind} mac={c.mac} ip={c.ip} name={c.alias || c.name} size={18} />
                    </span>
                    <span className="truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{c.alias || c.name}</span>
                  </span>
                  <span className={`u5-mono shrink-0 font-medium ${wifiSignalTextClass(c.signalDbm)}`}>{c.signalDbm} dBm</span>
                </a>
              ))
            )}
          </div>
        </div>
      </div>

      <div className={`u5-m-card lg:!border-t lg:!border-[var(--u5-hairline)] lg:pt-5 ${flat}`}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 px-4 pt-4 lg:px-0 lg:pt-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="u5-sec-title">{tr("无线终端信号")}</span>
            <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("{0} 台", filtered.length)}</span>
          </div>
          {compact ? (
            <div className="w-full">
              <OutlineSeg
                ariaLabel={tr("无线终端频段筛选")}
                value={filter}
                onChange={setFilter}
                options={[
                  { id: "all", label: tr("全部") },
                  { id: "5g", label: "5G" },
                  { id: "2.4g", label: "2.4G" },
                  { id: "weak", label: tr("弱信号") },
                ]}
              />
            </div>
          ) : (
            <CapsuleSeg
              ariaLabel={tr("无线终端频段筛选")}
              value={filter}
              onChange={setFilter}
              options={[
                { id: "all", label: tr("全部 {0}", wifi.length) },
                { id: "5g", label: `5G ${w5.length}` },
                { id: "2.4g", label: `2.4G ${w24.length}` },
                { id: "weak", label: tr("弱信号 {0}", weak.length) },
              ]}
            />
          )}
        </div>
        {compact ? (
          <div className="divide-y divide-[var(--u5-hairline)] px-4 pb-1">
            {!filtered.length && <p className="py-5 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{wifi.length ? tr("无匹配终端") : tr("暂无终端信号数据")}</p>}
            {filtered.map((c) => {
              const dbm = dbmOf(c);
              return (
                <details key={c.id} className="group text-[length:var(--u5-fs-sm)]">
                  <summary className="flex cursor-pointer list-none items-center gap-3 py-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)]">
                      <DeviceIcon kind={c.kind} mac={c.mac} ip={c.ip} name={c.alias || c.name} size={20} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[length:var(--u5-fs-md)] font-medium text-[var(--u5-ink)]">{c.alias || c.name}</div>
                      <div className="u5-mono mt-0.5 truncate text-[length:var(--u5-fs-sm)] uppercase text-[var(--u5-ink-3)]">{c.band || "—"}</div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-0.5">
                      <span className={`u5-mono inline-flex items-center whitespace-nowrap font-medium ${wifiSignalTextClass(dbm)}`}>
                        {dbm != null ? (
                          <>
                            <SignalBars dbm={dbm} />
                            {dbm} dBm
                          </>
                        ) : (
                          "—"
                        )}
                      </span>
                      <span className="u5-mono whitespace-nowrap text-[length:var(--u5-fs-xs)]">
                        <span className="text-[var(--rate-up)]">↑ {fmtCompactRate(c.txMbps)}</span>{" "}
                        <span className="text-[var(--rate-down)]">↓ {fmtCompactRate(c.rxMbps)}</span>
                      </span>
                    </div>
                    <ChevronRight size={13} aria-hidden="true" className="shrink-0 text-[var(--u5-ink-3)] transition-transform group-open:rotate-90" />
                  </summary>
                  <div className="mb-3 ml-12 flex flex-col gap-1.5 rounded-[var(--u5-r-panel)] bg-[var(--u5-subtle)]/70 px-3 py-2.5 text-[var(--u5-ink-2)] [overflow-wrap:anywhere]">
                    <div className="flex items-center justify-between gap-2">
                      <span>{apLabel(c)} / {ssidOf(c) || "—"}</span>
                      <span className="u5-mono shrink-0">{tr("协商速率 {0}", c.linkSpeedMbps ? `${c.linkSpeedMbps} Mbps` : "—")}</span>
                    </div>
                    <a href={clientHref(c)} onClick={(e) => openClient(e, c)} className="min-h-8 font-medium text-[var(--u5-blue)]">
                      {tr("查看终端详情 ({0}) →", c.ip)}
                    </a>
                  </div>
                </details>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto px-3.5 pb-3.5 lg:px-0 lg:pb-0">
            <table className="u5-table w-full table-fixed">
              <colgroup>
                <col style={{ width: "25%" }} />
                <col style={{ width: "24%" }} />
                <col style={{ width: "8%" }} />
                <col style={{ width: "12%" }} />
                <col style={{ width: "17%" }} />
                <col style={{ width: "14%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th>{tr("无线终端")}</th>
                  <th>{tr("接入节点与 SSID")}</th>
                  <th>{tr("频段")}</th>
                  <th>{tr("协商速率")}</th>
                  <th>{tr("信号强度")}</th>
                  <th className="text-right">{tr("实时速率")}</th>
                </tr>
              </thead>
              <tbody>
                {!filtered.length ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                      {wifi.length ? tr("无匹配终端") : tr("暂无终端信号数据")}
                    </td>
                  </tr>
                ) : (
                  filtered.map((c) => {
                    const dbm = dbmOf(c);
                    return (
                      <tr key={c.id} className="cursor-pointer" onClick={(e) => openClient(e, c)}>
                        <td>
                          <a href={clientHref(c)} onClick={(e) => e.preventDefault()} className="flex items-center gap-2.5">
                            <DeviceIcon kind={c.kind} mac={c.mac} ip={c.ip} name={c.alias || c.name} size={20} />
                            <span className="min-w-0">
                              <span className="block truncate font-medium text-[var(--u5-ink)]">{c.alias || c.name}</span>
                              <span className="u5-mono block text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{c.ip}</span>
                            </span>
                          </a>
                        </td>
                        <td>
                          <div className="truncate text-[var(--u5-ink)]">{apLabel(c)}</div>
                          <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{ssidOf(c) || "—"}</div>
                        </td>
                        <td className="u5-mono whitespace-nowrap uppercase text-[var(--u5-ink-2)]">{c.band || "—"}</td>
                        <td className="u5-mono whitespace-nowrap text-[var(--u5-ink)]">{c.linkSpeedMbps ? `${c.linkSpeedMbps} Mbps` : "—"}</td>
                        <td className="u5-mono whitespace-nowrap">
                          {dbm != null ? (
                            <span className="inline-flex items-center gap-2">
                              <span className={`inline-flex items-center ${wifiSignalTextClass(dbm)}`}>
                                <SignalBars dbm={dbm} />
                                {dbm} dBm
                              </span>
                              <span className={`rounded-full px-1.5 py-0.5 text-[length:var(--u5-fs-xs)] font-medium ${signalBadgeClass(dbm)}`}>{wifiSignalLabel(dbm)}</span>
                            </span>
                          ) : (
                            <span className="text-[var(--u5-ink-3)]">—</span>
                          )}
                        </td>
                        <td className="u5-mono whitespace-nowrap text-right text-[length:var(--u5-fs-sm)]">
                          <span className="text-[var(--rate-up)]">↑{fmtCompactRate(c.txMbps)}</span>{" "}
                          <span className="text-[var(--rate-down)]">↓{fmtCompactRate(c.rxMbps)}</span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
