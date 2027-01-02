import { localeTag, tr } from "../../i18n";
import { Button } from "../../components/ui/Primitives";
import { useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { fmtBytesShort, zte } from "../../engine/zteApi.ts";
import { Banner, Empty, Section, Tile, ZtePage, useAction, useRouterData } from "../zte/ui";

export function ZteplusToolsV5() {
  return (
    <ZtePage title={tr("存储与维护")}>
      <StorageMaintenanceSections />
    </ZtePage>
  );
}

interface Snapshot { id: string; name: string; source: string; pinned: boolean; created_at: string; size_bytes: number }
const SOURCE: Record<string, string> = { manual: "手动", ai: "AI 操作前", auto: "自动" };
const selectZte = (s: TelemetryState) => s.snap.zte;

export function StorageMaintenanceSections({ flatFrom }: { flatFrom?: "md" } = {}) {
  const x = useTelemetrySlice(selectZte);
  const { data, error, refresh } = useRouterData(() => zte<{ snapshots: Snapshot[]; max_count?: number }>("system/snapshots"), 60_000);
  const { busy, run, notice } = useAction();
  const flash = x?.flash;
  const used = flash?.total ? Math.round(((flash.total - flash.free) / flash.total) * 100) : 0;
  const fmt = (iso: string) => new Date(iso).toLocaleString(localeTag(), { hour12: false });
  return (
    <>
      <Section first={!flatFrom} flatFrom={flatFrom} title={tr("存储空间")}>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <Tile label={tr("闪存剩余")} value={fmtBytesShort(flash?.free)} sub={flash ? tr("共 {0}，已用 {1}%", fmtBytesShort(flash.total), used) : undefined} tone={flash && flash.free < 5 * 1048576 ? "bad" : undefined} />
          <Tile label={tr("运行目录剩余")} value={fmtBytesShort(x?.runtimeFree)} sub={tr("在内存里，重启后清空")} />
          <Tile label={tr("内存")} value={x?.memUsedMb !== undefined ? `${x.memUsedMb} / ${x.memTotalMb} MB` : "—"} sub={x?.memUsedMb !== undefined && x.memTotalMb ? tr("已用 {0}%", Math.round((x.memUsedMb / x.memTotalMb) * 100)) : undefined} />
        </div>
      </Section>
      <Section
        flatFrom={flatFrom}
        title={tr("面板设置备份（快照）")}
        meta={data?.snapshots?.length ? (data.max_count ? tr("{0} / {1} 个", data.snapshots.length, data.max_count) : tr("{0} 个", data.snapshots.length)) : undefined}
        note={tr("保存面板的 DNS、过滤规则、设备别名等设置。恢复请在原版面板中操作。")}
        actions={
          <Button variant="primary" disabled={!!busy}
            onClick={() => void run("snap", async () => {
              await zte("system/snapshots", "POST", { source: "manual" });
              await refresh();
            }, tr("快照已创建"))}>
            {busy ? tr("正在创建…") : tr("创建快照")}
          </Button>
        }
      >
        {notice}
        {error && <Banner tone="bad">{tr("无法读取快照")} <button className="underline" type="button" onClick={() => void refresh()}>{tr("重试")}</button></Banner>}
        {!data && !error && <Empty>{tr("正在读取快照…")}</Empty>}
        {data && !data.snapshots?.length && <div className="border-t border-[var(--u5-hairline)]"><Empty>{tr("还没有快照")}</Empty></div>}
        {!!data?.snapshots?.length && (
          <div className="divide-y divide-[var(--u5-hairline)] border-t border-[var(--u5-hairline)]">
            {data.snapshots.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{s.name || fmt(s.created_at)}</span>
                    <span className="u5-badge shrink-0 bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">{tr(SOURCE[s.source] ?? s.source)}</span>
                    {s.pinned && <span className="u5-badge shrink-0 bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]">{tr("已固定")}</span>}
                  </div>
                  <div className="u5-mono mt-0.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{s.name ? `${fmt(s.created_at)} · ` : ""}{fmtBytesShort(s.size_bytes)}</div>
                </div>
                <a className="u5-btn u5-btn-secondary shrink-0" href={`/api/v1/system/snapshots/${encodeURIComponent(s.id)}/download`} download>{tr("下载")}</a>
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  );
}
