import type { PortMetrics } from "../../hooks/useMetrics";

export const WAN_HISTORY_STEP_MS = 300_000;
export const WAN_HISTORY_SLOTS = 288;
export const WAN_LIVE_MAX_POINTS = 360;

export type OverviewActivityMode = "live" | "24h";

export interface WanHistoryPoint {
  at: number;
  down: number;
  up: number;
}

export interface LiveRateInput {
  at: number;
  down: number;
  up: number;
}

export interface WanClockFormatter {
  formatTime: (at: number, seconds?: boolean) => string;
  dayKey: (at: number) => string;
}

export type TranslateFn = (text: string, ...args: (string | number)[]) => string;

const isValidRate = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function formatLocalClock(at: number, seconds = false): string {
  if (!Number.isFinite(at)) return "";
  const d = new Date(at);
  const base = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return seconds ? `${base}:${pad2(d.getSeconds())}` : base;
}

export function localDayKey(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export const defaultClockFormatter: WanClockFormatter = {
  formatTime: (at, seconds = false) => formatLocalClock(at, seconds),
  dayKey: localDayKey,
};

export function createTimeZoneFormatter(timeZone: string): WanClockFormatter {
  const timeFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const timeSecFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const dateFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return {
    formatTime: (at, seconds = false) => {
      if (!Number.isFinite(at)) return "";
      const parts = (seconds ? timeSecFmt : timeFmt).formatToParts(new Date(at));
      const h = parts.find((p) => p.type === "hour")?.value ?? "00";
      const m = parts.find((p) => p.type === "minute")?.value ?? "00";
      const hh = h === "24" ? "00" : h;
      if (!seconds) return `${hh}:${m}`;
      const s = parts.find((p) => p.type === "second")?.value ?? "00";
      return `${hh}:${m}:${s}`;
    },
    dayKey: (at) => {
      const parts = dateFmt.formatToParts(new Date(at));
      const y = parts.find((p) => p.type === "year")?.value ?? "0000";
      const m = parts.find((p) => p.type === "month")?.value ?? "00";
      const d = parts.find((p) => p.type === "day")?.value ?? "00";
      return `${y}-${m}-${d}`;
    },
  };
}

export interface WanHistoryResult {
  slots: (WanHistoryPoint | null)[];
  start: number;
  end: number;
  count: number;
  expected: number;
  firstAt: number | null;
  lastAt: number | null;
  peakDown: number;
  peakUp: number;
}

/**
 * Aligns completed 5-minute WAN port history buckets onto a fixed rolling 24h
 * timeline `[end - 24h, end)`.
 *
 * Dual-WAN ports are intersected by exact server bucket timestamp before
 * summing, so partial or misaligned ticks are never added or fabricated.
 * Missing slots stay `null` in place.
 */
export function wanHistory(
  ports: PortMetrics[] | null | undefined,
  names: Set<string>,
  now: number,
): WanHistoryResult {
  const slots = Array<WanHistoryPoint | null>(WAN_HISTORY_SLOTS).fill(null);
  if (!Number.isFinite(now) || now <= 0) {
    return {
      slots,
      start: 0,
      end: 0,
      count: 0,
      expected: WAN_HISTORY_SLOTS,
      firstAt: null,
      lastAt: null,
      peakDown: -1,
      peakUp: -1,
    };
  }
  const end = Math.floor(now / WAN_HISTORY_STEP_MS) * WAN_HISTORY_STEP_MS;
  const start = end - WAN_HISTORY_SLOTS * WAN_HISTORY_STEP_MS;
  const portList = Array.isArray(ports) ? ports : [];
  const normalizedNames = [...names]
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);

  if (normalizedNames.length === 0 || portList.length === 0) {
    return {
      slots,
      start,
      end,
      count: 0,
      expected: WAN_HISTORY_SLOTS,
      firstAt: null,
      lastAt: null,
      peakDown: -1,
      peakUp: -1,
    };
  }

  const lines = normalizedNames.map((name) => {
    const line = new Map<number, WanHistoryPoint>();
    for (const port of portList) {
      if (port?.name?.toLowerCase() !== name || !Array.isArray(port.history)) continue;
      for (const p of port.history) {
        const at = typeof p?.at === "string" ? Date.parse(p.at) : NaN;
        if (!(at >= start && at < end) || !isValidRate(p.rx_bps) || !isValidRate(p.tx_bps)) {
          continue;
        }
        line.set(at, { at, down: p.rx_bps / 1e6, up: p.tx_bps / 1e6 });
      }
    }
    return line;
  });

  for (const at of lines[0].keys()) {
    if (!lines.every((line) => line.has(at))) continue;
    const index = Math.floor((at - start) / WAN_HISTORY_STEP_MS);
    if (index < 0 || index >= WAN_HISTORY_SLOTS) continue;
    if ((slots[index]?.at ?? -Infinity) > at) continue;
    let down = 0;
    let up = 0;
    for (const line of lines) {
      const sample = line.get(at)!;
      down += sample.down;
      up += sample.up;
    }
    slots[index] = { at, down, up };
  }

  let count = 0;
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  let peakDown = -1;
  let peakUp = -1;
  for (const point of slots) {
    if (!point) continue;
    count++;
    if (firstAt === null) firstAt = point.at;
    lastAt = point.at;
    if (point.down > peakDown) peakDown = point.down;
    if (point.up > peakUp) peakUp = point.up;
  }

  return {
    slots,
    start,
    end,
    count,
    expected: WAN_HISTORY_SLOTS,
    firstAt,
    lastAt,
    peakDown,
    peakUp,
  };
}

