import { useCallback, useEffect, useRef, useState } from "react";
import { errText, zte } from "../../../engine/zteApi.ts";
import { isBuiltinSupported, useCapabilities } from "../../../engine/capabilities";
import { useRouterData } from "../../zte/ui";
import { UNSUPPORTED, isUnsupported, load, type AIStatus, type DoctorReport, type HAToken, type IPv6Rule, type Loaded, type Security, type SideStore, type Vendors, type WolDevice } from "./api";

/** Polled at most this often, and only while the page is visible. */
const EVERY = 30_000;

/** Read once when the page opens and again only on request (it runs probes on the router). */
function useOnce<T>(path: string) {
  const [data, setData] = useState<Loaded<T> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      setData(await load<T>(path));
      setError("");
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }, [path]);
  useEffect(() => void refresh(), [refresh]);
  return { data, error, refresh, busy };
}

/** The last network check of this visit; runs only when asked. */
export function useDoctorCheck() {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const run = useCallback(async () => {
    setRunning(true);
    setError("");
    try {
      const next = await zte<DoctorReport>("system/doctor", "POST", {}, AbortSignal.timeout(60_000));
      if (alive.current) setReport(next);
    } catch (err) {
      if (alive.current) setError(errText(err));
    } finally {
      if (alive.current) setRunning(false);
    }
  }, []);
  return { report, error, running, run };
}

/** The status repeats the plain AI key; the page keeps only the masked one (see revealAIKey). */
export const withoutKey = (v: Loaded<AIStatus>): Loaded<AIStatus> => {
  if (isUnsupported(v)) return v;
  const { token: _token, ...rest } = v;
  void _token;
  return rest;
};

export function useAIStatus() {
  const caps = useCapabilities();
  const fetcher = isBuiltinSupported(caps, "ai")
    ? () => load<AIStatus>("ai").then(withoutKey)
    : () => Promise.resolve<Loaded<AIStatus>>(UNSUPPORTED);
  return useRouterData(fetcher, EVERY);
}

export function useIPv6Rules() {
  const caps = useCapabilities();
  const fetcher = isBuiltinSupported(caps, "ipv6")
    ? () => load<{ rules: IPv6Rule[] | null }>("ipv6")
    : () => Promise.resolve<Loaded<{ rules: IPv6Rule[] | null }>>(UNSUPPORTED);
  return useRouterData(fetcher, EVERY);
}

export function useSecurityStatus() {
  return useOnce<Security>("security");
}

export function useVendorsStatus() {
  return useRouterData(() => load<Vendors>("vendors"), EVERY);
}

/** Built-in extension tools shown on the Plugins page (SideStore, WOL, Home Assistant). */
export function useBuiltins() {
  const caps = useCapabilities();
  const opt = <T,>(id: string, fn: () => Promise<Loaded<T>>) =>
    isBuiltinSupported(caps, id) ? fn : () => Promise.resolve<Loaded<T>>(UNSUPPORTED);
  return {
    sidestore: useRouterData(() => load<SideStore>("sidestore"), EVERY),
    wol: useRouterData(opt("wol", () => load<{ devices: WolDevice[] | null }>("wol")), EVERY),
    ha: useRouterData(() => load<HAToken>("system/ha-token"), EVERY),
  };
}

export type Builtins = ReturnType<typeof useBuiltins>;
export type AIHost = { ai: ReturnType<typeof useAIStatus> };
export type IPv6Host = { ipv6: ReturnType<typeof useIPv6Rules> };
export type SecurityHost = { security: ReturnType<typeof useSecurityStatus> };
export type VendorsHost = { vendors: ReturnType<typeof useVendorsStatus> };
export type DoctorHost = { doctor: ReturnType<typeof useDoctorCheck> };
