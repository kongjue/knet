import { tr } from "../../../i18n/index.ts";
import { zte } from "../../../engine/zteApi.ts";
import { ModalHeader } from "../../../components/v5/ConsolePrimitives";
import { ToggleSwitch } from "../../../components/ui/Primitives";
import { IconChevronRight } from "../../../components/v5/KubaiIcons";
import { Banner } from "../../zte/ui";
import { isUnsupported, valueOf } from "./api";
import { HAPanel } from "./HAPanel";
import { Badge, BuiltinLogo } from "./parts";
import type { BuiltinRow } from "./rows";
import { SideStorePanel } from "./SideStorePanel";
import type { Builtins } from "./useBuiltins";
import { WolPanel } from "./WolPanel";

/** Writes one row switch, then shows what the router reads back. */
export async function flip(b: Builtins, row: BuiltinRow, next: boolean) {
  if (!row.toggle) return;
  try {
    await zte(row.toggle.path, "PATCH", row.toggle.body(next));
  } finally {
    if (row.id === "sidestore") await b.sidestore.refresh();
  }
}

export function BuiltinSection({ rows, compact, busy, onOpen, onToggle, empty }: {
  rows: BuiltinRow[];
  compact: boolean;
  busy: string;
  onOpen: (row: BuiltinRow) => void;
  onToggle: (row: BuiltinRow, next: boolean) => void;
  empty: string;
}) {
  const toggle = (r: BuiltinRow) =>
    r.toggle && (
      <ToggleSwitch checked={r.toggle.checked} disabled={!!busy} ariaLabel={tr("开关 {0}", r.name)} onChange={() => onToggle(r, !r.toggle!.checked)} />
    );
  if (compact) {
    return (
      <section className="u5-m-card divide-y divide-[var(--u5-border)]">
        {rows.map((r) => (
          <div key={r.id} className="flex w-full items-center gap-3 px-4 py-3">
            <button type="button" onClick={() => onOpen(r)} className="flex min-w-0 flex-1 items-center gap-3 text-left active:opacity-70">
              <BuiltinLogo Icon={r.Icon} color={r.color} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{r.name}</span>
                <span className="block truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{r.summary || r.desc}</span>
              </span>
              {!r.toggle && <Badge tone={r.tone}>{r.status}</Badge>}
            </button>
            {toggle(r)}
          </div>
        ))}
        {!rows.length && <p className="py-10 text-center text-[var(--u5-ink-3)]">{empty}</p>}
      </section>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="u5-table w-full table-fixed">
        <colgroup>
          {[36, 11, 37, 16].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}
        </colgroup>
        <thead>
          <tr>
            <th>{tr("名称")}</th>
            <th>{tr("状态")}</th>
            <th>{tr("概况")}</th>
            <th className="text-right">{tr("操作")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} onClick={() => onOpen(r)} className="cursor-pointer">
              <td>
                <div className="flex min-w-0 items-center gap-3">
                  <BuiltinLogo Icon={r.Icon} color={r.color} size={30} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-[var(--u5-ink)]">{r.name}</div>
                    <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]" title={r.desc}>{r.desc}</div>
                  </div>
                </div>
              </td>
              <td><Badge tone={r.tone}>{r.status}</Badge></td>
              <td className="truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]" title={r.summary}>{r.summary || "—"}</td>
              <td className="text-right">
                <div className="inline-flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                  {toggle(r)}
                  <button type="button" className="inline-flex h-7 min-w-7 items-center justify-center rounded-[var(--u5-r-xs)] px-1.5 text-[var(--u5-ink-2)] hover:bg-[var(--u5-hover)]" aria-label={tr("打开 {0}", r.name)} title={tr("详情")} onClick={() => onOpen(r)}>
                    <IconChevronRight size={14} />
                  </button>
                </div>
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={4} className="py-10 text-center text-[var(--u5-ink-3)]">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function BuiltinDetail({ row, b, busy, notice, onToggle, onClose }: {
  row: BuiltinRow;
  b: Builtins;
  busy: string;
  notice: React.ReactNode;
  onToggle: (row: BuiltinRow, next: boolean) => void;
  onClose: () => void;
}) {
  const src = ({ sidestore: b.sidestore, wol: b.wol, ha: b.ha } as Record<string, { data: unknown; error: string }>)[row.id];
  const unsupported = src && (isUnsupported(src.data as never) || (row.id === "sidestore" && valueOf(b.sidestore.data)?.supported === false));
  const failed = src && !src.data && src.error;
  let body: React.ReactNode = null;
  if (unsupported) body = <Banner tone="warn">{tr("此设备不支持这项功能。")}</Banner>;
  else if (failed) body = <Banner tone="bad">{tr("读取失败：{0}", src.error)}</Banner>;
  else if (src && !src.data) body = <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在读取…")}</p>;
  else {
    switch (row.id) {
      case "sidestore": body = <SideStorePanel b={b} />; break;
      case "wol": body = <WolPanel b={b} />; break;
      case "ha": body = <HAPanel b={b} />; break;
    }
  }
  const headerActions = row.toggle ? (
    <div className="inline-flex items-center gap-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
      <span>{row.toggle.checked ? tr("已开启") : tr("已关闭")}</span>
      <ToggleSwitch checked={row.toggle.checked} disabled={!!busy} ariaLabel={tr("开关 {0}", row.name)} onChange={() => onToggle(row, !row.toggle!.checked)} />
    </div>
  ) : undefined;
  return (
    <>
      <ModalHeader
        icon={<BuiltinLogo Icon={row.Icon} color={row.color} size={34} />}
        title={row.name}
        subtitle={<span className="block whitespace-normal font-sans [overflow-wrap:anywhere]">{row.desc}</span>}
        badge={<Badge tone={row.tone}>{row.status}</Badge>}
        actions={headerActions}
        onClose={onClose}
      />
      <div className="flex max-h-[min(640px,72vh)] flex-col gap-4 overflow-y-auto px-5 pb-5 [scrollbar-gutter:stable]">
        {notice}
        {body}
      </div>
    </>
  );
}
