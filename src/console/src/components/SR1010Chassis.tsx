import "./sr1010.css";
import { tr } from "../i18n/index.ts";
import { memo, type ReactNode } from "react";
import { ChassisLead } from "./ChassisLead";
import type { EthernetPort } from "../types/network";
import { framePose, presetPose, shell, useChassisOrbit, type Perspective } from "./useChassisOrbit";

export type { Perspective } from "./useChassisOrbit";
export { SR1010Defs } from "./SR1010Defs";

// ZTE 星云 MAX (SR1010): 150 x 106 x 34 mm at 6 SVG units/mm (900 x 636 x 204).
// Port face layout, left to right: POWER | LAN1..LAN4 (2.5GE bracket) | gap | WAN | RESET | USB 3.0.
export const rearKeys = ["POWER", "eth1", "eth2", "eth3", "eth4", "eth0", "RESET", "USB 3.0"] as const;

type EthPortSpec = {
  id: "eth0" | "eth1" | "eth2" | "eth3" | "eth4";
  label: string;
  x: number;
  spread: number;
};

const ethSpecs: readonly EthPortSpec[] = [
  { id: "eth1", label: "LAN1", x: 223, spread: -22 },
  { id: "eth2", label: "LAN2", x: 317, spread: -10 },
  { id: "eth3", label: "LAN3", x: 411, spread: 0 },
  { id: "eth4", label: "LAN4", x: 505, spread: 10 },
  { id: "eth0", label: "WAN",  x: 634, spread: 24 },
];

// Socket centres in the rear faceplate's SVG coordinate system (x: 0..900, y: 0..204).
const powerJack = { x: 112, y: 92 };
const jackY = 92;
const plugY = jackY + 6; // aligns RJ45 insert with the 62x35 main cavity and top latch notch
const resetPos = { x: 716, y: 92 };
const usbPos = { x: 792, y: 92 };
const labelY = 152;

const repeat = (n: number, draw: (i: number) => ReactNode) => Array.from({ length: n }, (_, i) => draw(i));

function linked(port?: EthernetPort) {
  return !!port && port.status.startsWith("up");
}

function findPort(ports: EthernetPort[] | undefined, id: string) {
  return ports?.find((p) => p.id.toLowerCase() === id);
}

// Compress throughput logarithmically and cap visual LED cadence at 2.5 cycles/second.
export function activityInterval(port?: EthernetPort) {
  if (!linked(port) || !port?.ratesValid) return;
  if (typeof port.rxMbps !== "number" || typeof port.txMbps !== "number") return;
  const rate = port.rxMbps + port.txMbps;
  if (!Number.isFinite(rate) || rate <= 0 || port.rxMbps < 0 || port.txMbps < 0) return;
  return Math.max(400, Math.round(1500 / (1 + 0.85 * Math.log10(1 + 20 * rate))));
}

// Clean matte white unbranded lid with generously rounded corners and soft perimeter bevel.
const Lid = memo(function Lid() {
  return (
    <g>
      <rect
        x="0"
        y="0"
        width="900"
        height="636"
        rx={shell.corner}
        ry={shell.corner}
        fill="url(#sr-lid)"
      />
      <rect
        x="1"
        y="1"
        width="898"
        height="634"
        rx={shell.corner - 0.5}
        ry={shell.corner - 0.5}
        fill="none"
        stroke="var(--sr-edge, rgba(85, 98, 118, 0.4))"
        strokeWidth="2"
      />
      {/* Soft chamfered lid edge highlight */}
      <rect
        x="7"
        y="7"
        width="886"
        height="622"
        rx={shell.corner - 5.5}
        ry={shell.corner - 5.5}
        fill="none"
        stroke="var(--sr-lid-rim, rgba(255, 255, 255, 0.72))"
        strokeWidth="2"
      />
    </g>
  );
});

