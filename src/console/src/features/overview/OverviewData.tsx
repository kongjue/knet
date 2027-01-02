import { useEffect, useMemo, useState } from "react";
import { zte } from "../../engine/zteApi";
import { useCapabilities } from "../../engine/capabilities";
import { tr } from "../../i18n";
import type { NetworkSnapshot } from "../../types/network";
import { useHistoryMetrics } from "../../hooks/useMetrics";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import {
  buildFixed24hChart,
  buildLiveWanChart,
  formatLocalClock,
  type OverviewActivityChartModel,
  type OverviewActivityMode,
} from "./wanHistory";

const ACTIVITY_MODE_KEY = "knet-overview-activity-mode";

export type { OverviewActivityMode };

export function useOverviewActivityMode(): [OverviewActivityMode, (next: OverviewActivityMode) => void] {
  const [mode, setModeState] = useState<OverviewActivityMode>(() => {
    try {
      const saved = window.localStorage.getItem(ACTIVITY_MODE_KEY);
      if (saved === "live" || saved === "24h") return saved;
    } catch {
      // Ignore storage access errors in restricted environments.
    }
    return "24h";
  });

  const setMode = (next: OverviewActivityMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(ACTIVITY_MODE_KEY, next);
    } catch {
      // Ignore storage write errors.
    }
  };

  return [mode, setMode];
}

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
  return formatLocalClock(at, seconds);
}

export function useWanChart(snap: NetworkSnapshot, mode: OverviewActivityMode = "24h"): OverviewActivityChartModel {
  const caps = useCapabilities();
  const history = useHistoryMetrics();
  const compact = useCompactLayout();

  const capWanNames = (caps.data?.device?.ports ?? [])
    .filter((p) => p.role === "wan" || p.role === "wan2")
    .map((p) => p.name.toLowerCase());
  const snapWanNames = snap.ports
    .filter((p) => p.role === "WAN1" || p.role === "WAN2")
    .map((p) => p.id.toLowerCase());
  const wanNamesKey = [...new Set(capWanNames.length > 0 ? capWanNames : snapWanNames)]
    .sort()
    .join(",");

  return useMemo(() => {
    if (mode === "live") {
      return buildLiveWanChart(snap.wanRates, { compact, translate: tr });
    }
    const wanNames = new Set(wanNamesKey ? wanNamesKey.split(",") : []);
    return buildFixed24hChart(history.data?.ports, wanNames, history.readAt, {
      compact,
      loaded: history.data !== null,
      failed: history.failed,
      translate: tr,
    });
  }, [mode, snap.wanRates, history.data, history.readAt, history.failed, wanNamesKey, compact]);
}
