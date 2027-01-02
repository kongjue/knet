import { tr } from "../../../i18n/index.ts";
import React, { useEffect, useRef, useState } from "react";
import {
  IconCheck as Check,
  IconChevronDown as ChevronDown,
  IconChevronLeft as ChevronLeft,
} from "../KubaiIcons";

/** Custom Interactive Slider (Zero native <input type="range">!) */
export function ConsoleSlider({
  value,
  onChange,
  stops,
  min = 0,
  max = 100,
  step = 1,
  disabled = false,
  ariaLabel,
  formatLabel,
}: {
  value: number;
  onChange: (next: number) => void;
  stops?: number[];
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  ariaLabel: string;
  formatLabel?: (v: number) => string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const hasStops = Boolean(stops && stops.length >= 2);
  const stopList = hasStops ? stops! : [];

  const toFraction = (val: number): number => {
    if (hasStops) {
      if (val <= stopList[0]) return 0;
      if (val >= stopList[stopList.length - 1]) return 1;
      for (let i = 0; i < stopList.length - 1; i++) {
        const a = stopList[i];
        const b = stopList[i + 1];
        if (val >= a && val <= b) return (i + (b > a ? (val - a) / (b - a) : 0)) / (stopList.length - 1);
      }
      return 0;
    }
    return max > min ? Math.max(0, Math.min(1, (val - min) / (max - min))) : 0;
  };

  const fromFraction = (frac: number): number => {
    const f = Math.max(0, Math.min(1, frac));
    if (hasStops) return stopList[Math.max(0, Math.min(stopList.length - 1, Math.round(f * (stopList.length - 1))))];
    return Number(Math.max(min, Math.min(max, Math.round((min + f * (max - min)) / step) * step)).toFixed(4));
  };

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled) return;
    const rect = el.getBoundingClientRect();
    const next = fromFraction((clientX - rect.left) / Math.max(1, rect.width));
    if (next !== value) onChange(next);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled || (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End")) return;
    e.preventDefault();
    if (hasStops) {
      let nearest = 0;
      let bestDist = Infinity;
      for (let i = 0; i < stopList.length; i++) {
        const d = Math.abs(stopList[i] - value);
        if (d < bestDist) { bestDist = d; nearest = i; }
      }
      const nextIdx = e.key === "Home" ? 0 : e.key === "End" ? stopList.length - 1 : Math.max(0, Math.min(stopList.length - 1, nearest + (e.key === "ArrowRight" ? 1 : -1)));
      onChange(stopList[nextIdx]);
    } else {
      const nextVal = e.key === "Home" ? min : e.key === "End" ? max : Math.max(min, Math.min(max, value + (e.key === "ArrowRight" ? step : -step)));
      onChange(Number(nextVal.toFixed(4)));
    }
  };

  const pct = toFraction(value) * 100;

  return (
    <div className="flex flex-col gap-1.5 select-none">
      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-valuemin={hasStops ? stopList[0] : min}
        aria-valuemax={hasStops ? stopList[stopList.length - 1] : max}
        aria-valuenow={value}
        aria-valuetext={formatLabel ? formatLabel(value) : String(value)}
        aria-disabled={disabled}
        onPointerDown={(e) => {
          if (disabled) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
          updateFromClientX(e.clientX);
        }}
        onPointerMove={(e) => { if (dragging && !disabled) updateFromClientX(e.clientX); }}
        onPointerUp={(e) => {
          if (dragging) {
            if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
            setDragging(false);
          }
        }}
        onPointerCancel={() => setDragging(false)}
        onKeyDown={handleKeyDown}
        className={`group relative flex h-6 w-full items-center touch-none outline-none ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
      >
        <div className="relative h-[5px] w-full overflow-hidden rounded-full bg-[var(--u5-border)]">
          <div className="h-full rounded-full bg-[var(--u5-blue)] transition-[width] duration-75" style={{ width: `${pct}%` }} />
        </div>
        {hasStops &&
          stopList.map((st, idx) => (
            <span
              key={st}
              aria-hidden="true"
              style={{ left: `${(idx / (stopList.length - 1)) * 100}%` }}
              className={`pointer-events-none absolute top-1/2 h-[5px] w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full ${st <= value ? "bg-white/60" : "bg-[var(--u5-ink-3)]/35"}`}
            />
          ))}
        <span
          aria-hidden="true"
          style={{ left: `${pct}%` }}
          className={`pointer-events-none absolute top-1/2 h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--u5-blue)] bg-white shadow-[0_1px_4px_rgba(15,23,42,0.22)] transition-transform duration-100 group-focus-visible:ring-4 group-focus-visible:ring-[var(--u5-blue)]/25 ${
            dragging ? "scale-110 ring-4 ring-[var(--u5-blue)]/20" : "group-hover:scale-105"
          }`}
        />
      </div>
      {hasStops && formatLabel && (
        <div className="u5-mono flex items-center justify-between text-[length:var(--u5-fs-xs)] leading-none text-[var(--u5-ink-3)]">
          <span>{formatLabel(stopList[0])}</span>
          <span>{formatLabel(stopList[Math.floor(stopList.length / 2)])}</span>
          <span>{formatLabel(stopList[stopList.length - 1])}</span>
        </div>
      )}
    </div>
  );
}

/** Custom Console Checkbox (Zero native browser checkbox!) */
export function ConsoleCheckbox({ checked, onChange, disabled = false, ariaLabel }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; ariaLabel?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={(e) => { e.stopPropagation(); if (!disabled) onChange(!checked); }}
      className={`inline-flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-[var(--u5-r-xs)] border transition ${
        checked ? "border-[var(--u5-blue)] bg-[var(--u5-blue)] text-white" : "border-[var(--u5-border)] bg-[var(--u5-surface)] text-transparent hover:border-[var(--u5-blue)]/70"
      } ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
    >
      <Check size={11} strokeWidth={3} />
    </button>
  );
}

