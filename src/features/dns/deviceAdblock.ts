import { localeTag } from "../../i18n";
import { request } from "./api";

export interface RawAdblockDevice {
  mac: string;
  ip?: string;
  hostname?: string;
  alias?: string;
  icon?: string;
  role?: string;
  uu_coexist?: boolean;
  adblock_bypass?: boolean;
  adblock_bypass_until?: number;
  internal?: boolean;
  is_mesh_node?: boolean;
  online?: boolean;
}

export function isDirectCleanDevice(d?: RawAdblockDevice): boolean {
  return Boolean(d && (d.role === "direct_clean" || d.role === "uu_coexist" || d.uu_coexist));
}

export function isAdblockBypassActive(d?: RawAdblockDevice, nowMs = Date.now()): boolean {
  if (!d?.adblock_bypass) return false;
  if (d.adblock_bypass_until && d.adblock_bypass_until * 1000 <= nowMs) return false;
  return true;
}

export function formatRestoreClock(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleTimeString(localeTag(), {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function patchDeviceAdblock(mac: string, bypass: boolean, minutes?: number) {
  const body = bypass
    ? minutes && minutes > 0
      ? { adblock_bypass: true, adblock_bypass_minutes: minutes }
      : { adblock_bypass: true }
    : { adblock_bypass: false };
  return request<RawAdblockDevice>("devices/" + encodeURIComponent(mac), "PATCH", body);
}
