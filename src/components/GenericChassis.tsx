import { memo } from "react";
import { tr } from "../i18n/index.ts";
import type { DevicePortInfo } from "../engine/capabilities.ts";
import type { EthernetPort } from "../types/network.ts";

export interface GenericChassisProps {
  model?: string;
  devicePorts?: DevicePortInfo[];
  ports?: EthernetPort[];
  selected?: string;
  onSelect?: (id: string) => void;
  /** Compact static thumbnail width in px (used in sidebar & topology glyphs). */
  size?: number;
}

interface ResolvedPort {
  id: string;
  label: string;
  role: string;
  isWan: boolean;
  up: boolean;
  speedText: string;
  isFast: boolean;
}

function fmtSpeed(mbps?: number): string {
  if (typeof mbps !== "number" || !Number.isFinite(mbps) || mbps <= 0) return "";
  return mbps >= 1000
    ? `${mbps % 1000 === 0 ? mbps / 1000 : Number((mbps / 1000).toFixed(1))}G`
    : `${mbps}M`;
}

function resolvePorts(devicePorts?: DevicePortInfo[], livePorts?: EthernetPort[]): ResolvedPort[] {
  const liveById = new Map((livePorts ?? []).map((p) => [p.id.toLowerCase(), p]));
  if (devicePorts && devicePorts.length > 0) {
    return devicePorts.map((dp) => {
      const id = dp.name.toLowerCase();
      const live = liveById.get(id);
      const roleUp = dp.role === "wan" ? "WAN" : dp.role === "wan2" ? "WAN2" : dp.role.toUpperCase();
      const up = live ? live.status !== "down" : Boolean(dp.link_up);
      const speed = (live && live.speedMbps > 0 ? live.speedMbps : undefined) ?? dp.max_speed_mbps;
      return {
        id,
        label: dp.name.toUpperCase(),
        role: roleUp,
        isWan: dp.role === "wan" || dp.role === "wan2",
        up,
        speedText: fmtSpeed(speed),
        isFast: typeof speed === "number" && speed >= 2000,
      };
    });
  }
  return (livePorts ?? []).map((p) => {
    const id = p.id.toLowerCase();
    const isWan = p.role === "WAN1" || p.role === "WAN2";
    const up = p.status !== "down";
    const speed = p.speedMbps > 0 ? p.speedMbps : p.status === "up-2.5g" ? 2500 : p.status === "up-1g" ? 1000 : 0;
    return {
      id,
      label: p.id.toUpperCase(),
      role: p.role === "WAN1" ? "WAN" : p.role,
      isWan,
      up,
      speedText: fmtSpeed(speed),
      isFast: speed >= 2000,
    };
  });
}

function Rj45Icon({ up, isWan, isFast }: { up: boolean; isWan: boolean; isFast: boolean }) {
  const ledColor = !up
    ? "var(--u5-border-strong)"
    : isWan
      ? "var(--u5-blue)"
      : isFast
        ? "var(--u5-port-25g, var(--u5-ok))"
        : "var(--u5-ok)";
  return (
    <svg viewBox="0 0 36 28" className="h-7 w-9 shrink-0" aria-hidden="true">
      <rect
        x="1.5"
        y="1.5"
        width="33"
        height="25"
        rx="4"
        fill="var(--u5-surface)"
        stroke="var(--u5-border-strong)"
        strokeWidth="1.2"
      />
      {/* RJ45 cavity */}
      <path
        d="M8 7 H28 V18 H24 V21 H12 V18 H8 Z"
        fill={up ? "color-mix(in srgb, var(--u5-ink) 12%, transparent)" : "var(--u5-subtle)"}
        stroke="var(--u5-border-strong)"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      {/* Contact pins */}
      {[12, 15, 18, 21, 24].map((x) => (
        <line key={x} x1={x} y1="9" x2={x} y2="12.5" stroke="var(--u5-warn)" strokeWidth="1.1" strokeLinecap="round" opacity={up ? 0.9 : 0.45} />
      ))}
      {/* Status LED */}
      <circle cx="29" cy="5.5" r="2" fill={ledColor} />
    </svg>
  );
}