// Left side wall (seen from the port side): matte white plastic with 4 columns x 7 rows of horizontal vent slots.
const ventCols = [114, 223, 332, 441];
const ventRows = [48, 65.5, 83, 100.5, 118, 135.5, 153];
const SideWall = memo(function SideWall({ vented }: { vented: boolean }) {
  return (
    <g>
      <rect x="47" y="0" width="542" height="205" fill={vented ? "url(#sr-side-l)" : "url(#sr-side-r)"} />
      {/* Soft lid-edge highlight and bottom casing parting seam */}
      <line x1="47" y1="3" x2="589" y2="3" stroke="var(--sr-wall-hi, rgba(255, 255, 255, 0.7))" strokeWidth="2.4" />
      <line x1="47" y1="181" x2="589" y2="181" stroke="var(--sr-seam, rgba(110, 122, 140, 0.28))" strokeWidth="1.8" />
      <line x1="47" y1="183.2" x2="589" y2="183.2" stroke="var(--sr-wall-hi, rgba(255, 255, 255, 0.45))" strokeWidth="1.2" />
      <line x1="47" y1="203.5" x2="589" y2="203.5" stroke="var(--sr-edge, rgba(100, 112, 130, 0.34))" strokeWidth="2" />
      {vented &&
        ventCols.map((cx) =>
          ventRows.map((ry) => (
            <g key={cx + ":" + ry}>
              <rect x={cx} y={ry - 3.2} width="80" height="6.4" rx="3.2" fill="var(--sr-vent, #3c434e)" />
              <rect x={cx + 1} y={ry - 3.1} width="78" height="2" rx="1" fill="#1e232b" opacity="0.55" />
              <line
                x1={cx + 3}
                y1={ry + 3.9}
                x2={cx + 77}
                y2={ry + 3.9}
                stroke="var(--sr-wall-hi, rgba(255, 255, 255, 0.55))"
                strokeWidth="1"
              />
            </g>
          )),
        )}
    </g>
  );
});

// Plain matte white front wall (side without ports) — no LED or invented features.
const PlainFrontWall = memo(function PlainFrontWall() {
  return (
    <g>
      <rect x="47" y="0" width="806" height="205" fill="url(#sr-wall)" />
      <line x1="47" y1="3" x2="853" y2="3" stroke="var(--sr-wall-hi, rgba(255, 255, 255, 0.72))" strokeWidth="2.4" />
      <line x1="47" y1="181" x2="853" y2="181" stroke="var(--sr-seam, rgba(110, 122, 140, 0.28))" strokeWidth="1.8" />
      <line x1="47" y1="183.2" x2="853" y2="183.2" stroke="var(--sr-wall-hi, rgba(255, 255, 255, 0.45))" strokeWidth="1.2" />
      <line x1="47" y1="203.5" x2="853" y2="203.5" stroke="var(--sr-edge, rgba(100, 112, 130, 0.34))" strokeWidth="2" />
    </g>
  );
});

// Single small green link/activity LED at the top-left of each RJ45 metallic shell.
function PortLed({ port, still = false }: { port?: EthernetPort; still?: boolean }) {
  const up = linked(port);
  const interval = still ? undefined : activityInterval(port);
  const delay = Number(port?.id.slice(-1) || 0) * 137;
  return (
    <g transform="translate(-28 -22)">
      <rect x="-7.5" y="-4.5" width="15" height="9" rx="1.6" fill="#464d56" />
      <g
        className={interval ? "bk-activity" : undefined}
        style={interval ? { animationDuration: `${interval}ms`, animationDelay: `-${delay}ms` } : undefined}
      >
        {up && <circle r="11.5" fill="#22c55e" opacity=".32" />}
        <rect x="-6.2" y="-3.4" width="12.4" height="6.8" rx="1.2" fill={up ? "#34e06c" : "#8d96a0"} />
        {up && <path d="M-4.5 -1.8H2.2" stroke="#ffffff" strokeOpacity=".72" strokeWidth="1.3" />}
      </g>
    </g>
  );
}

