import { useId, useState } from "react";
import {
  IconActivity,
  IconCode,
  IconContainer,
  IconGitBranch,
  IconGlobe,
  IconHome,
  IconLayers,
  IconRadar,
  IconRefresh,
} from "../../components/v5/KubaiIcons";
import { isKnownProxyPluginId } from "../proxy/api";
import { BUILTIN_HIDDEN_ID, RUNTIME_BOX_ID } from "./pluginFilter";
import type { PluginBrief } from "./builtin/rows";

export const KNET_PROXY_OFFICIAL_REPO = "kongjue/knet-proxy";

/** Built-in marks for known utility plugins that bring no custom icon of their own. */
const KNOWN_MARKS: Record<string, [typeof IconContainer, string]> = {
  ddns: [IconGlobe, "#0ea5e9"],
  "home-dns": [IconHome, "#22a45d"],
  "net-capture": [IconRadar, "#e2742f"],
  [RUNTIME_BOX_ID]: [IconLayers, "#7c5cff"],
  [BUILTIN_HIDDEN_ID]: [IconGitBranch, "#2f7cf6"],
  "github-boost": [IconCode, "#5b6b84"],
  status: [IconActivity, "#14b8a6"],
  sync: [IconRefresh, "#8b5cf6"],
};

/**
 * Reserved official KNet Proxy icon rendered by the console for the first-party
 * proxy plugin (`knet-proxy` / legacy `zteclash` / `kongjue/knet-proxy`).
 * Original KNet geometric globe + split-route glyph, zero third-party artwork.
 */
export function KNetProxyIcon({ size = 32 }: { size?: number }) {
  const uid = useId().replace(/:/g, "");
  const bgId = `knet-proxy-bg-${uid}`;
  const sheenId = `knet-proxy-sheen-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      data-plugin-icon="knet-proxy-official"
      className="shrink-0 select-none"
      style={{ width: size, height: size }}
    >
      <defs>
        <linearGradient id={bgId} x1="4" y1="3" x2="36" y2="37" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3b82f6" />
          <stop offset="55%" stopColor="#2563eb" />
          <stop offset="100%" stopColor="#06b6d4" />
        </linearGradient>
        <linearGradient id={sheenId} x1="20" y1="0" x2="20" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="38" height="38" rx="10" fill={`url(#${bgId})`} />
      <rect x="1" y="1" width="38" height="38" rx="10" fill={`url(#${sheenId})`} />
      <rect x="1.5" y="1.5" width="37" height="37" rx="9.5" stroke="#ffffff" strokeOpacity="0.18" />
      {/* Meridian globe arcs */}
      <circle cx="20" cy="20" r="10.5" stroke="#ffffff" strokeOpacity="0.34" strokeWidth="1.6" />
      <ellipse cx="20" cy="20" rx="5.2" ry="10.5" stroke="#ffffff" strokeOpacity="0.3" strokeWidth="1.4" />
      {/* Smart split-route trajectory */}
      <path
        d="M11 24.5C15 24.5 17 20 21 16.5L28 11.5"
        stroke="#ffffff"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M23.2 11.2H28.3V16.3"
        stroke="#ffffff"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="11.5" cy="24.5" r="2.2" fill="#ffffff" />
      <circle cx="27.2" cy="25.5" r="2" fill="#a5f3fc" />
      <path
        d="M18.2 21.2C20.2 23.6 22.8 25.3 25.4 25.5"
        stroke="#a5f3fc"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Default icon for plugins that do not ship a custom icon or whose icon fails to load.
 */
export function DefaultPluginIcon({ size = 32 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      data-plugin-icon="default"
      className="flex shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] border border-[var(--u5-hairline)]"
      style={{
        width: size,
        height: size,
        color: "var(--u5-blue)",
        background: "color-mix(in srgb, var(--u5-blue) 12%, var(--u5-subtle))",
      }}
    >
      <svg
        width={Math.round(size * 0.56)}
        height={Math.round(size * 0.56)}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d="M12 3.25 19.25 7.4v9.2L12 20.75 4.75 16.6V7.4L12 3.25Z"
          fill="currentColor"
          fillOpacity="0.14"
        />
        <path d="M12 3.25 19.25 7.4v9.2L12 20.75 4.75 16.6V7.4L12 3.25Z" />
        <path d="M4.75 7.4 12 11.6l7.25-4.2" />
        <path d="M12 11.6v9.15" />
      </svg>
    </span>
  );
}

export function PluginLogo({
  plugin,
  size,
  isProxy = false,
}: {
  plugin: Pick<PluginBrief, "id" | "icon_url" | "market_repo">;
  size: number;
  isProxy?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const officialProxy =
    isProxy ||
    isKnownProxyPluginId(plugin.id) ||
    plugin.market_repo?.trim().toLowerCase() === KNET_PROXY_OFFICIAL_REPO;

  if (officialProxy) {
    return <KNetProxyIcon size={size} />;
  }

  if (plugin.icon_url && !broken) {
    return (
      <img
        src={plugin.icon_url}
        alt=""
        width={size}
        height={size}
        onError={() => setBroken(true)}
        className="shrink-0 rounded-[var(--u5-r-ctrl)] object-contain"
        style={{ width: size, height: size }}
      />
    );
  }

  const mark = KNOWN_MARKS[plugin.id];
  if (mark) {
    const [Mark, color] = mark;
    return (
      <span
        className="flex shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)]"
        style={{ width: size, height: size, color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}
      >
        <Mark size={size * 0.56} variant="line-duo" />
      </span>
    );
  }

  return <DefaultPluginIcon size={size} />;
}

export function MarketPluginIcon({
  repo,
  iconUrl,
  size = 40,
}: {
  repo: string;
  iconUrl?: string;
  size?: number;
}) {
  const [broken, setBroken] = useState(false);
  if (repo.trim().toLowerCase() === KNET_PROXY_OFFICIAL_REPO) {
    return <KNetProxyIcon size={size} />;
  }
  if (iconUrl && !broken) {
    return (
      <img
        src={iconUrl}
        alt=""
        width={size}
        height={size}
        onError={() => setBroken(true)}
        className="shrink-0 rounded-[var(--u5-r-ctrl)] object-contain"
        style={{ width: size, height: size }}
      />
    );
  }
  return <DefaultPluginIcon size={size} />;
}
