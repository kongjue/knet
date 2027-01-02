/**
 * What the console may say about one broadband line. "down" needs evidence:
 * the base's own state, or the line's physical port reporting no link. A base
 * that predates `state` only says up or "not confirmed", so its `up: false`
 * reads as unknown, never as disconnected.
 */
export type WanLineState = "up" | "down" | "unknown";

export interface WanStateInput {
  up?: boolean;
  state?: string;
}

export function wanLineState(line: WanStateInput | undefined, portLink?: boolean): WanLineState {
  if (!line) return "unknown";
  if (portLink === false) return "down";
  if (line.state === "up" || line.state === "down" || line.state === "unknown") return line.state;
  return line.up ? "up" : "unknown";
}

/** Tooltip keys (already wrapped by tr at the call site) for why a line is down or unknown. */
export function wanStateReasonText(reason: string | undefined): string | undefined {
  switch (reason) {
    case "no_address": return "接口在，但没有拿到 IP 地址";
    case "no_carrier": return "网口没有链路，可能网线已拔出";
    case "iface_missing": return "线路接口不存在（拨号可能已断开）";
    case "iface_unconfirmed": return "无法确认哪个接口是这条线路";
    case "read_failed": return "基座没有读到这条线路的状态，不代表已断开";
  }
  return undefined;
}

/** True when the line is up on IPv6 alone, which the panel should say. */
export function ipv6Only(families: readonly string[] | undefined): boolean {
  return !!families && families.length === 1 && families[0] === "ipv6";
}