export function formatDatedClock(
  at: number,
  refNow: number,
  translate: TranslateFn,
  fmt: WanClockFormatter = defaultClockFormatter,
): string {
  if (!Number.isFinite(at)) return "";
  const time = fmt.formatTime(at);
  if (!Number.isFinite(refNow) || refNow <= 0) return time;
  return fmt.dayKey(at) !== fmt.dayKey(refNow) ? translate("昨日 {0}", time) : time;
}

/**
 * Generates evenly spaced axis labels across the fixed rolling 24h window.
 * Mobile uses 4 ticks (8h steps) and desktop uses 5 ticks (6h steps).
 */
export function buildFixed24hAxis(
  start: number,
  end: number,
  refNow: number,
  compact: boolean,
  translate: TranslateFn,
  fmt: WanClockFormatter = defaultClockFormatter,
): string[] {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end <= start) {
    return [];
  }
  const ticks = compact ? 4 : 5;
  const span = end - start;
  return Array.from({ length: ticks }, (_, i) => {
    const at = start + (span * i) / (ticks - 1);
    return i === 0 ? formatDatedClock(at, refNow, translate, fmt) : fmt.formatTime(at);
  });
}

export function formatSampleCoverage(
  firstAt: number | null,
  lastAt: number | null,
  count: number,
  expected: number,
  refNow: number,
  translate: TranslateFn,
  fmt: WanClockFormatter = defaultClockFormatter,
): string {
  if (count <= 0 || count >= expected || firstAt === null || lastAt === null) return "";
  const startText = formatDatedClock(firstAt, refNow, translate, fmt);
  if (count === 1 || firstAt === lastAt) {
    return translate("实际采样 {0}", startText);
  }
  const endSameAsStartDay = fmt.dayKey(firstAt) === fmt.dayKey(lastAt);
  const endSameAsToday = fmt.dayKey(lastAt) === fmt.dayKey(refNow);
  const endText =
    endSameAsStartDay || endSameAsToday
      ? fmt.formatTime(lastAt)
      : formatDatedClock(lastAt, refNow, translate, fmt);
  return translate("实际采样 {0}", `${startText}–${endText}`);
}

export interface Fixed24hChartModel {
  mode: OverviewActivityMode;
  sampleTimeline: "live" | "history";
  down: number[];
  up: number[];
  times: string[];
  labels: string[];
  count: number;
  expected: number;
  peakDown: number;
  peakUp: number;
  start: number;
  end: number;
  firstAt: number | null;
  lastAt: number | null;
  span: string;
  coverage: string;
  notice: string;
}

export type OverviewActivityChartModel = Fixed24hChartModel;

