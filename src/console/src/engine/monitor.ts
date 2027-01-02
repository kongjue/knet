import { tr } from "../i18n/index.ts";
import { isValidNum } from "../lib/format.ts";
import { groupKey } from "./groupKey.ts";
import type { NetworkSnapshot, RateSample } from "../types/network.ts";

export function subscriptionOrder(proxies: Record<string, { all?: string[] }>) {
  if (!proxies || typeof proxies !== "object") return [];
  const keys = Object.keys(proxies);
  const globalAll = Array.isArray(proxies.GLOBAL?.all)
    ? proxies.GLOBAL.all.filter((name): name is string => typeof name === "string")
    : [];
  // GLOBAL contains individual servers too. The group parser filters them
  // later. Append unlisted entries once for custom GLOBAL configurations.
  return [...new Set([...globalAll, ...keys])].filter(
    name => name !== "GLOBAL" && Object.hasOwn(proxies, name)
  );
}

function selectionPath(start: string, selections: Map<string, string>) {
  const chain: string[] = [];
  let current = start;
  while (current) {
    if (chain.includes(current)) return [...chain, tr("循环引用")];
    chain.push(current);
    current = selections.get(current) ?? "";
  }
  return chain;
}

export function mainPath(mode: string, selections: Map<string, string>) {
  if (mode === "direct") return ["DIRECT"];
  const root = mode === "global" ? "GLOBAL" : [...selections.keys()].find(k => groupKey(k) === "proxy");
  return root && selections.has(root) ? selectionPath(root, selections) : [];
}

const rateCapacity = 1200;

function sameRatePoint(a: RateSample, b: RateSample): boolean {
  return Object.is(a.at, b.at) && Object.is(a.up, b.up) && Object.is(a.down, b.down);
}

function isValidRatePoint(p: unknown): p is RateSample {
  if (!p || typeof p !== "object") return false;
  const r = p as Partial<RateSample>;
  return Number.isFinite(r.at) && Number.isFinite(r.up) && Number.isFinite(r.down);
}

// The frequent response contains only a tail. A reset or a non-overlapping
// tail starts a new series, so a counter reset never joins unrelated runs.
export function mergeRates(previous: RateSample[], incoming: RateSample[] = []) {
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return previous.length === 0 ? previous : [];
  }
  const incomingList: unknown[] = incoming;
  const valid: RateSample[] = incomingList.every(isValidRatePoint)
    ? incoming
    : incomingList.filter(isValidRatePoint);
  if (valid.length === 0) return previous.length === 0 ? previous : [];

  const overlap = previous.findIndex((p) => p.at === valid[0].at);
  // A delayed tail can overlap even at index zero. Only a disjoint tail can reset the clock.
  if (overlap >= 0 && valid[valid.length - 1].at < previous[previous.length - 1].at) return previous;
  if (overlap <= 0) {
    const next = valid.slice(-rateCapacity);
    if (
      overlap === 0 &&
      previous.length === next.length &&
      previous.every((p, i) => sameRatePoint(p, next[i]))
    ) {
      return previous;
    }
    return next;
  }
  const start = Math.max(0, overlap + valid.length - rateCapacity);
  if (
    start === 0 &&
    overlap + valid.length === previous.length &&
    valid.every((p, i) => sameRatePoint(previous[overlap + i], p))
  ) {
    return previous;
  }
  return previous.slice(start, overlap).concat(valid);
}

const HOUR_LABEL_FMT = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const hourLabelCache = new Map<number, string>();

function formatHourBucketLabel(hourBucket: number): string {
  const cached = hourLabelCache.get(hourBucket);
  if (cached !== undefined) return cached;
  const label = HOUR_LABEL_FMT.format(hourBucket * 3600000);
  if (hourLabelCache.size >= 128) hourLabelCache.clear();
  hourLabelCache.set(hourBucket, label);
  return label;
}

export function observedHours(at: number, hours: {hour: number; samples: number; online: number; maxLatency: number}[]): NetworkSnapshot["ispTimeline"] {
  const hourMap = hours.length > 0 ? new Map(hours.map((item) => [item.hour, item])) : undefined;
  const baseHour = Math.floor(at / 3600000) - 23;
  return Array.from({length: 24}, (_, idx) => {
    const hour = baseHour + idx;
    const h = hourMap?.get(hour);
    const samples = h && h.samples > 0 ? h.samples : 0;
    const online = h ? Math.max(0, Math.min(samples, h.online)) : 0;
    const offlineSamples = Math.max(0, samples - online);
    let status: NetworkSnapshot["ispTimeline"][number]["status"];
    if (!h || samples <= 0) {
      status = "unknown";
    } else if (offlineSamples > 0) {
      // WAN probes run every 15s (240/hr). Grade by offline sample count so
      // partial hours (e.g. right after top-of-hour) never misclassify 1 redial
      // as a full outage, while real multi-minute drops (>=6 samples / ~90s)
      // always surface as outage.
      if (online === 0 || offlineSamples >= 6) {
        status = "outage";
      } else if (offlineSamples <= 2 && h.maxLatency <= 60) {
        status = "minor";
      } else {
        status = "degraded";
      }
    } else if (h.maxLatency <= 0) {
      status = "unknown";
    } else if (h.maxLatency > 60) {
      status = "degraded";
    } else {
      status = "healthy";
    }
    const latencyMs = h && isValidNum(h.maxLatency) && h.maxLatency > 0 ? h.maxLatency : undefined;
    return {
      hourLabel: formatHourBucketLabel(hour),
      status,
      ...(latencyMs !== undefined ? { latencyMs } : {}),
      wanUsed: "WAN1",
      ...(samples > 0 ? { samples } : {}),
      ...(offlineSamples > 0 ? { offlineSamples } : {}),
    };
  });
}
