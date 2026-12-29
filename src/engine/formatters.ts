import { fmtMbps } from "../lib/format.ts";

export function formatClientRate(mbps?: number): string {
  return fmtMbps(mbps);
}
