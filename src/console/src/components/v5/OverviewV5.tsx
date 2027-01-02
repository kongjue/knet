import { useOverviewActivityMode, useWanChart } from "../../features/overview/OverviewData";
import { useCallback, useMemo, useState } from "react";
import type { NetworkSnapshot } from "../../types/network";
import { createLiveBaseSnapshot } from "../../engine/liveAdapter";
import { dayBytesOf, useClientDayBytes } from "../clients/ClientUi";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import "../sr1010.css";
import { classifyWifiRssi, isWeakWifiRssi, wifiSignalColorVar } from "../../lib/signalTone";
import { fmtGb } from "./ConsolePrimitives";
import { OverviewDesktop } from "../../features/overview/OverviewDesktop";
import { OverviewMobile } from "../../features/overview/OverviewMobile";

interface OverviewV5Props {
  snap?: NetworkSnapshot;
  onOpenClients: () => void;
  onOpenClientDetail: (id: string) => void;
  onOpenTopology: () => void;
  onOpenHardware: () => void;
  onOpenDns: () => void;
  onOpenPlugins: () => void;
  onOpenEvents: () => void;
}

type OverviewClient = NetworkSnapshot["clients"][number];
const clientRate = (c: OverviewClient) => (c.rxMbps ?? 0) + (c.txMbps ?? 0);

const BASE_SNAP: NetworkSnapshot = createLiveBaseSnapshot();
const selectOverviewSlice = (s: TelemetryState) => ({
  router: s.snap.router,
  ports: s.snap.ports,
  apNodes: s.snap.apNodes,
  clients: s.snap.clients,
  zte: s.snap.zte,
  wanRates: s.snap.wanRates,
  throughputHistory: s.snap.throughputHistory,
  traffic24h: s.snap.traffic24h,
  systemEvents: s.snap.systemEvents,
  freshness: s.snap.freshness,
});

export function OverviewV5(props: OverviewV5Props) {
  const storeSlice = useTelemetrySlice(selectOverviewSlice, shallowEqual);
  const snap = useMemo<NetworkSnapshot>(
    () => props.snap ?? { ...BASE_SNAP, ...storeSlice },
    [props.snap, storeSlice],
  );
  const compact = useCompactLayout();
  const [wifiBand, setWifiBand] = useState<"2.4G" | "5G">("5G");
  // The router meters its uplinks and shares that total out per device, counted since midnight.
  const dayBytes = useClientDayBytes(true);
  const clientVolume = useCallback((c: OverviewClient) => dayBytesOf(dayBytes, c) ?? 0, [dayBytes]);
  const volumeText = useCallback((c: OverviewClient) => {
    const bytes = dayBytesOf(dayBytes, c);
    if (bytes === undefined) return "—";
    return bytes > 0 && bytes < 1048576 ? "<1 MB" : fmtGb(bytes / 1073741824);
  }, [dayBytes]);

  const onlineClients = useMemo(() => snap.clients.filter((c) => c.online), [snap.clients]);
  const wifiClients = useMemo(() => onlineClients.filter((c) => c.wireless), [onlineClients]);
  const upPorts = useMemo(() => snap.ports.filter((p) => p.status !== "down").length, [snap.ports]);
  const [activityMode, setActivityMode] = useOverviewActivityMode();
  const chartSeries = useWanChart(snap, activityMode);
  const todayGb = (snap.traffic24h?.total ?? 0) / 1073741824;

  const bandClients = useMemo(
    () => wifiClients.filter((c) => (wifiBand === "5G" ? c.band === "5g" : c.band !== "5g")),
    [wifiClients, wifiBand],
  );

  const signalDots = useMemo(
    () =>
      bandClients
        .filter((c) => typeof c.signalDbm === "number" && c.signalDbm < 0)
        .slice(0, 14)
        .map((c) => {
          const dbm = Math.max(-90, Math.min(-30, c.signalDbm ?? -60));
          return {
            id: c.id,
            name: c.alias || c.name,
            dbm,
            x: ((dbm + 90) / 60) * 100,
            col: wifiSignalColorVar(dbm),
          };
        }),
    [bandClients],
  );

  const activeTiles = useMemo(
    () => onlineClients.filter((c) => clientVolume(c) > 0 || clientRate(c) > 0).sort((a, b) => clientVolume(b) - clientVolume(a) || clientRate(b) - clientRate(a)).slice(0, 10),
    [onlineClients, clientVolume],
  );
  const topRateClients = useMemo(
    () => [...onlineClients].filter((c) => clientRate(c) > 0 || clientVolume(c) > 0).sort((a, b) => clientRate(b) - clientRate(a)).slice(0, 4),
    [onlineClients, clientVolume],
  );

  const measured = useMemo(
    () => bandClients.filter((c) => typeof c.signalDbm === "number" && c.signalDbm < 0),
    [bandClients],
  );
  const strongWifiCount = measured.filter((c) => {
    const tier = classifyWifiRssi(c.signalDbm);
    return tier === "excellent" || tier === "good";
  }).length;
  const mediumWifiCount = measured.filter((c) => classifyWifiRssi(c.signalDbm) === "fair").length;
  const weakWifiCount = measured.filter((c) => classifyWifiRssi(c.signalDbm) === "poor").length;
  const bandWeakCount = measured.filter((c) => isWeakWifiRssi(c.signalDbm)).length;

  const shared = {
    ...props, snap, activeTiles, upPorts, chartSeries, activityMode, onActivityModeChange: setActivityMode, todayGb, signalDots,
    weakWifiCount: bandWeakCount, clientVolume, volumeText,
  };
  if (compact) return <OverviewMobile {...shared} onlineCount={onlineClients.length} />;
  return (
    <OverviewDesktop
      {...shared}
      wifiBand={wifiBand}
      onWifiBandChange={setWifiBand}
      onlineClients={onlineClients}
      wifiClients={wifiClients}
      topRateClients={topRateClients}
      measuredWifiCount={measured.length}
      strongWifiCount={strongWifiCount}
      mediumWifiCount={mediumWifiCount}
      criticalWifiCount={weakWifiCount}
      clientRate={clientRate}
    />
  );
}