// Light metallic RJ45 shell with top latch notch, 8 gold pins at the bottom, and top-left green LED.
function Rj45Jack({ port, still = false }: { port?: EthernetPort; still?: boolean }) {
  return (
    <g>
      {/* Metallic EMI shell */}
      <rect x="-42" y="-35" width="84" height="70" rx="2.5" fill="url(#sr-metal)" stroke="#8b94a0" strokeWidth="1.6" />
      {/* Inner recessed metallic bezel highlight */}
      <rect x="-39.5" y="-32.5" width="79" height="65" rx="1.5" fill="none" stroke="#ffffff" strokeOpacity=".58" strokeWidth="1" />
      {/* Stamped side retention dimples */}
      <rect x="-39" y="-5" width="3.5" height="14" rx="1.2" fill="#9da5b0" opacity=".7" />
      <rect x="35.5" y="-5" width="3.5" height="14" rx="1.2" fill="#9da5b0" opacity=".7" />
      {/* Inverted-T RJ45 opening: latch notch at TOP, wide pin opening at BOTTOM */}
      <path
        d="M-13 -27H13V-19H22V-11H31V24H-31V-11H-22V-19H-13Z"
        fill="url(#sr-cavity)"
        stroke="#4f5763"
        strokeWidth="1.5"
      />
      {/* Internal rear contact shelf */}
      <path d="M-26 6H26L22 22H-22Z" fill="#11151b" opacity=".85" />
      {/* 8 gold/copper contact pins along the bottom edge */}
      {repeat(8, (i) => (
        <rect key={i} x={-21.5 + i * 5.8} y="10" width="2.4" height="12.5" rx="0.8" fill="url(#sr-gold)" />
      ))}
      <PortLed port={port} still={still} />
    </g>
  );
}

function PowerJack() {
  return (
    <g>
      <rect x="-26" y="-34" width="52" height="68" rx="4" fill="var(--sr-recess, #cfd5de)" stroke="var(--sr-recess-edge, #b7bfcb)" strokeWidth="1.4" />
      <rect x="-22" y="-29" width="44" height="58" rx="3" fill="url(#sr-dc)" stroke="#1b1f26" strokeWidth="1.4" />
      <circle r="16.5" fill="url(#sr-cavity)" stroke="#4c535e" strokeWidth="1.6" />
      <circle r="11" fill="#0d1015" />
      <circle r="4.8" fill="url(#sr-metal)" stroke="#4d5560" strokeWidth="1" />
    </g>
  );
}

function ResetPinhole() {
  return (
    <g>
      <circle r="7.5" fill="var(--sr-recess, #cfd5de)" stroke="var(--sr-wall-hi, rgba(255,255,255,0.6))" strokeWidth="1.2" />
      <circle r="4.8" fill="#2b313a" />
      <circle r="2.6" fill="#111419" />
    </g>
  );
}

function Usb3Port() {
  return (
    <g>
      <rect x="-38" y="-19" width="76" height="38" rx="3.5" fill="var(--sr-recess, #cfd5de)" stroke="var(--sr-recess-edge, #b7bfcb)" strokeWidth="1.2" />
      <rect x="-35" y="-16" width="70" height="32" rx="2.2" fill="url(#sr-metal)" stroke="#7c8591" strokeWidth="1.5" />
      <rect x="-30" y="-11.5" width="60" height="23" rx="1.4" fill="url(#sr-cavity)" />
      {/* Bright blue USB 3.0 tongue */}
      <rect x="-28" y="-1" width="56" height="10.5" rx="1" fill="url(#sr-usb-blue)" stroke="#62b6ff" strokeWidth="0.9" />
      {repeat(4, (i) => (
        <rect key={i} x={-19 + i * 11.5} y="-1.5" width="4.5" height="3.2" rx="0.6" fill="url(#sr-gold)" opacity=".9" />
      ))}
    </g>
  );
}

type PanelProps = {
  ports: EthernetPort[];
  online: boolean;
};

