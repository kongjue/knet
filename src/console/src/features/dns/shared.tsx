import { type ReactNode, useMemo } from "react";
import { HardwareGlyph } from "../../components/HardwareGlyph";
import { DomainBrandIcon } from "../../components/v5/DomainBrandIcon";
import { IconChevronRight } from "../../components/v5/KubaiIcons";
import { CenteredModal, ModalHeader } from "../../components/v5/ConsolePrimitives";
import { useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import type { ClientDevice } from "../../types/network";
import { tr } from "../../i18n";
import { Banner, Empty } from "../zte/ui";

export const row = "flex flex-wrap items-center gap-2";
export const muted = "text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]";
export const lines = "divide-y divide-[var(--u5-hairline)] border-y border-[var(--u5-hairline)]";
export const link = "text-[var(--u5-blue)] hover:underline disabled:opacity-50";
export type OpenClient = (id: string) => void;

const selectClients = (s: TelemetryState) => s.snap.clients;
export function useClients() {
  const clients = useTelemetrySlice(selectClients);
  return useMemo(() => new Map(clients.filter((c) => c.mac).map((c) => [c.mac.toLowerCase(), c])), [clients]);
}

export function Client({ device, fallback, open }: { device?: ClientDevice; fallback: string; open: OpenClient }) {
  if (!device) return <span className="u5-mono truncate">{fallback}</span>;
  return (
    <button
      type="button"
      className="flex min-w-0 max-w-full items-center gap-2 text-left hover:text-[var(--u5-blue)]"
      onClick={() => open(device.id)}
    >
      <HardwareGlyph kind={device.kind} model={[device.model, device.name, device.alias].join(" ")} size="sm" />
      <span className="truncate" title={device.alias || device.name}>
        {device.alias || device.name}
      </span>
    </button>
  );
}

export function Domain({ name }: { name: string }) {
  return (
    <span className="flex min-w-0 max-w-full items-center gap-2 font-medium" title={name}>
      <DomainBrandIcon host={name} size={16} />
      <span className="min-w-0 truncate">{name}</span>
    </span>
  );
}

export function NavRow({
  label,
  note,
  meta,
  onClick,
}: {
  label: ReactNode;
  note?: ReactNode;
  meta?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-[44px] w-full items-center justify-between gap-3 py-2.5 text-left transition-colors hover:text-[var(--u5-blue)] active:bg-[var(--u5-hover)]"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{label}</span>
        {note && <span className="mt-0.5 block truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{note}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
        {meta != null && <span className="u5-mono max-w-[180px] truncate sm:max-w-none">{meta}</span>}
        <IconChevronRight size={14} className="shrink-0 text-[var(--u5-ink-3)]" />
      </span>
    </button>
  );
}

export function Reading({ source }: { source: { data?: unknown; error: string; refresh: () => Promise<void> } }) {
  if (source.error)
    return (
      <Banner tone={source.data ? "warn" : "bad"}>
        {source.error}{" "}
        <button type="button" className="underline" onClick={source.refresh}>
          {tr("重试")}
        </button>
      </Banner>
    );
  if (!source.data) return <Empty>{tr("正在读取…")}</Empty>;
  return null;
}

export function Dialog({
  title,
  close,
  busy,
  children,
  wide,
}: {
  title: string;
  close: () => void;
  busy?: boolean;
  children: ReactNode;
  wide?: boolean;
}) {
  const dismiss = () => {
    if (!busy) close();
  };
  return (
    <CenteredModal open ariaLabel={title} maxWidth={wide ? 760 : 520} onClose={dismiss} dismissible={!busy}>
      <ModalHeader title={title} onClose={dismiss} />
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3 px-4 pb-5 sm:px-5">
        {children}
      </fieldset>
    </CenteredModal>
  );
}

export function Select({
  label,
  value,
  options,
  change,
  disabled,
  className = "",
}: {
  label: string;
  value: string | number;
  options: Record<string, string>;
  change: (v: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <select
      aria-label={label}
      className={`u5-input dns-select ${className}`}
      value={value}
      disabled={disabled}
      onChange={(e) => change(e.target.value)}
    >
      {Object.entries(options).map(([id, text]) => (
        <option key={id} value={id}>
          {text}
        </option>
      ))}
    </select>
  );
}
