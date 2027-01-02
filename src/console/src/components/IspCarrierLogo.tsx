import { tr } from "../i18n/index.ts";

export function carrierName(id?: string): string | undefined {
  return { mobile: tr("中国移动"), unicom: tr("中国联通"), telecom: tr("中国电信") }[id ?? ""];
}

export type IspCarrierId = "telecom" | "unicom" | "mobile" | "other";

export interface CarrierTone {
  light: string;
  dark: string;
  lightBg: string;
  darkBg: string;
}

/** Neutral carrier-distinguishing accents for generic globe icons (no third-party emblems). */
export const CARRIER_TONES: Record<IspCarrierId, CarrierTone> = {
  telecom: {
    light: "#006fff",
    dark: "#60a5fa",
    lightBg: "rgba(0, 111, 255, 0.10)",
    darkBg: "rgba(96, 165, 250, 0.16)",
  },
  unicom: {
    light: "#dc2626",
    dark: "#f87171",
    lightBg: "rgba(220, 38, 38, 0.10)",
    darkBg: "rgba(248, 113, 113, 0.16)",
  },
  mobile: {
    light: "#059669",
    dark: "#34d399",
    lightBg: "rgba(5, 150, 105, 0.10)",
    darkBg: "rgba(52, 211, 153, 0.16)",
  },
  other: {
    light: "#475569",
    dark: "#94a3b8",
    lightBg: "rgba(71, 85, 105, 0.10)",
    darkBg: "rgba(148, 163, 184, 0.16)",
  },
};

const CARRIER_TINT_CLASS: Partial<Record<string, string>> = {
  telecom: "text-blue-600 dark:text-blue-400",
  unicom: "text-red-600 dark:text-red-400",
  mobile: "text-emerald-600 dark:text-emerald-400",
};

export function carrierTone(carrierId?: string): CarrierTone {
  if (carrierId === "telecom" || carrierId === "unicom" || carrierId === "mobile") {
    return CARRIER_TONES[carrierId];
  }
  return CARRIER_TONES.other;
}

export function IspCarrierLogo({
  carrierId = "other",
  size = 18,
  label,
}: {
  carrierId?: IspCarrierId | string;
  size?: number;
  label?: string;
}) {
  const tintClass = CARRIER_TINT_CLASS[carrierId];
  const tileOpacity = tintClass ? 0.12 : 0.08;
  const strokeOpacity = tintClass ? 0.92 : 0.7;

  // Generic clean ISP globe icon with neutral per-carrier tint to distinguish lines
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-carrier={carrierId}
      className={tintClass ? `shrink-0 ${tintClass}` : "shrink-0"}
    >
      <rect x="1" y="1" width="22" height="22" rx="6" fill="currentColor" fillOpacity={tileOpacity} />
      <circle cx="12" cy="12" r="6.5" stroke="currentColor" strokeOpacity={strokeOpacity} strokeWidth="1.6" />
      <ellipse cx="12" cy="12" rx="3" ry="6.5" stroke="currentColor" strokeOpacity={strokeOpacity} strokeWidth="1.4" />
      <path d="M5.8 12H18.2" stroke="currentColor" strokeOpacity={strokeOpacity} strokeWidth="1.4" />
    </svg>
  );
}
