import { useId } from "react";

const OUTER_PATH =
  "M6.8 16.4 C6.8 15.6 7.2 14.9 7.8 14.4 L14.4 8.9 C15.1 8.3 15.9 8 16.8 8 H39 C40.3 8 41.2 8.9 41.2 10.2 V32.2 C41.2 33.2 40.7 34.1 39.9 34.8 L34.2 39.4 C33.5 39.9 32.7 40.2 31.8 40.2 H9.2 C7.9 40.2 6.8 39.1 6.8 37.8 Z";

const FRONT_RIB_XS = [11.3, 16.1, 20.9, 25.7] as const;
const ROOF_RIB_XS = [15.25, 20.05, 24.85] as const;

/**
 * Miniature vector hardware glyph for containerized / VM workloads running on a host.
 * Matches the console 48x48 HardwareGlyph library: anodized deep-blue corrugated
 * shipping container block with subtle 3/4 depth and a live status indicator.
 */
export function ContainerGlyph() {
  const uid = useId().replace(/:/g, "");
  const topId = `ctGlyphTop-${uid}`;
  const frontId = `ctGlyphFront-${uid}`;
  const sideId = `ctGlyphSide-${uid}`;
  const ribId = `ctGlyphRib-${uid}`;
  const clipId = `ctGlyphClip-${uid}`;

  return (
    <svg
      viewBox="0 0 48 48"
      className="h-10 w-10 drop-shadow-[0_2px_4px_rgba(15,23,42,0.14)]"
    >
      <defs>
        <linearGradient id={topId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#5584c4" />
          <stop offset="52%" stopColor="#2e5999" />
          <stop offset="100%" stopColor="#1e4078" />
        </linearGradient>
        <linearGradient id={frontId} x1="0" y1="0" x2="0.55" y2="1">
          <stop offset="0%" stopColor="#27508f" />
          <stop offset="50%" stopColor="#1a3869" />
          <stop offset="100%" stopColor="#10254a" />
        </linearGradient>
        <linearGradient id={sideId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#152b54" />
          <stop offset="100%" stopColor="#0b1730" />
        </linearGradient>
        <linearGradient id={ribId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#76a5e0" stopOpacity="0.72" />
          <stop offset="46%" stopColor="#2d5999" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#081329" stopOpacity="0.78" />
        </linearGradient>
        <clipPath id={clipId}>
          <path d={OUTER_PATH} />
        </clipPath>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        {/* Top roof deck */}
        <polygon points="6.5,15.4 15.5,7.8 41.6,7.8 33.4,15.4" fill={`url(#${topId})`} />
        {ROOF_RIB_XS.map((x) => (
          <line
            key={x}
            x1={x}
            y1="14"
            x2={x + 5}
            y2="9.6"
            stroke="#bae6fd"
            strokeOpacity="0.38"
            strokeWidth="0.95"
            strokeLinecap="round"
          />
        ))}

        {/* Right end-door service panel */}
        <polygon points="33.2,15.2 41.5,8 41.5,35 33.2,40.5" fill={`url(#${sideId})`} />
        <line x1="37.4" y1="12.2" x2="37.4" y2="36.6" stroke="#1f3e73" strokeWidth="0.7" />
        <circle cx="37.4" cy="20.2" r="2.9" fill="#22c55e" opacity="0.24" />
        <circle cx="37.4" cy="20.2" r="1.65" fill="#22c55e" />
        <circle cx="37" cy="19.7" r="0.5" fill="#bbf7d0" />
        <line
          x1="35.6"
          y1="26.4"
          x2="39.2"
          y2="23.8"
          stroke="#38bdf8"
          strokeOpacity="0.85"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
        <line
          x1="35.6"
          y1="29.8"
          x2="39.2"
          y2="27.2"
          stroke="#64748b"
          strokeWidth="1.2"
          strokeLinecap="round"
        />

        {/* Front corrugated container wall */}
        <rect x="6.5" y="15.2" width="26.9" height="25.3" fill={`url(#${frontId})`} />
        <rect
          x="9.4"
          y="18.4"
          width="21.3"
          height="18.7"
          rx="1.4"
          fill="#12284d"
          stroke="#4571b0"
          strokeOpacity="0.48"
          strokeWidth="0.65"
        />
        {FRONT_RIB_XS.map((x) => (
          <rect
            key={x}
            x={x}
            y="20.1"
            width="3.1"
            height="15.3"
            rx="0.95"
            fill={`url(#${ribId})`}
          />
        ))}

        {/* Internal bevel seams */}
        <line x1="7.2" y1="15.3" x2="33.3" y2="15.3" stroke="#93c5fd" strokeOpacity="0.55" strokeWidth="0.95" />
        <line x1="33.3" y1="15.3" x2="40.8" y2="8.8" stroke="#93c5fd" strokeOpacity="0.32" strokeWidth="0.8" />
        <line x1="33.3" y1="15.3" x2="33.3" y2="40.2" stroke="#537cb5" strokeOpacity="0.62" strokeWidth="0.9" />
      </g>

      {/* Watertight outer frame stroke */}
      <path d={OUTER_PATH} fill="none" stroke="#7094c4" strokeWidth="1.05" strokeLinejoin="round" />
    </svg>
  );
}
