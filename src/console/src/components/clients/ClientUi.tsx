import { tr } from "../../i18n/index.ts";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  IconCheck as Check,
  IconCopy as Copy,
} from "../v5/KubaiIcons";
import type { ApRadioNode, ClientDevice } from "../../types/network";
import { fetchLiveTrafficAnalytics } from "../../engine/liveAdapter";
import { LiveRefresh, pollVisible } from "../../engine/visiblePolling";

// Small shared pieces for the device list and its quick view.

export function resolveApLabel(
  client: Pick<ClientDevice, "hostName" | "uplinkLabel" | "uplinkNodeId" | "band">,
  apNodes?: ApRadioNode[],
): string {
  if (client.hostName) return client.hostName;
  if (client.uplinkLabel) return client.uplinkLabel;
  if (client.uplinkNodeId) {
    const matched = apNodes?.find((a) => a.id === client.uplinkNodeId);
    if (matched?.name) return matched.name;
    if (client.uplinkNodeId === "router") return tr("主路由");
    return client.uplinkNodeId;
  }
  return client.band === "wired" ? tr("主路由") : tr("无线 AP");
}

/** Copies on press and shows the tick only once the clipboard accepted it. */
export function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);
  if (!value) return <span className="text-[var(--u5-ink-3)]">—</span>;
  return (
    <button type="button" aria-label={tr("复制 {0}", label)}
      onClick={() => { navigator.clipboard?.writeText(value).then(() => setCopied(true), () => {}); }}
      className="inline-flex min-w-0 items-center gap-1 font-code text-[length:var(--u5-fs-sm)] text-[var(--u5-ink)] hover:text-[var(--u5-blue)]">
      <span className="truncate">{value}</span>
      {copied ? <Check size={11} className="shrink-0 text-[var(--rate-up)]" /> : <Copy size={10} className="shrink-0 opacity-50" />}
    </button>
  );
}

/**
 * Bytes each device moved in the last 24 hours, keyed by MAC and IP. Null until
 * the first answer arrives. The gateway ranks a bounded number of devices, so a
 * missing device stays unknown instead of zero.
 */
export function useClientDayBytes(live: boolean): Map<string, number> | null {
  const [rows, setRows] = useState<Map<string, number> | null>(null);
  const liveRefresh = useContext(LiveRefresh);
  const abort = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    const res = await fetchLiveTrafficAnalytics("24h", "", "", ctl.signal);
    if (ctl.signal.aborted || !res) return;
    const next = new Map<string, number>();
    for (const row of res.topClients ?? []) {
      // A row with a MAC belongs to that device only; a reused IP must not inherit it.
      if (row.mac) next.set(row.mac.toUpperCase(), row.total);
      else if (row.key) next.set(row.key.toUpperCase(), row.total);
    }
    setRows(next);
  }, []);
  useEffect(() => {
    if (!live) { setRows(null); return; }
    return pollVisible(load, () => abort.current?.abort(), 60_000, liveRefresh);
  }, [live, load, liveRefresh]);
  return rows;
}

export function dayBytesOf(map: Map<string, number> | null, c: ClientDevice): number | undefined {
  if (!map) return undefined;
  return map.get(c.mac.toUpperCase()) ?? (c.ip ? map.get(c.ip.toUpperCase()) : undefined);
}