function RearPortFace({ ports, still }: { ports: EthernetPort[]; still?: boolean }) {
  const hit = (id: string, x: number, y: number, w: number, h: number, art: ReactNode) => (
    <g key={id} transform={`translate(${x} ${y})`} className={still ? undefined : "bk-hit"}>
      {art}
      {!still && <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="transparent" data-port={id} />}
    </g>
  );

  return (
    <g>
      {/* Matte white plastic rear wall */}
      <rect x="47" y="0" width="806" height="205" fill="url(#sr-wall)" />
      <line x1="47" y1="3" x2="853" y2="3" stroke="var(--sr-wall-hi, rgba(255, 255, 255, 0.78))" strokeWidth="2.4" />
      <line x1="47" y1="181" x2="853" y2="181" stroke="var(--sr-seam, rgba(110, 122, 140, 0.28))" strokeWidth="1.8" />
      <line x1="47" y1="183.2" x2="853" y2="183.2" stroke="var(--sr-wall-hi, rgba(255, 255, 255, 0.45))" strokeWidth="1.2" />
      <line x1="47" y1="203.5" x2="853" y2="203.5" stroke="var(--sr-edge, rgba(100, 112, 130, 0.34))" strokeWidth="2" />

      {/* Subtle recessed socket pockets for LAN1..LAN4 group and standalone WAN */}
      <rect
        x="176"
        y="53"
        width="376"
        height="78"
        rx="4"
        fill="var(--sr-recess, #cfd5de)"
        stroke="var(--sr-recess-edge, #b7bfcb)"
        strokeWidth="1.2"
      />
      {/* Thin white vertical plastic dividers between LAN1..LAN4 */}
      {[270, 364, 458].map((x) => (
        <rect key={x} x={x - 2.5} y="54" width="5" height="76" fill="url(#sr-wall)" />
      ))}
      <rect
        x="588"
        y="53"
        width="92"
        height="78"
        rx="4"
        fill="var(--sr-recess, #cfd5de)"
        stroke="var(--sr-recess-edge, #b7bfcb)"
        strokeWidth="1.2"
      />

      {/* Thin "2.5GE" grouping bracket above LAN1..LAN4 */}
      <path
        d="M180 48V37H334M394 37H548V48"
        fill="none"
        stroke="var(--sr-bracket, #aeb6c2)"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text
        x="364"
        y="41.5"
        fill="var(--sr-label, #88919e)"
        fontFamily="system-ui, -apple-system, Arial, sans-serif"
        fontWeight="600"
        fontSize="12.5"
        letterSpacing="0.7"
        textAnchor="middle"
      >
        2.5GE
      </text>

      {/* Sockets */}
      {hit("POWER", powerJack.x, powerJack.y, 60, 76, <PowerJack />)}
      {ethSpecs.map((spec) =>
        hit(
          spec.id,
          spec.x,
          jackY,
          88,
          78,
          <Rj45Jack port={findPort(ports, spec.id)} still={still} />,
        ),
      )}
      {hit("RESET", resetPos.x, resetPos.y, 34, 42, <ResetPinhole />)}
      {hit("USB 3.0", usbPos.x, usbPos.y, 80, 48, <Usb3Port />)}

      {/* Small light-grey labels BELOW the sockets */}
      <g
        fill="var(--sr-label, #88919e)"
        fontFamily="system-ui, -apple-system, Arial, sans-serif"
        fontWeight="600"
        fontSize="12.5"
        letterSpacing="0.5"
        textAnchor="middle"
      >
        <text x={powerJack.x} y={labelY}>POWER</text>
        {ethSpecs.map((spec) => (
          <text key={spec.id} x={spec.x} y={labelY}>{spec.label}</text>
        ))}
        <text x={resetPos.x} y={labelY}>RESET</text>
        <text x={usbPos.x} y={labelY}>USB 3.0</text>
      </g>
    </g>
  );
}

