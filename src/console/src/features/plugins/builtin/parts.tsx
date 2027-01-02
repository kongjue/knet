import { useEffect, useState, type ReactNode } from "react";
import { tr } from "../../../i18n/index.ts";
import { IconCheck, IconCopy, IconEye, IconEyeOff, type UIIconProps } from "../../../components/v5/KubaiIcons";

export type Tone = "ok" | "warn" | "bad" | "muted";
export const TONE: Record<Tone, string> = {
  ok: "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]",
  warn: "bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]",
  bad: "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]",
  muted: "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]",
};

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`u5-badge ${TONE[tone]}`}>{children}</span>;
}

/** Same square mark as a plugin without a picture of its own. */
export function BuiltinLogo({ Icon, color, size }: { Icon: React.ComponentType<UIIconProps>; color: string; size: number }) {
  return (
    <span className="flex shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)]" style={{ width: size, height: size, color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}>
      <Icon size={size * 0.56} variant="line-duo" />
    </span>
  );
}

/** Label and value rows, as in the plugin details. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(96px,auto)_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[length:var(--u5-fs-base)]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-[var(--u5-ink-3)]">{k}</dt>
          <dd className="text-[var(--u5-ink)] [overflow-wrap:anywhere]">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="text-[length:var(--u5-fs-sm)] leading-relaxed text-[var(--u5-ink-3)]">{children}</p>;
}

export function SubTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--u5-hairline)] pb-2">
      <h3 className="text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{children}</h3>
      {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
    </div>
  );
}

/** Copies through the clipboard API, or a hidden text box where the page is not served over https. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall back below */
  }
  const box = document.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  box.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.appendChild(box);
  box.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  box.remove();
  return ok;
}

export function CopyButton({ text, label = tr("复制") }: { text: string; label?: string }) {
  const [done, setDone] = useState<"" | "ok" | "fail">("");
  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setDone(""), 1600);
    return () => window.clearTimeout(t);
  }, [done]);
  return (
    <button type="button" className="u5-btn u5-btn-secondary" onClick={() => void copyText(text).then((ok) => setDone(ok ? "ok" : "fail"))}>
      {done === "ok" ? <IconCheck size={12} /> : <IconCopy size={12} />}
      {done === "ok" ? tr("已复制") : done === "fail" ? tr("复制失败，请手动选择") : label}
    </button>
  );
}

/** A key shown masked until asked; the plain text lives only in this component's props. */
export function SecretValue({ masked, secret, label }: { masked: string; secret?: string; label: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <code aria-label={label} className="u5-mono block min-w-0 select-all rounded-[var(--u5-r-xs)] bg-[var(--u5-subtle)] px-2.5 py-1.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink)] [overflow-wrap:anywhere]">
        {shown && secret ? secret : masked || "—"}
      </code>
      {secret && (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className="u5-btn u5-btn-secondary" onClick={() => setShown(!shown)}>
            {shown ? <IconEyeOff size={12} /> : <IconEye size={12} />}
            {shown ? tr("隐藏") : tr("显示")}
          </button>
          <CopyButton text={secret} />
        </div>
      )}
    </div>
  );
}

export function when(iso?: string): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t) || t <= 0) return "";
  const min = Math.floor((Date.now() - t) / 60_000);
  if (min < 1) return tr("刚刚");
  if (min < 60) return tr("{0} 分钟前", min);
  if (min < 1440) return tr("{0} 小时前", Math.floor(min / 60));
  return tr("{0} 天前", Math.floor(min / 1440));
}
