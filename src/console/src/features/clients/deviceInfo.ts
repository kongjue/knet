import { useCallback, useContext, useEffect, useState } from "react";
import { LiveRefresh, pollVisible } from "../../engine/visiblePolling";
import { zte } from "../../engine/zteApi";
import { telemetryStore } from "../../store/telemetryStore";
import type { ClientDevice, DeviceKind } from "../../types/network";
import { fmtBytes, fmtGb } from "../../lib/format";

export interface DeviceInfo {
  mac: string;
  alias?: string;
  icon?: string;
  rate_source?: string;
  first_seen?: string;
  last_seen?: string;
  interface?: string;
  hostname?: string;
  online?: boolean;
  rx_bps?: number;
  tx_bps?: number;
  rx_bps_est?: number;
  tx_bps_est?: number;
  down?: number[];
  up?: number[];
}
export const icons: Record<string, [string, DeviceKind]> = {
  phone: ["手机", "phone"], laptop: ["笔记本", "laptop"], tablet: ["平板", "ipad"],
  tv: ["电视", "tv"], gamepad: ["游戏机", "console"], nas: ["NAS", "pc-tower"],
  speaker: ["音箱", "speaker"], watch: ["手表", "watch"], camera: ["摄像头", "camera"],
  light: ["灯具", "ceiling-light"], printer: ["打印机", "appliance"], smarthome: ["智能家居", "smart-hub"],
  iot: ["物联网", "iot"], router: ["路由器", "router-ap"], wired: ["有线设备", "ethernet-adapter"], wifi: ["无线设备", "mesh-ap"],
};
export type EnrichedClient = ClientDevice & { info?: DeviceInfo };
export function traffic(gb?: number) {
  return gb != null && gb < 1 ? fmtBytes(gb * 1073741824) : fmtGb(gb);
}

// Device counters can update independently of the WAN timestamp used by the shared adapter.
function append(history: number[] = [], bps?: number) {
  return typeof bps === "number" && bps >= 0 ? [...history.slice(-59), bps / 1e6] : [];
}

export function useDeviceInfo() {
  const live = useContext(LiveRefresh);
  const [info, setInfo] = useState(new Map<string, DeviceInfo>());
  const applyDevices = useCallback((devices: DeviceInfo[], resetHistory = false) => {
    setInfo(prev => new Map(devices.map(d => {
      const key = d.mac.toLowerCase();
      const last = prev.get(key);
      const prior = resetHistory || last?.rate_source !== d.rate_source ? undefined : last;
      const wifi = d.rate_source === "wifi";
      const down = d.online ? append(prior?.down, wifi ? d.rx_bps : d.rx_bps_est) : [];
      const up = d.online ? append(prior?.up, wifi ? d.tx_bps : d.tx_bps_est) : [];
      return [key, { ...d, down, up }];
    })));
  }, []);
  useEffect(() => {
    let request: AbortController;
    return pollVisible(async (_, hiddenMs) => {
      request = new AbortController();
      const { devices } = await zte<{ devices: DeviceInfo[] }>("devices", "GET", undefined, request.signal);
      applyDevices(devices, Boolean(hiddenMs));
    }, () => request?.abort(), 5000, live);
  }, [live, applyDevices]);
  const refresh = useCallback(async () => {
    const { devices } = await zte<{ devices: DeviceInfo[] }>("devices", "GET");
    applyDevices(devices, false);
    return devices;
  }, [applyDevices]);
  async function updateIcon(mac: string, icon: string, opts?: { refresh?: boolean }) {
    await zte("devices/" + encodeURIComponent(mac), "PATCH", { icon });
    const key = mac.toLowerCase();
    setInfo(prev => new Map(prev).set(key, { ...prev.get(key), mac, icon }));
    if (opts?.refresh !== false) void telemetryStore.refreshNow();
  }
  return { info, updateIcon, refresh };
}