// Four rounded vertical corner columns + flat left (vented) and right (plain) walls + bottom plate.
const EnclosureWalls = memo(function EnclosureWalls() {
  const { width, height, depth, corner } = shell;
  const steps = 6;
  const arc = Math.PI / (2 * steps);
  const stripW = 2 * corner * Math.tan(arc / 2) + 1.5;
  const sideW = depth - 2 * corner + 2;
  const wallH = height + 1;

  const corners: Array<{ sx: -1 | 1; sz: -1 | 1; startDeg: number }> = [
    { sx: 1, sz: 1, startDeg: 0 },     // Rear-Right (+Z -> +X)
    { sx: 1, sz: -1, startDeg: 90 },   // Front-Right (+X -> -Z)
    { sx: -1, sz: -1, startDeg: 180 }, // Front-Left (-Z -> -X)
    { sx: -1, sz: 1, startDeg: 270 },  // Rear-Left (-X -> +Z)
  ];

  return (
    <>
      {/* Bottom enclosure plate */}
      <div
        className="sr-bottom"
        style={{
          width,
          height: depth,
          borderRadius: corner,
          transform: `translate(-50%, -50%) rotateX(-90deg) translateZ(${height / 2}px)`,
        }}
      />
      {/* Left side wall (vented) */}
      <svg
        viewBox={`47 0 ${sideW} ${wallH}`}
        preserveAspectRatio="none"
        className="sr-wall-svg"
        style={{
          width: sideW,
          height: wallH,
          transform: `translate(-50%, -50%) rotateY(-90deg) translateZ(${width / 2}px)`,
        }}
      >
        <SideWall vented />
      </svg>
      {/* Right side wall (plain white) */}
      <svg
        viewBox={`47 0 ${sideW} ${wallH}`}
        preserveAspectRatio="none"
        className="sr-wall-svg"
        style={{
          width: sideW,
          height: wallH,
          transform: `translate(-50%, -50%) rotateY(90deg) translateZ(${width / 2}px)`,
        }}
      >
        <SideWall vented={false} />
      </svg>
      {/* Smooth tangent vertical strips around all four vertical corners, blending seamlessly into adjacent walls */}
      {corners.flatMap(({ sx, sz, startDeg }) => {
        const cx = sx * (width / 2 - corner);
        const cz = sz * (depth / 2 - corner);
        const sidePrefix = sx < 0 ? "l" : "r";
        return repeat(steps, (i) => {
          const deg = startDeg + (i + 0.5) * (90 / steps);
          const a = (deg * Math.PI) / 180;
          const x = cx + corner * Math.sin(a);
          const z = cz + corner * Math.cos(a);
          // Smoothly blend from the rear/front wall tone (cos^2 = 1) to the left/right side wall tone (sin^2 = 1)
          const wallPct = Math.round(Math.cos(a) * Math.cos(a) * 100);
          return (
            <div
              key={`${sx}/${sz}/${i}`}
              className="sr-corner"
              style={{
                width: stripW,
                height: wallH,
                backgroundImage:
                  `linear-gradient(180deg, var(--sr-wall-hi) 0 1.6%, transparent 1.6% 88%, var(--sr-seam) 88% 89.1%, var(--sr-wall-hi) 89.1% 90.1%, transparent 90.1% 99%, var(--sr-edge) 99% 100%), ` +
                  `linear-gradient(180deg, color-mix(in srgb, var(--sr-wall-top) ${wallPct}%, var(--sr-side-${sidePrefix}-top)), color-mix(in srgb, var(--sr-wall-a) ${wallPct}%, var(--sr-side-${sidePrefix}-a)) 11%, color-mix(in srgb, var(--sr-wall-b) ${wallPct}%, var(--sr-side-${sidePrefix}-b)) 84%, color-mix(in srgb, var(--sr-wall-c) ${wallPct}%, var(--sr-side-${sidePrefix}-c)))`,
                transform: `translate(-50%, -50%) translate3d(${x}px, 0px, ${z}px) rotateY(${deg}deg)`,
              }}
            />
          );
        });
      })}
    </>
  );
});

const { width, height, depth, corner } = shell;
const flatFaceW = width - 2 * corner + 2;
const wallH = height + 1;

const shadowStyle = {
  width: width - 24,
  height: depth - 24,
  borderRadius: corner - 4,
  transform: `translate(-50%, -50%) rotateX(90deg) translateZ(-${height / 2 + 6}px)`,
};
const lidStyle = {
  width,
  height: depth,
  transform: `translate(-50%, -50%) rotateX(90deg) translateZ(${height / 2}px)`,
};
const panelStyle = (front: boolean) => ({
  width: flatFaceW,
  height: wallH,
  transform: `translate(-50%, -50%) rotateY(${front ? 180 : 0}deg) translateZ(${depth / 2}px)`,
});