/** Custom Console Dropdown Select */
export function ConsoleSelect<T extends string>({
  value,
  onChange,
  options,
  disabled = false,
  ariaLabel,
  className = "",
  pill = false,
}: {
  value: T;
  onChange: (next: T) => void;
  options: Array<{ value: T; label: string; icon?: React.ReactNode }>;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  pill?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`inline-flex w-full items-center justify-between gap-2 h-[36px] min-h-[36px] md:h-[28px] md:min-h-[28px] rounded-[var(--u5-r-ctrl)] border border-[var(--u5-border)] bg-[var(--u5-surface)] text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)] transition hover:border-[var(--u5-blue)]/60 disabled:opacity-50 ${pill ? "px-3 md:px-2.5" : "px-2.5"}`}
      >
        <span className="flex min-w-0 items-center gap-1.5">{current?.icon}<span className="truncate">{current?.label ?? value}</span></span>
        <ChevronDown size={13} className={`shrink-0 text-[var(--u5-ink-3)] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div role="listbox" className="absolute left-0 top-full z-40 mt-1.5 max-h-[260px] min-w-full overflow-y-auto rounded-[var(--u5-r-panel)] border border-[var(--u5-border)] bg-[var(--u5-surface)] p-1 shadow-[0_10px_28px_rgba(15,23,42,0.12)]">
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => { onChange(opt.value); setOpen(false); }}
                className={`flex w-full items-center justify-between gap-3 whitespace-nowrap rounded-[var(--u5-r-sm)] px-2.5 py-1.5 text-left text-[length:var(--u5-fs-sm)] transition ${active ? "bg-[var(--u5-selected)] text-[var(--u5-blue)]" : "text-[var(--u5-ink)] hover:bg-[var(--u5-hover)]"}`}
              >
                <span className="flex min-w-0 items-center gap-1.5">{opt.icon}<span className="truncate">{opt.label}</span></span>
                {active && <Check size={12.5} className="shrink-0 text-[var(--u5-blue)]" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Mobile Floating Top Header (Circular Back / Centered Title / Right Action) */
export function MobileGlassHeader({
  title,
  leadingIcon,
  onBack,
  backLabel = tr("返回"),
  left,
  right,
  className = "",
}: {
  title?: React.ReactNode;
  leadingIcon?: React.ReactNode;
  onBack?: () => void;
  backLabel?: string;
  left?: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`relative flex min-h-[44px] items-center justify-between gap-2 md:hidden ${className}`}>
      <div className="z-10 flex min-w-[38px] items-center">
        {onBack ? (
          <button type="button" onClick={onBack} aria-label={backLabel} className="u5-glass-btn">
            <ChevronLeft size={19} strokeWidth={2.1} />
          </button>
        ) : left}
      </div>
      {title != null && (
        <div className="pointer-events-none absolute inset-x-14 flex items-center justify-center gap-1.5">
          {leadingIcon && <span className="shrink-0">{leadingIcon}</span>}
          <span className="truncate text-[length:var(--u5-fs-lg)] font-semibold tracking-[-0.015em] text-[var(--u5-ink)]">{title}</span>
        </div>
      )}
      <div className="z-10 flex min-w-[38px] items-center justify-end">{right}</div>
    </div>
  );
}
