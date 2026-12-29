import { useEffect, useState } from "react";
import { zte } from "../../engine/zteApi";
import { useCapabilities } from "../../engine/capabilities";
import { tr } from "../../i18n";
import type { NetworkSnapshot } from "../../types/network";
import { useMetrics } from "../../hooks/useMetrics";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { CapsuleSeg, rateSpanLabel } from "../../components/v5/ConsolePrimitives";

export function useReport<T>(path: string) {
  const [data, setData] = useState<T>();
  useEffect(() => {
    if (!path) {
      setData(undefined);
      return;
    }
    const controller = new AbortController();
    const read = () => {
      if (!document.hidden) void zte<T>(path, "GET", undefined, controller.signal)
        .then(setData).catch(() => setData(undefined));
    };
    read();
    const timer = window.setInterval(read, 60000);
    document.addEventListener("visibilitychange", read);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [path]);
  return data;
}

interface RadioReport {
  aps: { mac: string; ip: string; radios?: { band: string; channel: number; width_mhz?: number }[] }[];
}
export function useChannels() {
  const report = useReport<RadioReport>("ap-report");
  return (ap: NetworkSnapshot["apNodes"][number]) => {
    const match = report?.aps?.find(a => a.mac && a.mac.toUpperCase() === ap.mac?.toUpperCase())
      ?? report?.aps?.find(a => a.ip && a.ip === ap.ip);
    return match?.radios?.filter(r => r.channel > 0).map(r =>
      r.band + " CH " + r.channel + (r.width_mhz ? " / " + r.width_mhz + " MHz" : "")
    ).join(" · ");
  };
}

export function clock(at: number, seconds = false) {
  if (!Number.isFinite(at)) return "";
  return new Date(at).toTimeString().slice(0, seconds ? 8 : 5);
}

export function useWanChart(snap: NetworkSnapshot) {
  const caps = useCapabilities();
  const history = useMetrics(true);
  const compact = useCompactLayout();
  const [range, select] = useState("live");
  const capWanNames = new Set(
    (caps.data?.device?.ports ?? [])
      .filter((p) => p.role === "wan" || p.role === "wan2")
      .map((p) => p.name.toLowerCase()),
  );
  const snapWanNames = new Set(
    snap.ports
      .filter((p) => p.role === "WAN1" || p.role === "WAN2")
      .map((p) => p.id.toLowerCase()),
  );
  const wanNames = capWanNames.size > 0 ? capWanNames : snapWanNames;
  const ports =
    history?.ports.filter((p) =>
      wanNames.size > 0 ? wanNames.has(p.name.toLowerCase()) : /^eth[01]$/.test(p.name),
    ) ?? [];
  const combined = new Map<number, { at: number; down: number; up: number; count: number }>();
  for (const port of ports) for (const p of port.history ?? []) {
    const at = Date.parse(p.at);
    if (!Number.isFinite(at) || p.rx_bps < 0 || p.tx_bps < 0) continue;
    const point = combined.get(at) ?? { at, down: 0, up: 0, count: 0 };
    point.down += p.rx_bps / 1e6;
    point.up += p.tx_bps / 1e6;
    point.count++;
    combined.set(at, point);
  }
  const past = [...combined.values()].filter(p => p.count === ports.length).sort((a,b) => a.at - b.at);
  const options = [{ id: "live", label: tr("实时") }];
  for (const h of [1, 6, 12, 24]) {
    if (past.length >= h * 12) options.push({ id: String(h), label: h + "h" });
  }
  if (past.length >= 2 && past.length < 288) options.push({ id: "all", label: tr("全部") });
  const active = !compact && options.some(o => o.id === range) ? range : "live";
  const points = active === "live"
    ? snap.wanRates.filter(p => Number.isFinite(p.at)).slice(-600).filter((_, i, all) => i >= all.findIndex(q => q.down >= 0 || q.up >= 0)).map(p => ({ at: p.at, down: p.down * 8e-6, up: p.up * 8e-6 }))
    : active === "all" ? past : past.slice(-Number(active) * 12);
  const span = (points.at(-1)?.at ?? 0) - (points[0]?.at ?? 0);
  const times = points.map(p => clock(p.at, span < 240000));
  const ticks = Math.min(5, points.length);
  const labels = [...new Set(Array.from({length: ticks}, (_,i) =>
    times[Math.round(i * (points.length - 1) / Math.max(1, ticks - 1))]))];
  // A series that just started repeats its samples until there is one for every bar.
  const wide = active === "live" && points.length > 0 && points.length < 120 ? Math.ceil((compact ? 60 : 120) / points.length) : 0;
  const rows = wide ? points.flatMap(p => Array<typeof p>(wide).fill(p)) : points;
  const live = active === "live" && !wide && points.length > 0
    ? { endAt: points.at(-1)!.at, stepMs: points.length > 1 ? Math.min(10000, span / (points.length - 1)) : 2000 } : undefined;
  return {
    live, down: rows.map(p => p.down), up: rows.map(p => p.up), times: rows.map(p => clock(p.at, span < 240000)),
    labels: active === "live" ? [...labels.slice(0, -1), tr("现在")] : labels,
    span: active === "live" ? rateSpanLabel(points) : tr("自 {0} 起", times[0]),
    controls: options.length > 1 && <CapsuleSeg ariaLabel={tr("吞吐时间范围")} options={options} value={active} onChange={select} />,
  };
}