/** Compact vector icon for topology nodes or small badges. */
function CompactRouterGlyph({ size, ports }: { size: number; ports: ResolvedPort[] }) {
  const dots = ports.length ? ports.slice(0, 6) : Array.from({ length: 4 }, (_, i) => ({ id: String(i), up: i === 0, isWan: i === 0 }));
  return (
    <svg viewBox="0 0 64 38" width={size} height={Math.round(size * 0.6)} fill="none" aria-hidden="true">
      <rect x="2" y="7" width="60" height="24" rx="6" fill="var(--u5-surface)" stroke="var(--u5-border-strong)" strokeWidth="1.6" />
      <circle cx="11" cy="19" r="2.2" fill="var(--u5-ok)" />
      {dots.map((p, i) => {
        const x = 22 + i * (34 / Math.max(dots.length, 4));
        return (
          <rect
            key={p.id}
            x={x}
            y="14"
            width="5.5"
            height="10"
            rx="1.2"
            fill={p.up ? (p.isWan ? "var(--u5-blue)" : "var(--u5-ok)") : "var(--u5-hairline)"}
          />
        );
      })}
    </svg>
  );
}

/**
 * Clean generic router port diagram for non-SR1010 hardware,
 * built from existing console tokens and port telemetry.
 */
export const GenericChassis = memo(function GenericChassis({
  model,
  devicePorts,
  ports,
  selected,
  onSelect,
  size,
}: GenericChassisProps) {
  const items = resolvePorts(devicePorts, ports);

  if (typeof size === "number") {
    // The port card needs about 140 px for four ports; in the 48 px icon slots it wrapped into a column over the labels.
    if (size < 140) {
      return <CompactRouterGlyph size={size} ports={items} />;
    }
    return (
      <div
        className="flex w-full flex-col gap-2.5 rounded-[var(--u5-r-panel)] border border-[var(--u5-border)] bg-[var(--u5-surface)] px-3 py-2.5 shadow-[0_2px_8px_rgba(15,23,42,0.04)] dark:shadow-none"
        style={{ maxWidth: size }}
        aria-label={model || tr("路由器网口")}
      >
        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--u5-ink-3)]">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--u5-ok)]" />
            <span className="truncate font-medium text-[var(--u5-ink-2)]">{model || tr("主路由")}</span>
          </span>
          <span className="u5-mono shrink-0">{tr("{0} 口", items.length)}</span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {items.map((p) => (
            <div
              key={p.id}
              className={`flex min-w-[30px] flex-1 flex-col items-center gap-0.5 rounded-[var(--u5-r-xs)] border px-1 py-1 ${
                p.up
                  ? "border-[var(--u5-border)] bg-[var(--u5-subtle)]"
                  : "border-[var(--u5-hairline)] bg-transparent opacity-60"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  !p.up ? "bg-[var(--u5-border-strong)]" : p.isWan ? "bg-[var(--u5-blue)]" : "bg-[var(--u5-ok)]"
                }`}
              />
              <span className="u5-mono text-[9px] font-semibold leading-none text-[var(--u5-ink-2)]">{p.role}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex w-full flex-col gap-3 rounded-[var(--u5-r-panel)] border border-[var(--u5-border)] bg-[var(--u5-subtle)]/70 p-4"
      role="group"
      aria-label={tr("物理网口示意")}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--u5-hairline)] pb-2.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
        <span className="inline-flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--u5-ok)] shadow-[0_0_0_3px_var(--u5-ok-soft)]" />
          <span className="truncate font-semibold text-[var(--u5-ink)]">{model || tr("主路由")}</span>
        </span>
        <span className="u5-mono shrink-0">
          {tr("{0}/{1} 在线", items.filter((p) => p.up).length, items.length)}
        </span>
      </div>
      {items.length === 0 ? (
        <div className="py-6 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
          {tr("暂无物理网口信息")}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {items.map((p) => {
            const active = selected?.toLowerCase() === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelect?.(p.id)}
                className={`flex flex-col items-center gap-1.5 rounded-[var(--u5-r-sm)] border px-2 py-2.5 text-center transition ${
                  active
                    ? "border-[var(--u5-blue)] bg-[var(--u5-selected)]"
                    : "border-[var(--u5-hairline)] bg-[var(--u5-surface)] hover:border-[var(--u5-border-strong)]"
                }`}
              >
                <span
                  className={`u5-badge text-[10px] ${
                    p.isWan
                      ? "bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]"
                      : "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]"
                  }`}
                >
                  {p.role}
                </span>
                <Rj45Icon up={p.up} isWan={p.isWan} isFast={p.isFast} />
                <span className="u5-mono text-[length:var(--u5-fs-xs)] font-semibold text-[var(--u5-ink)]">
                  {p.label}
                </span>
                <span className="u5-mono text-[10px] text-[var(--u5-ink-3)]">
                  {p.up ? p.speedText || tr("已连接") : tr("未连接")}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});