// Simplified crisp SVG icon for very small sizes (27px / 35px):
// keeps DOM minimal and reads clearly as a flat white box with a row of ports on both themes.
function SR1010CompactGlyph({ size, ports }: { size: number; ports?: EthernetPort[] }) {
  const h = Math.round(size * 0.56);
  const lanXs = [15.5, 24, 32.5, 41];
  const wanX = 52;
  return (
    <svg
      width={size}
      height={h}
      viewBox="0 0 80 45"
      className="sr-compact-glyph"
      aria-hidden="true"
    >
      {/* Soft contact shadow */}
      <rect x="5" y="38.5" width="70" height="4.5" rx="2.2" fill="var(--sr-compact-shadow, rgba(15, 23, 42, 0.16))" />
      {/* Matte white top lid in shallow perspective */}
      <path
        d="M11 6.5 Q12 4.5 14.5 4.5 H65.5 Q68 4.5 69 6.5 L75 18.5 H5 Z"
        fill="var(--sr-lid-b, #eef1f6)"
        stroke="var(--sr-compact-edge, rgba(78, 92, 112, 0.48))"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      {/* Matte white front port face */}
      <rect
        x="4.5"
        y="18"
        width="71"
        height="21"
        rx="3.5"
        fill="var(--sr-wall-a, #e7ebf1)"
        stroke="var(--sr-compact-edge, rgba(78, 92, 112, 0.48))"
        strokeWidth="1.45"
      />
      {/* Subtle bottom parting line */}
      <line x1="6.5" y1="35.5" x2="73.5" y2="35.5" stroke="var(--sr-seam, rgba(110, 122, 140, 0.3))" strokeWidth="0.9" />
      {/* POWER jack */}
      <rect x="8.2" y="23.5" width="4.4" height="7.5" rx="1" fill="#323842" />
      {/* LAN1..LAN4 sockets */}
      {lanXs.map((x, i) => {
        const up = linked(findPort(ports, `eth${i + 1}`));
        return (
          <g key={i}>
            <rect x={x} y="23" width="6.8" height="8.5" rx="0.9" fill="#bcc4cf" stroke="#7d8694" strokeWidth="0.7" />
            <rect x={x + 1.2} y="25" width="4.4" height="5" rx="0.5" fill="#252b34" />
            {up && <rect x={x + 0.7} y="23.6" width="1.9" height="1.5" rx="0.4" fill="#22c55e" />}
          </g>
        );
      })}
      {/* Gap + WAN socket */}
      <g>
        <rect x={wanX} y="23" width="6.8" height="8.5" rx="0.9" fill="#bcc4cf" stroke="#7d8694" strokeWidth="0.7" />
        <rect x={wanX + 1.2} y="25" width="4.4" height="5" rx="0.5" fill="#252b34" />
        {linked(findPort(ports, "eth0")) && (
          <rect x={wanX + 0.7} y="23.6" width="1.9" height="1.5" rx="0.4" fill="#22c55e" />
        )}
      </g>
      {/* Blue USB 3.0 */}
      <rect x="64" y="25.2" width="7.2" height="4.4" rx="0.8" fill="#1476d8" stroke="#7d8694" strokeWidth="0.65" />
    </svg>
  );
}

type InteractiveChassisProps = PanelProps & {
  size?: undefined;
  view: Perspective;
  manual?: boolean;
  onCamera: (view: Perspective, manual: boolean) => void;
  select: (id: string) => void;
};

type StaticChassisProps = {
  size: number;
  ports?: EthernetPort[];
  leads?: boolean;
};

export type ChassisProps = InteractiveChassisProps | StaticChassisProps;

