import { useLayoutEffect, useRef, useState } from "react";
import { tr } from "../../i18n";

export type BandKey = "5g" | "2.4g";

export const bandKey = (band: string): BandKey => (band.startsWith("5") ? "5g" : "2.4g");

/** Occupied spectrum of a radio in MHz: wide 5 GHz channels cover a fixed block, 40 MHz on 2.4 GHz adds a secondary channel. */
export function channelSpan(band: string, channel: number, widthMhz?: number): [number, number] | null {
  if (!(channel > 0)) return null;
  const width = widthMhz && widthMhz > 0 ? widthMhz : 20;
  if (bandKey(band) === "5g") {
    const count = Math.max(1, Math.round(width / 20));
    const blockStart = channel >= 149 ? 149 : channel >= 100 ? 100 : 36;
    const low = count > 1 ? blockStart + Math.floor((channel - blockStart) / 4 / count) * count * 4 : channel;
    const high = low + (count - 1) * 4;
    return [5000 + 5 * low - 10, 5000 + 5 * high + 10];
  }
  const freq = (ch: number) => (ch === 14 ? 2484 : 2407 + 5 * ch);
  if (width >= 40) {
    const second = channel <= 7 ? channel + 4 : channel - 4;
    return [Math.min(freq(channel), freq(second)) - 10, Math.max(freq(channel), freq(second)) + 10];
  }
  return [freq(channel) - 10, freq(channel) + 10];
}

export const spansOverlap = (a: [number, number] | null, b: [number, number] | null) =>
  !!a && !!b && a[0] < b[1] && b[0] < a[1];

function useWidth(initial: number, min: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > min) setW(next);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [min]);
  return [ref, w] as const;
}

// 5 GHz channel numbers are drawn piecewise: the unused gap below CH 100 and the DFS range are squeezed.
const PIECES_5G: [number, number, number][] = [
  [32, 70, 1],
  [70, 96, 0.2],
  [96, 146, 0.6],
  [146, 170, 1],
];

export interface SpectrumRadio {
  key: string;
  name: string;
  channel: number;
  widthMhz?: number;
  color: string;
}

