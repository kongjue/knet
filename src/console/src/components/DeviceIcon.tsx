import { HardwareGlyph, type GlyphKind } from "./HardwareGlyph";
import { IconLaptop } from "./v5/KubaiIcons";
import { inferDeviceKind } from "../engine/normalize/clientsAndPorts";
import { useTelemetrySlice, type TelemetryState } from "../store/telemetryStore";
import type { ApRadioNode, ClientDevice, DeviceKind } from "../types/network";

interface IndexedDevice {
  kind: GlyphKind;
  model?: string;
}

const indexes = new WeakMap<readonly ClientDevice[], WeakMap<readonly ApRadioNode[], Map<string, IndexedDevice>>>();

/** Kinds and models by MAC, address and name, built once per client/AP list pair. */
function deviceIndex(clients: readonly ClientDevice[], apNodes: readonly ApRadioNode[]): Map<string, IndexedDevice> {
  let byAp = indexes.get(clients);
  if (!byAp) {
    byAp = new WeakMap();
    indexes.set(clients, byAp);
  }
  let index = byAp.get(apNodes);
  if (!index) {
    index = new Map();
    for (const c of clients) {
      const entry: IndexedDevice = {
        kind: c.kind,
        model: [c.model, c.name, c.alias].filter(Boolean).join(" ") || undefined,
      };
      if (c.name) index.set(c.name, entry);
      if (c.alias) index.set(c.alias, entry);
      if (c.ip) index.set(c.ip, entry);
      if (c.mac) index.set(c.mac.toUpperCase(), entry);
    }
    for (const ap of apNodes) {
      const entry: IndexedDevice = {
        kind: /无线|wireless|mesh/i.test(ap.backhaul) ? "mesh-ap" : "router-ap",
        model: [ap.model, ap.name].filter(Boolean).join(" ") || undefined,
      };
      if (ap.name && !index.has(ap.name)) index.set(ap.name, entry);
      if (ap.ip && !index.has(ap.ip)) index.set(ap.ip, entry);
      if (ap.mac && !index.has(ap.mac.toUpperCase())) index.set(ap.mac.toUpperCase(), entry);
    }
    byAp.set(apNodes, index);
  }
  return index;
}

/** Traffic of the router itself is listed under its own addresses and label. */
function isRouter(ip: string, name: string, router: TelemetryState["snap"]["router"]): boolean {
  if (ip && [router.gatewayIp, "127.0.0.1", "::1"].includes(ip)) return true;
  return /主路由|main router/i.test(name);
}

/** What the name says it is. `pc-tower` is the catch-all there, so it says nothing. */
function namedKind(name: string, mac: string, ip: string): DeviceKind | undefined {
  const kind = inferDeviceKind(name, "", mac, ip);
  return kind === "pc-tower" ? undefined : kind;
}

/**
 * The picture of a device, for every place that names one. Give `kind` when it is
 * at hand; otherwise the MAC, address or name finds it, and what the name says is the last resort.
 * A device nobody can identify gets a plain outline rather than a wrong picture.
 */
export function DeviceIcon({ kind, model, mac = "", ip = "", name = "", size = 22, dim = false }: {
  kind?: DeviceKind;
  model?: string;
  mac?: string;
  ip?: string;
  name?: string;
  size?: number;
  dim?: boolean;
}) {
  const known = useTelemetrySlice((s: TelemetryState): GlyphKind | undefined => {
    if (kind) return kind;
    const index = deviceIndex(s.snap.clients, s.snap.apNodes);
    const hit = index.get(mac.toUpperCase()) ?? index.get(ip) ?? index.get(name);
    return hit?.kind ?? (isRouter(ip, name, s.snap.router) ? "gateway" : undefined);
  });
  const knownModel = useTelemetrySlice((s: TelemetryState): string | undefined => {
    if (model) return model;
    const index = deviceIndex(s.snap.clients, s.snap.apNodes);
    const hit = index.get(mac.toUpperCase()) ?? index.get(ip) ?? index.get(name);
    return hit?.model;
  });
  const shown = known ?? namedKind(name, mac, ip);
  const shownModel = knownModel ?? (name || undefined);
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center ${dim ? "opacity-50" : ""}`}
      style={{ width: size, height: size }}
    >
      {shown ? (
        <span className="inline-flex shrink-0" style={{ transform: `scale(${size / 28})` }}>
          <HardwareGlyph kind={shown} model={shownModel} size="xs" />
        </span>
      ) : (
        <IconLaptop size={Math.round(size * 0.7)} className="text-[var(--u5-ink-3)]" />
      )}
    </span>
  );
}
