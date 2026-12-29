import type { ClientDevice } from "../types/network";

/** What hangs off a machine that is itself on a LAN socket. */
export interface HostLink {
  hostId: string;
  /** A container or virtual machine inside the host, or a device behind it. */
  container: boolean;
}

type Row = Pick<ClientDevice, "id" | "mac" | "kind" | "online" | "portLabel" | "uplinkNodeId" | "band" | "name" | "alias" | "hostname" | "model" | "hostChoice">;

const bytes = (mac: string) => mac.toLowerCase().replace(/-/g, ":");
/** Docker numbers its interfaces 02:42 followed by the address. */
const isDocker = (mac: string) => bytes(mac).startsWith("02:42:");
/** Made up by software: containers, virtual machines and phones hiding their real address. */
const isVirtual = (mac: string) => (parseInt(mac.slice(0, 2), 16) & 2) !== 0;
const text = (c: Row) => `${c.alias || ""} ${c.name} ${c.hostname || ""} ${c.model || ""}`;
const isServer = (c: Row) => /nas|飞牛|fnos|群晖|synology|qnap|威联通|绿联|ugreen|极空间|unraid|truenas|proxmox|\bpve\b|esxi|server|服务器|docker/i.test(text(c));
const isRouter = (c: Row) =>
  c.kind === "router-ap" || /路由|router|openwrt|immortalwrt|istoreos|tp-?link|mercury|tenda|asus-?rt|miwifi/i.test(text(c));

/**
 * Finds what sits behind one machine on a LAN socket. A socket has one cable, so several
 * devices on it share whatever is plugged in. That is only named when the evidence points
 * at a single machine; a plain switch cannot be seen and its devices stay where they are.
 */
export function findHosts(clients: Row[]): Map<string, HostLink> {
  const sockets = new Map<string, Row[]>();
  for (const c of clients) {
    if (!c.portLabel || /^wan/i.test(c.portLabel) || c.uplinkNodeId !== "router" || c.band !== "wired" || c.kind === "mesh-ap") continue;
    const list = sockets.get(c.portLabel) ?? [];
    list.push(c);
    sockets.set(c.portLabel, list);
  }
  const out = new Map<string, HostLink>();
  for (const all of sockets.values()) {
    if (all.length < 2) continue;
    const real = all.filter((c) => !isVirtual(c.mac));
    const live = real.filter((c) => c.online);
    const pool = live.length ? live : real;
    const only = (match: (c: Row) => boolean) => {
      const found = pool.filter(match);
      return found.length === 1 ? found[0] : undefined;
    };
    const router = only(isRouter);
    const docker = all.some((c) => isDocker(c.mac));
    const server = only(isServer) ?? (docker && pool.length === 1 ? pool[0] : undefined);
    const host = router ?? server;
    if (!host) continue;
    for (const c of all) {
      if (c === host) continue;
      // Everything on a router's cable is behind it. Next to a server only the made-up
      // addresses are its own; a real one beside it means there is a switch in between.
      if (router) out.set(c.id, { hostId: host.id, container: isDocker(c.mac) });
      else if (isVirtual(c.mac)) out.set(c.id, { hostId: host.id, container: true });
    }
  }
  // What the user picked wins, as long as both are still on the same cable.
  for (const all of sockets.values()) {
    for (const c of all) {
      if (!c.hostChoice) continue;
      const host = all.find((h) => h !== c && bytes(h.mac) === bytes(c.hostChoice!));
      if (host) out.set(c.id, { hostId: host.id, container: isDocker(c.mac) || !!out.get(c.id)?.container });
      else if (c.hostChoice === "none") out.delete(c.id);
    }
  }
  // Only one level: a host does not itself sit behind something.
  const hosts = new Set([...out.values()].map((l) => l.hostId));
  for (const id of hosts) out.delete(id);
  return out;
}

/** The devices one can be said to sit behind: the others on its cable, except those behind something themselves. */
export function hostOptions<T extends Row & { hostId?: string }>(c: T, clients: T[]): T[] {
  if (!c.portLabel || /^wan/i.test(c.portLabel) || c.uplinkNodeId !== "router" || c.band !== "wired" || c.kind === "mesh-ap") return [];
  return clients.filter((h) => h.id !== c.id && h.portLabel === c.portLabel && h.uplinkNodeId === "router" && h.band === "wired" && h.kind !== "mesh-ap" && !h.hostId);
}