export function SpectrumChart({ band, radios, compact }: { band: BandKey; radios: SpectrumRadio[]; compact: boolean }) {
  const [wrapRef, W] = useWidth(compact ? 340 : 680, 120);
  const H = 196;
  const padL = compact ? 8 : 14;
  const padR = compact ? 8 : 14;
  const padT = 18;
  const padB = 26;
  const plotW = Math.max(80, W - padL - padR);
  const plotH = H - padT - padB;
  const baseY = padT + plotH;

  const spans = radios.map((r) => channelSpan(band === "5g" ? "5G" : "2.4G", r.channel, r.widthMhz));
  // Channel units: (MHz - base) / 5, so a channel number sits at its centre frequency.
  const toUnit = (mhz: number) => (band === "5g" ? (mhz - 5000) / 5 : (mhz - 2407) / 5);
  const maxUnit = Math.max(...spans.map((s) => (s ? toUnit(s[1]) + 1 : 0)), band === "5g" ? 170 : 15);
  const pieces: [number, number, number][] =
    band === "5g" ? PIECES_5G.map(([a, b, k], i, all) => [a, i === all.length - 1 ? Math.max(b, maxUnit) : b, k]) : [[-1, maxUnit, 1]];
  const total = pieces.reduce((s, [a, b, k]) => s + (b - a) * k, 0);
  const frac = (u: number) => {
    let acc = 0;
    for (const [a, b, k] of pieces) {
      if (u <= b) return (acc + (Math.max(a, u) - a) * k) / total;
      acc += (b - a) * k;
    }
    return 1;
  };
  const x = (mhz: number) => padL + frac(toUnit(mhz)) * plotW;
  const chX = (ch: number) => padL + frac(ch) * plotW;

  const ticks =
    band === "5g"
      ? compact
        ? [36, 64, 100, 149, 165]
        : [36, 44, 52, 64, 100, 116, 132, 149, 157, 165]
      : compact
        ? [1, 6, 11, 13]
        : [1, 3, 6, 9, 11, 13];

  const shapes = radios.map((r, i) => {
    const s = spans[i];
    if (!s) return null;
    const xl = x(s[0]);
    const xr = x(s[1]);
    const half = (xr - xl) / 2;
    const c = xl + half;
    const peakY = padT + plotH * (i % 2 ? 0.4 : 0.16);
    const path = `M ${xl} ${baseY} C ${c - half * 0.62} ${baseY}, ${c - half * 0.56} ${peakY}, ${c - half * 0.34} ${peakY} L ${c + half * 0.34} ${peakY} C ${c + half * 0.56} ${peakY}, ${c + half * 0.62} ${baseY}, ${xr} ${baseY}`;
    const label = compact
      ? `CH ${r.channel}${r.widthMhz ? ` (${r.widthMhz}M)` : ""}`
      : `${r.name} CH ${r.channel}${r.widthMhz ? ` (${r.widthMhz} MHz)` : ""}`;
    const halfLabel = Math.min(plotW / 2, label.length * 3.6 + 6);
    const lx = Math.min(W - padR - halfLabel, Math.max(padL + halfLabel, c));
    return { r, path, peakY, label, lx, xl, xr };
  });

  const overlaps: [number, number][] = [];
  for (let i = 0; i < spans.length; i++)
    for (let j = i + 1; j < spans.length; j++) {
      const a = spans[i];
      const b = spans[j];
      if (a && b && spansOverlap(a, b)) overlaps.push([x(Math.max(a[0], b[0])), x(Math.min(a[1], b[1]))]);
    }

  return (
    <div ref={wrapRef} className="w-full">
      {!radios.length ? (
        <div className="flex h-[196px] items-center justify-center rounded-[var(--u5-r-panel)] bg-[var(--u5-subtle)] text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
          {tr("暂无 {0} 射频数据", band === "5g" ? "5 GHz" : "2.4 GHz")}
        </div>
      ) : (
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="block w-full" role="img" aria-label={tr("频谱与信道")}>
        <defs>
          {shapes.map(
            (s) =>
              s && (
                <linearGradient key={s.r.key} id={`hw-rf-${s.r.key}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={s.r.color} stopOpacity="0.24" />
                  <stop offset="100%" stopColor={s.r.color} stopOpacity="0.02" />
                </linearGradient>
              ),
          )}
        </defs>
        {[0, 1, 2, 3].map((i) => (
          <line
            key={i}
            x1={padL}
            x2={W - padR}
            y1={padT + (i * plotH) / 3}
            y2={padT + (i * plotH) / 3}
            stroke="var(--u5-border)"
            strokeDasharray="2 3"
          />
        ))}
        {overlaps.map(([a, b], i) => (
          <g key={i}>
            <rect x={a} y={padT} width={Math.max(1, b - a)} height={plotH} fill="var(--u5-bad)" fillOpacity="0.08" />
            <text x={(a + b) / 2} y={baseY - 6} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--u5-bad)">
              {tr("重叠")}
            </text>
          </g>
        ))}
        {shapes.map(
          (s) =>
            s && (
              <g key={s.r.key}>
                <path d={`${s.path} Z`} fill={`url(#hw-rf-${s.r.key})`} />
                <path d={s.path} fill="none" stroke={s.r.color} strokeWidth="2.2" />
                <text x={s.lx} y={Math.max(12, s.peakY - 7)} textAnchor="middle" fontSize="11" fontWeight="600" fill={s.r.color}>
                  {s.label}
                </text>
              </g>
            ),
        )}
        <line x1={padL} x2={W - padR} y1={baseY} y2={baseY} stroke="var(--u5-border)" />
        {ticks.map((ch, idx) => (
          <text
            key={ch}
            x={chX(ch)}
            y={H - 6}
            textAnchor={idx === 0 && chX(ch) - padL < 20 ? "start" : idx === ticks.length - 1 && W - padR - chX(ch) < 20 ? "end" : "middle"}
            fontSize="11"
            fill="var(--u5-ink-3)"
            fontFamily="ui-monospace, monospace"
          >
            {`CH ${ch}`}
          </text>
        ))}
      </svg>
      )}
    </div>
  );
}

function XLabels({ labels, pad }: { labels: string[]; pad: number }) {
  return (
    <div
      className="u5-mono mt-1 flex items-center justify-between gap-1 text-[length:var(--u5-fs-xs)] leading-none text-[var(--u5-ink-3)]"
      style={{ paddingLeft: pad }}
    >
      {labels.map((l, i) => (
        <span key={i}>{l}</span>
      ))}
    </div>
  );
}

/** Average signal over time; gaps where no signal was reported. */
export function SignalTrendChart({ values, xLabels, height = 112 }: { values: (number | null)[]; xLabels: string[]; height?: number }) {
  const [wrapRef, W] = useWidth(340, 80);
  const svgH = Math.max(64, height - 18);
  const padL = 30;
  const padR = 4;
  const padT = 6;
  const padB = 4;
  const plotW = Math.max(40, W - padL - padR);
  const plotH = Math.max(24, svgH - padT - padB);
  const known = values.filter((v): v is number => v != null);
  const lo = Math.min(-90, Math.floor((Math.min(...known, -90) - 2) / 10) * 10);
  const hi = Math.max(-30, Math.ceil((Math.max(...known, -30) + 2) / 10) * 10);
  const y = (v: number) => padT + ((hi - v) / (hi - lo)) * plotH;
  const step = values.length > 1 ? plotW / (values.length - 1) : plotW;
  const xs = (i: number) => padL + i * step;
  const runs: string[] = [];
  let cur = "";
  values.forEach((v, i) => {
    if (v == null) {
      if (cur) runs.push(cur);
      cur = "";
      return;
    }
    cur += `${cur ? "L" : "M"} ${xs(i).toFixed(1)} ${y(v).toFixed(1)} `;
  });
  if (cur) runs.push(cur);
  const ticks = [-30, -50, -65, -90].filter((t) => t >= lo && t <= hi);
  return (
    <div className="flex w-full select-none flex-col">
      <div ref={wrapRef} className="w-full" style={{ height: svgH }}>
        <svg viewBox={`0 0 ${W} ${svgH}`} width="100%" height={svgH} className="block w-full">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke={t === -65 ? "var(--u5-warn)" : "var(--u5-hairline)"} strokeOpacity={t === -65 ? 0.5 : 1} strokeDasharray="3 4" />
              <text x={padL - 5} y={y(t) + 3.5} textAnchor="end" fontSize="11" fill="var(--u5-ink-3)" fontFamily="ui-monospace, monospace">
                {t}
              </text>
            </g>
          ))}
          {runs.map((d, i) => (
            <path key={i} d={d} fill="none" stroke="var(--u5-ok)" strokeWidth="1.8" strokeLinejoin="round" />
          ))}
        </svg>
      </div>
      <XLabels labels={xLabels} pad={padL} />
    </div>
  );
}

