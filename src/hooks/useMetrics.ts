import { useEffect, useState } from "react";

export interface PortSample { at: string; rx_bps: number; tx_bps: number }
export interface PortMetrics {
  name: string;
  link: boolean;
  speed_mbps?: number;
  /** Received by the router: a LAN device's upload, a WAN line's download. */
  rx_bps: number;
  tx_bps: number;
  rates_valid: boolean;
  errors: number;
  history?: PortSample[];
}
export interface LineSlot { at: string; samples: number; offline: number; peak_ms: number }
export interface LineProbe { id: string; label: string; host: string; latency_ms?: number; lost: boolean; skipped?: boolean; via?: string }
export interface LineMetrics {
  id: string;
  label: string;
  iface: string;
  up: boolean;
  state?: string;
  ipv4?: string;
  public: boolean;
  ipv6?: string;
  carrier?: string;
  reconnects: number;
  slots: LineSlot[];
  probes: LineProbe[];
}
export interface Metrics {
  since: string;
  temp_c?: number;
  /** One reading per five minutes over the last day; only with history. */
  temps?: { at: string; c: number }[];
  cores: number[];
  load: number[];
  ports: PortMetrics[];
  lines: LineMetrics[];
}

/** One poller per kind, shared by every component on screen, idle while the tab is hidden. */
function poller(path: string, every: number) {
  let last: Metrics | null = null;
  let timer = 0;
  let busy = false;
  const listeners = new Set<(m: Metrics) => void>();
  const tick = async () => {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const res = await fetch(path);
      if (res.ok) {
        const m = (await res.json()) as Metrics;
        last = { ...m, cores: m.cores ?? [], load: m.load ?? [], ports: m.ports ?? [], lines: m.lines ?? [] };
        listeners.forEach((l) => l(last!));
      }
    } catch {
      /* keeps the last sample; the next tick retries */
    } finally {
      busy = false;
    }
  };
  return {
    get: () => last,
    subscribe(l: (m: Metrics) => void) {
      listeners.add(l);
      if (listeners.size === 1) {
        void tick();
        timer = window.setInterval(tick, every);
        document.addEventListener("visibilitychange", tick);
      }
      return () => {
        listeners.delete(l);
        if (listeners.size) return;
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", tick);
      };
    },
  };
}

const live = poller("/api/v1/metrics", 5_000);
const past = poller("/api/v1/metrics?history=1", 300_000);

export function useMetrics(history = false): Metrics | null {
  const source = history ? past : live;
  const [value, setValue] = useState(source.get);
  useEffect(() => source.subscribe(setValue), [source]);
  return value;
}
