import { useEffect, useRef, useState } from "react";
import { emitUnauthorized } from "../lib/http.ts";
import { errText, ZteError, zte } from "./zteApi.ts";

export const RESCUE_UI_PATH = "/ui/rescue";
export const DEFAULT_UI_PATH = "/ui/default";

export interface ConsoleUiActive {
  id: string;
  version: string;
  revision: number;
  embedded?: boolean;
}

export interface ConsoleUiOption {
  id: string;
  name: string;
  version: string;
  revision: number;
  publisher: string;
  signature: string;
  compatible: boolean;
  message: string;
  confirmed: boolean;
  needs_password: boolean;
}

export interface ConsoleUiTrial {
  id: string;
  token: string;
  expires_at: number;
}

export type ConsoleUiFallbackReason =
  | "not_confirmed"
  | "missing"
  | "damaged"
  | "incompatible"
  | "safe_mode"
  | "disabled"
  | (string & {});

export interface ConsoleUiFallback {
  id: string;
  reason: ConsoleUiFallbackReason;
  message: string;
  at: number;
}

export interface ConsoleUiState {
  embedded?: boolean;
  active: ConsoleUiActive | null;
  options: ConsoleUiOption[];
  trial?: ConsoleUiTrial;
  last_fallback?: ConsoleUiFallback;
}

export interface ConsoleUiMeta {
  id: string;
  version: string;
  revision?: string;
  raw: string;
}

const CONSOLE_UI_META_RE = /^([\w.-]+)@([^\s+@]+)(?:\+([^\s+@]+))?$/;

/** Parse `<meta name="console-ui" content="id@version+revision">` when present. */
export function readConsoleUiMeta(
  root: ParentNode | undefined = typeof document === "undefined" ? undefined : document,
): ConsoleUiMeta | null {
  if (!root) return null;
  const raw = root.querySelector('meta[name="console-ui"]')?.getAttribute("content")?.trim() ?? "";
  if (!raw) return null;
  const match = CONSOLE_UI_META_RE.exec(raw);
  if (!match) return null;
  return {
    id: match[1],
    version: match[2],
    ...(match[3] ? { revision: match[3] } : {}),
    raw,
  };
}

/**
 * Read GET /api/v1/console-ui.
 * Returns null on 404 (older base without console-ui support).
 * Triggers global 401 session lock on unauthorized responses.
 */
export async function getConsoleUi(signal?: AbortSignal): Promise<ConsoleUiState | null> {
  try {
    return await zte<ConsoleUiState>("console-ui", "GET", undefined, signal);
  } catch (err) {
    if (err instanceof ZteError) {
      if (err.status === 404) return null;
      if (err.status === 401) emitUnauthorized();
    }
    throw err;
  }
}

const wrongPassword = (err: ZteError) =>
  (err.data as { error?: string } | null)?.error === "invalid_credentials";

export const fetchConsoleUi = getConsoleUi;

/**
 * Start a 120s browser-scoped trial for the given console UI package.
 * Password may be omitted when the option's `needs_password` is false.
 */
export async function trialConsoleUi(
  id: string,
  password?: string,
  signal?: AbortSignal,
  skipSnapshot = false,
): Promise<void> {
  try {
    const body = password ? { id, password } : { id };
    const qs = skipSnapshot ? "?snapshot=skip" : "";
    await zte<{ ok?: boolean }>(`console-ui/trial${qs}`, "POST", body, signal);
  } catch (err) {
    // A mistyped password is also a 401, but the session is still good.
    if (err instanceof ZteError && err.status === 401 && !wrongPassword(err)) emitUnauthorized();
    throw err;
  }
}

/** Confirm the currently trialed console UI package so it becomes the global default. */
export async function confirmConsoleUi(token: string, signal?: AbortSignal): Promise<void> {
  try {
    await zte<{ ok?: boolean }>("console-ui/confirm", "POST", { token }, signal);
  } catch (err) {
    if (err instanceof ZteError && err.status === 401) emitUnauthorized();
    throw err;
  }
}

/** Stop using any console UI package and return to the built-in rescue page. */
export async function resetConsoleUi(signal?: AbortSignal): Promise<void> {
  try {
    await zte<{ ok?: boolean }>("console-ui/reset", "POST", {}, signal);
  } catch (err) {
    if (err instanceof ZteError && err.status === 401) emitUnauthorized();
    throw err;
  }
}

/**
 * After the page has painted and both auth and capabilities have loaded,
 * check GET /api/v1/console-ui and confirm the trial token at most once.
 * Failures surface a single dismissible notice without retrying in a loop
 * (on timeout or failure, the base automatically falls back to the previous confirmed UI).
 */
export function useConsoleTrialConfirm(ready: boolean): { error: string; confirmed: boolean; dismiss: () => void } {
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const attemptedTokensRef = useRef<Set<string>>(new Set());
  const checkedRef = useRef(false);

  useEffect(() => {
    if (!ready) {
      checkedRef.current = false;
      setError("");
      setConfirmed(false);
      return;
    }
    if (checkedRef.current) return;
    checkedRef.current = true;

    let cancelled = false;
    const ctrl = new AbortController();
    let raf1 = 0;
    let raf2 = 0;

    const run = async () => {
      try {
        const state = await getConsoleUi(ctrl.signal);
        if (cancelled || !state?.trial?.token) return;
        const meta = readConsoleUiMeta();
        if (meta && state.trial.id && state.trial.id !== meta.id) return;
        const { token } = state.trial;
        if (attemptedTokensRef.current.has(token)) return;
        attemptedTokensRef.current.add(token);
        await confirmConsoleUi(token, ctrl.signal);
        if (!cancelled) {
          setError("");
          setConfirmed(true);
        }
      } catch (err) {
        if (cancelled || ctrl.signal.aborted) return;
        if (err instanceof ZteError && err.status === 401) return;
        setError(errText(err));
      }
    };

    // Wait for the painted frame before confirming the trial UI.
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (!cancelled) void run();
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      ctrl.abort();
    };
  }, [ready]);

  return {
    error,
    confirmed,
    dismiss: () => setError(""),
  };
}