function SR1010InteractiveChassis({ view, manual = false, onCamera, select, ...props }: InteractiveChassisProps) {
  const { stage, body, controls } = useChassisOrbit(view, manual, onCamera, select);
  return (
    <div
      className="bk-drawing"
      data-visible="true"
      role="group"
      tabIndex={0}
      ref={stage}
      {...controls}
      aria-label={tr("机箱，拖动或用方向键旋转，轻点顶盖俯视，回车切换正背面，Home 键回正")}
    >
      <div className="bk-orbit" ref={body} aria-hidden="true">
        <div className="bk-shadow" style={shadowStyle} />
        <EnclosureWalls />
        <ChassisLead id="POWER" kind="dc" {...powerJack} spread={-40} plugged={props.online} />
        {ethSpecs.map((spec) => {
          const port = findPort(props.ports, spec.id);
          const up = props.online && linked(port);
          return (
            <ChassisLead
              key={spec.id}
              id={spec.id}
              kind="rj45"
              x={spec.x}
              y={plugY}
              spread={spec.spread}
              plugged={up}
              isWan={port?.role === "WAN1" || port?.role === "WAN2"}
              rxMbps={up && port?.ratesValid ? port.rxMbps : undefined}
              txMbps={up && port?.ratesValid ? port.txMbps : undefined}
            />
          );
        })}
        <svg viewBox={`0 0 ${width} ${depth}`} className="bk-lid" data-face="top" style={lidStyle}>
          <Lid />
        </svg>
        <svg
          viewBox={`47 0 ${flatFaceW} ${wallH}`}
          preserveAspectRatio="none"
          data-face="rear"
          style={panelStyle(false)}
        >
          <RearPortFace ports={props.ports} />
        </svg>
        <svg
          viewBox={`47 0 ${flatFaceW} ${wallH}`}
          preserveAspectRatio="none"
          data-face="front"
          style={panelStyle(true)}
        >
          <PlainFrontWall />
        </svg>
      </div>
    </div>
  );
}

export function SR1010Chassis(props: ChassisProps) {
  if (typeof props.size === "number") {
    const { size, ports, leads = false } = props;
    if (size <= 48 && !leads) {
      return <SR1010CompactGlyph size={size} ports={ports} />;
    }
    const pose = presetPose("rear", 0);
    const boxH = leads ? Math.round(size * 0.56) : Math.round(size * 0.48);
    const { transform, project } = framePose(pose, size, boxH, leads);
    const staticProject = leads ? { project, yaw: pose.yaw, pitch: pose.pitch } : undefined;
    const online = Boolean(ports && ports.length > 0);
    return (
      <div className="bk-mini" style={{ width: size, height: boxH }} aria-hidden="true">
        <div className="bk-orbit" style={{ transform }}>
          <div className="bk-shadow" style={shadowStyle} />
          <EnclosureWalls />
          {leads && (
            <>
              <ChassisLead id="POWER" kind="dc" {...powerJack} spread={-40} plugged={online} staticProject={staticProject} />
              {ethSpecs.map((spec) => {
                const port = findPort(ports, spec.id);
                const up = online && linked(port);
                return (
                  <ChassisLead
                    key={spec.id}
                    id={spec.id}
                    kind="rj45"
                    x={spec.x}
                    y={plugY}
                    spread={spec.spread}
                    plugged={up}
                    isWan={port?.role === "WAN1" || port?.role === "WAN2"}
                    rxMbps={up && port?.ratesValid ? port.rxMbps : undefined}
                    txMbps={up && port?.ratesValid ? port.txMbps : undefined}
                    staticProject={staticProject}
                  />
                );
              })}
            </>
          )}
          <svg viewBox={`0 0 ${width} ${depth}`} className="bk-lid" data-face="top" style={lidStyle}>
            <Lid />
          </svg>
          <svg
            viewBox={`47 0 ${flatFaceW} ${wallH}`}
            preserveAspectRatio="none"
            data-face="rear"
            style={panelStyle(false)}
          >
            <RearPortFace ports={ports ?? []} still />
          </svg>
        </div>
      </div>
    );
  }
  return <SR1010InteractiveChassis {...props} />;
}
