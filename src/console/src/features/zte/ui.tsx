import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { MobileGlassHeader } from "../../components/v5/ConsolePrimitives";
import { errText } from "../../engine/zteApi.ts";
import { LiveRefresh, pollVisible } from "../../engine/visiblePolling";

export function ZtePage({ title, onBack, children }: { title: string; onBack?: () => void; children: ReactNode }) {
  return (
    <div className="u5-page">
      <MobileGlassHeader title={title} onBack={onBack} />
      {children}
    </div>
  );
}

export function Panel({ title, note, actions, children, flush, fill }: {
  title?: ReactNode;
  note?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  flush?: boolean;
  /** Takes the height of the grid row and lets the content use all of it. */
  fill?: boolean;
}) {
  return (
    <section className={`rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)] ${fill ? "flex h-full flex-col" : ""}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3.5 pb-1">
          <div className="min-w-0">
            <h2 className="u5-sec-title">{title}</h2>
            {note && <p className="mt-0.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{note}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={`${flush ? "pt-2" : "px-4 pt-2 pb-4"} ${fill ? "flex flex-1 flex-col" : ""}`}>{children}</div>
    </section>
  );
}

export function Banner({ tone, children }: { tone: "bad" | "warn" | "ok"; children: ReactNode }) {
  return (
    <div
      role={tone === "bad" ? "alert" : "status"}
      className="rounded-[var(--u5-r-panel)] px-4 py-2.5 text-[length:var(--u5-fs-base)] font-medium"
      style={{ background: `var(--u5-${tone}-soft)`, color: `var(--u5-${tone})` }}
    >
      {children}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "ok" | "bad" | "warn" }) {
  return (
    <div className="min-w-0">
      <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{label}</div>
      <div
        className="u5-mono mt-0.5 truncate text-[length:var(--u5-fs-lg)] font-semibold"
        style={{ color: tone ? `var(--u5-${tone})` : "var(--u5-ink)" }}
      >
        {value}
      </div>
      {sub && <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{sub}</div>}
    </div>
  );
}

/**
 * A page section in the HomeLab layout: a card on the phone, flat on wide
 * screens with a hairline above it (leave `first` for the topmost one).
 */
export function Section({ title, meta, note, actions, children, first, flatFrom = "lg", className = "" }: {
  title?: ReactNode;
  meta?: ReactNode;
  note?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  first?: boolean;
  /** Width from which the section lies flat; "md" for pages with their own side column. */
  flatFrom?: "md" | "lg";
  className?: string;
}) {
  const flat =
    flatFrom === "md"
      ? `md:!overflow-visible md:!rounded-none md:!border-0 md:!bg-transparent md:!p-0 ${first ? "" : "md:!border-t md:!border-[var(--u5-hairline)] md:!pt-5"}`
      : `lg:!overflow-visible lg:!rounded-none lg:!border-0 lg:!bg-transparent lg:!p-0 ${first ? "" : "lg:!border-t lg:!border-[var(--u5-hairline)] lg:!pt-5"}`;
  return (
    <section className={`u5-m-card flex min-w-0 flex-col gap-3 p-4 ${flat} ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              {title && <h2 className="u5-sec-title">{title}</h2>}
              {meta != null && meta !== false && <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{meta}</span>}
            </div>
            {note && <p className="mt-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{note}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** A bordered number tile, as in the HomeLab settings pages. */
export function Tile({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: "ok" | "bad" | "warn" | "muted" }) {
  return (
    <div className="min-w-0 rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)] px-3.5 py-3">
      <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{label}</div>
      <div
        className="u5-mono mt-1 truncate text-[length:var(--u5-fs-lg)] font-semibold"
        style={{ color: tone === "muted" ? "var(--u5-ink-2)" : tone ? `var(--u5-${tone})` : "var(--u5-ink)" }}
      >
        {value}
      </div>
      {sub && <div className="mt-0.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]" title={typeof sub === "string" ? sub : undefined}>{sub}</div>}
    </div>
  );
}

/** Title line of a wide page (the phone shows the title in its own header). */
export function PageHead({ title, meta, children }: { title: ReactNode; meta?: ReactNode; children?: ReactNode }) {
  return (
    <div className="hidden flex-wrap items-center justify-between gap-3 md:flex">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{title}</h1>
        {meta && <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{meta}</span>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** Centered grey line for empty lists. */
export function Empty({ children }: { children: ReactNode }) {
  return <div className="py-6 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{children}</div>;
}

export function SettingRow({ label, note, children }: { label: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-[var(--u5-hairline)] py-3 first:border-t-0">
      <div className="min-w-0">
        <div className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{label}</div>
        {note && <div className="mt-0.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{note}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** Loads router data and refreshes it while the page is visible. The last good answer stays on screen when a refresh fails. */
export function useRouterData<T>(load: () => Promise<T>, everyMs: number) {
  const live = useContext(LiveRefresh);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const loader = useRef(load);
  loader.current = load;
  const turn = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = await loader.current();
      if (mine !== turn.current) return;
      setData(next);
      setError("");
    } catch (err) {
      if (mine === turn.current) setError(errText(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => void turn.current++;
  }, [refresh]);
  useEffect(() => pollVisible(refresh, () => {}, everyMs, live), [refresh, everyMs, live]);

  /** Puts a newer answer in place; a refresh already on its way is dropped. */
  const put = useCallback((next: T) => {
    turn.current++;
    setData(next);
    setError("");
  }, []);
  return { data, error, refresh, put };
}

/** Runs one write at a time and reports what the router answered. */
export function useAction() {
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const lock = useRef(false);
  useEffect(() => {
    if (result?.tone !== "ok") return;
    const t = window.setTimeout(() => setResult(null), 4000);
    return () => window.clearTimeout(t);
  }, [result]);
  const run = useCallback(async (key: string, work: () => Promise<unknown>, done: string): Promise<boolean> => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(key);
    setResult(null);
    try {
      await work();
      setResult({ tone: "ok", text: done });
      return true;
    } catch (err) {
      setResult({ tone: "bad", text: errText(err) });
      return false;
    } finally {
      lock.current = false;
      setBusy("");
    }
  }, []);
  return { busy, run, notice: result && <Banner tone={result.tone}>{result.text}</Banner> };
}