export function buildFixed24hChart(
  ports: PortMetrics[] | null | undefined,
  names: Set<string>,
  now: number,
  options: {
    compact: boolean;
    loaded: boolean;
    failed: boolean;
    translate: TranslateFn;
    fmt?: WanClockFormatter;
  },
): Fixed24hChartModel {
  const { compact, loaded, failed, translate, fmt = defaultClockFormatter } = options;
  const hist = wanHistory(ports, names, now);
  const labels = buildFixed24hAxis(hist.start, hist.end, now, compact, translate, fmt);
  const coverage = formatSampleCoverage(
    hist.firstAt,
    hist.lastAt,
    hist.count,
    hist.expected,
    now,
    translate,
    fmt,
  );
  const notice = failed
    ? translate("历史读取失败")
    : !loaded
      ? translate("正在读取历史")
      : hist.count === 0
        ? translate("暂无可用历史")
        : "";
  const span =
    hist.count > 0
      ? translate("5 分钟均值 · {0}/{1}", hist.count, hist.expected)
      : translate("过去 24 小时 · 5 分钟均值");

  return {
    mode: "24h",
    sampleTimeline: "history",
    down: hist.slots.map((p) => (p ? p.down : -1)),
    up: hist.slots.map((p) => (p ? p.up : -1)),
    times: hist.slots.map((p) => (p ? formatDatedClock(p.at, now, translate, fmt) : "")),
    labels,
    count: hist.count,
    expected: hist.expected,
    peakDown: hist.peakDown,
    peakUp: hist.peakUp,
    start: hist.start,
    end: hist.end,
    firstAt: hist.firstAt,
    lastAt: hist.lastAt,
    span,
    coverage,
    notice,
  };
}

/**
 * Builds the HomeLab OS-style recent real-time WAN activity chart (~14 minutes,
 * capped at `WAN_LIVE_MAX_POINTS` = 360 samples) from `snap.wanRates` (bytes/s).
 */
export function buildLiveWanChart(
  wanRates: readonly LiveRateInput[] | null | undefined,
  options: {
    compact: boolean;
    translate: TranslateFn;
    fmt?: WanClockFormatter;
  },
): OverviewActivityChartModel {
  const { compact, translate, fmt = defaultClockFormatter } = options;
  const valid: LiveRateInput[] = [];
  if (Array.isArray(wanRates)) {
    for (const s of wanRates) {
      if (
        s &&
        typeof s.at === "number" &&
        Number.isFinite(s.at) &&
        s.at > 0 &&
        isValidRate(s.down) &&
        isValidRate(s.up)
      ) {
        valid.push(s);
      }
    }
  }

  const slice = valid.length > WAN_LIVE_MAX_POINTS ? valid.slice(-WAN_LIVE_MAX_POINTS) : valid;
  const count = slice.length;
  const down: number[] = new Array(count);
  const up: number[] = new Array(count);
  const times: string[] = new Array(count);
  let peakDown = -1;
  let peakUp = -1;

  for (let i = 0; i < count; i++) {
    const s = slice[i];
    const dMbps = (s.down * 8) / 1e6;
    const uMbps = (s.up * 8) / 1e6;
    down[i] = dMbps;
    up[i] = uMbps;
    times[i] = fmt.formatTime(s.at, true);
    if (dMbps > peakDown) peakDown = dMbps;
    if (uMbps > peakUp) peakUp = uMbps;
  }

  const firstAt = count > 0 ? slice[0].at : null;
  const lastAt = count > 0 ? slice[count - 1].at : null;
  const start = firstAt ?? 0;
  const end = lastAt ?? 0;

  let span: string;
  let labels: string[] = [];
  let notice = "";

  if (count < 2 || firstAt === null || lastAt === null) {
    span = translate("等待实时采样");
    notice = translate("正在采集实时速率");
  } else {
    const spanMs = Math.max(0, lastAt - firstAt);
    const spanSec = Math.max(1, Math.round(spanMs / 1000));
    span =
      spanSec < 60
        ? translate("近 {0} 秒", spanSec)
        : translate("近 {0} 分钟", Math.max(1, Math.round(spanSec / 60)));

    const ticks = compact ? 3 : 5;
    const showSeconds = spanMs < 120_000;
    labels = Array.from({ length: ticks }, (_, i) => {
      if (i === ticks - 1) return translate("现在");
      const at = firstAt + (spanMs * i) / (ticks - 1);
      return fmt.formatTime(at, showSeconds);
    });
  }

  return {
    mode: "live",
    sampleTimeline: "live",
    down,
    up,
    times,
    labels,
    count,
    expected: WAN_LIVE_MAX_POINTS,
    peakDown,
    peakUp,
    start,
    end,
    firstAt,
    lastAt,
    span,
    coverage: "",
    notice,
  };
}
