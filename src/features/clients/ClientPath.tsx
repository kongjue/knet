import { Fragment, type ReactNode } from "react";
import { HardwareGlyph } from "../../components/HardwareGlyph";
import { IspCarrierLogo } from "../../components/IspCarrierLogo";
import { wifiSignalTextClass } from "../../lib/signalTone";
import { tr } from "../../i18n";
import type { ApRadioNode, ClientDevice } from "../../types/network";
import { fmtHop, type Carrier } from "./LatencyTest";

interface Node {
  icon: (size: "sm" | "md") => ReactNode;
  title: string;
  sub: Array<string | undefined>;
  link?: string;
  /** Drawn dashed: this hop goes through the air. */
  air?: boolean;
  tone?: string;
  ok: boolean;
}

function Line({ air, tone }: { air?: boolean; tone: string }) {
  return <span className={`min-w-2 flex-1 border-t-[1.5px] border-current opacity-60 ${air ? "border-dashed" : ""} ${tone}`} />;
}

const speed = (mbps?: number) => (!mbps ? "" : mbps >= 1000 ? mbps / 1000 + "G" : mbps + "M");

/** Device → sub-router → router → line, laid out like the original console. */
export function ClientPath({ client: c, ap, apName, port, exit, carrier, compact }: {
  client: ClientDevice;
  ap?: ApRadioNode;
  apName: string;
  port?: string;
  exit: string;
  carrier: Carrier;
  compact: boolean;
}) {
  const signal = typeof c.signalDbm === "number" && c.signalDbm < 0;
  const blocked = exit === "block";
  const nodes: Node[] = [
    {
      icon: (size) => <HardwareGlyph kind={c.kind} size={size} />,
      title: c.alias || c.name, sub: [c.ip, c.mac], ok: c.online, air: c.wireless,
      link: c.kind === "container" ? tr("内部网络") : signal ? `${(c.band ?? "").toUpperCase()} ${c.signalDbm} dBm` : [speed(c.linkSpeedMbps), apName ? tr("经子路由") : tr("有线")].filter(Boolean).join(" "),
      tone: signal ? wifiSignalTextClass(c.signalDbm!) : undefined,
    },
    ...(c.hostName ? [{
      icon: (size: "sm" | "md") => <HardwareGlyph kind={c.kind === "container" ? "pc-tower" : "router-ap"} size={size} />,
      title: c.hostName, sub: [c.kind === "container" ? tr("容器所在主机") : tr("上级路由器")], ok: true,
      link: tr("有线"),
    }] : []),
    ...(apName ? [{
      icon: (size: "sm" | "md") => <HardwareGlyph kind="mesh-ap" model={`${ap?.model ?? ""} ${apName}`} size={size} />,
      title: apName, sub: [c.ssid, ap?.ip], ok: ap?.online ?? true,
      link: speed(ap?.backhaulSpeedMbps) || tr("有线回程"),
    }] : []),
    {
      icon: (size) => <HardwareGlyph kind="gateway" size={size} />,
      title: tr("主路由"), sub: [port, location.hostname], ok: true,
      link: blocked ? tr("已阻断") : carrier.ms ? fmtHop(carrier.ms) : exit.toUpperCase(),
      tone: blocked ? "text-[var(--u5-bad)]" : undefined,
    },
    {
      icon: (size) => <IspCarrierLogo carrierId={carrier.id} size={size === "md" ? 40 : 30} />,
      title: carrier.name || tr("互联网"), sub: [exit === "wan1" || exit === "wan2" ? exit.toUpperCase() : undefined, carrier.ip], ok: !blocked,
    },
  ];
  const tone = (n: Node) => n.tone ?? (n.ok ? "text-[var(--u5-ok)]" : "text-[var(--u5-ink-3)]");
  const dot = (n: Node) => <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${n.ok ? "bg-[var(--u5-ok)]" : "bg-[var(--u5-offline)]"}`} />;
  return (
    <div className="u5-m-card shrink-0 p-4 md:border md:border-[var(--u5-hairline)] md:shadow-none">
      {compact ? (
        <div className="grid grid-cols-2 gap-x-3 gap-y-4">
          {nodes.map((n, i) => (
            <div key={i} className="flex min-w-0 items-center gap-2.5">
              <div className={`flex w-10 shrink-0 justify-center ${n.ok ? "" : "opacity-50"}`}>{n.icon("sm")}</div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-ink)]">{dot(n)}<span className="truncate">{n.title}</span></div>
                <div className="u5-mono mt-0.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{n.sub.find(Boolean)}</div>
                {n.link && <div className={`u5-mono mt-0.5 truncate text-[length:var(--u5-fs-xs)] font-medium ${tone(n)}`}>{n.link}</div>}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid justify-items-stretch" style={{ gridTemplateColumns: nodes.map((n) => (n.link ? "auto minmax(min-content, 1fr)" : "auto")).join(" ") }}>
          {nodes.map((n, i) => {
            const before = nodes[i - 1];
            const col = i * 2 + 1;
            return (
              <Fragment key={i}>
                <div className={`flex h-12 items-center justify-center ${n.ok ? "" : "opacity-50"}`} style={{ gridColumn: col, gridRow: 1 }}>{n.icon("md")}</div>
                <div className="mt-2 flex items-center" style={{ gridColumn: col, gridRow: 2 }}>
                  {before ? <Line air={before.air} tone={tone(before)} /> : <span className="flex-1" />}
                  <div className="flex max-w-[220px] items-center gap-1.5 px-2 text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{dot(n)}<span className="truncate" title={n.title}>{n.title}</span></div>
                  {n.link ? <Line air={n.air} tone={tone(n)} /> : <span className="flex-1" />}
                </div>
                <div className="u5-mono mt-0.5 flex flex-col items-center text-[length:var(--u5-fs-xs)] leading-[1.5] text-[var(--u5-ink-3)]" style={{ gridColumn: col, gridRow: 3 }}>
                  {n.sub.filter(Boolean).map((s) => <span key={s} className="max-w-[220px] truncate">{s}</span>)}
                </div>
                {n.link && (
                  <div className={`mt-2 flex items-center ${tone(n)}`} style={{ gridColumn: col + 1, gridRow: 2 }}>
                    <Line air={n.air} tone="" />
                    <span className="u5-mono whitespace-nowrap px-1.5 text-[length:var(--u5-fs-xs)] font-medium">{n.link}</span>
                    <Line air={n.air} tone="" />
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