/** Online clients over time, one bar per sample. */
export function CountBarChart({ values, xLabels, height = 112 }: { values: number[]; xLabels: string[]; height?: number }) {
  const [wrapRef, W] = useWidth(340, 80);
  const svgH = Math.max(64, height - 18);
  const padL = 30;
  const padR = 4;
  const padT = 8;
  const padB = 4;
  const plotW = Math.max(40, W - padL - padR);
  const plotH = Math.max(24, svgH - padT - padB);
  const baseY = padT + plotH;
  const raw = Math.max(0, ...values);
  const yMax = Math.max(2, raw % 2 === 0 ? raw : raw + 1);
  const ticks = Array.from(new Set([0, Math.round(yMax / 2), yMax]));
  const step = plotW / Math.max(1, values.length);
  const barW = Math.max(1, Math.min(10, step * 0.68));
  const yPos = (v: number) => baseY - (Math.min(yMax, Math.max(0, v)) / yMax) * plotH;
  return (
    <div className="flex w-full select-none flex-col">
      <div ref={wrapRef} className="w-full" style={{ height: svgH }}>
        <svg viewBox={`0 0 ${W} ${svgH}`} width="100%" height={svgH} className="block w-full">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={W - padR} y1={yPos(t)} y2={yPos(t)} stroke={t === 0 ? "var(--u5-border)" : "var(--u5-hairline)"} strokeDasharray={t === 0 ? undefined : "3 4"} />
              <text x={padL - 5} y={yPos(t) + 3.5} textAnchor="end" fontSize="11" fill="var(--u5-ink-3)" fontFamily="ui-monospace, monospace">
                {t}
              </text>
            </g>
          ))}
          {values.map((v, i) =>
            v > 0 ? (
              <rect
                key={i}
                x={(padL + (i + 0.5) * step - barW / 2).toFixed(1)}
                y={yPos(v).toFixed(1)}
                width={barW.toFixed(1)}
                height={Math.max(1, baseY - yPos(v)).toFixed(1)}
                rx={1}
                fill="var(--u5-blue)"
                fillOpacity="0.8"
              />
            ) : null,
          )}
        </svg>
      </div>
      <XLabels labels={xLabels} pad={padL} />
    </div>
  );
}
