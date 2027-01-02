import { useState } from "react";
import { localeTag, tr } from "../../i18n";
import { Button } from "../../components/ui/Primitives";
import { useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { errText, fmtBytesShort, zte } from "../../engine/zteApi.ts";
import {
  formatVersion,
  previewSnapshot,
  restoreSnapshot,
  sanitizeBaseText,
  snapshotDisplayName,
  type ConfigSnapshot,
  type SnapshotPreviewResult,
} from "../settings/update/api";
import { SnapshotRestoreDialog } from "../settings/update/UpdateDialogs";
import { Banner, Empty, Section, Tile, ZtePage, useAction, useRouterData } from "../zte/ui";

export function ZteplusToolsV5() {
  return (
    <ZtePage title={tr("存储与维护")}>
      <StorageMaintenanceSections />
    </ZtePage>
  );
}

const SOURCE: Record<string, string> = { manual: "手动", ai: "AI 操作前", auto: "自动" };
const SNAPSHOT_PREVIEW_COUNT = 5;
const selectZte = (s: TelemetryState) => s.snap.zte;

export function StorageMaintenanceSections({ flatFrom }: { flatFrom?: "md" } = {}) {
  const x = useTelemetrySlice(selectZte);
  const { data, error, refresh } = useRouterData(() => zte<{ snapshots: ConfigSnapshot[]; max_count?: number }>("system/snapshots"), 60_000);
  const { busy, run, notice } = useAction();
  const [showAll, setShowAll] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<{
    snapshot: ConfigSnapshot;
    loading: boolean;
    preview: SnapshotPreviewResult | null;
    error: string;
    busy: boolean;
  } | null>(null);

  const flash = x?.flash;
  const used = flash?.total ? Math.round(((flash.total - flash.free) / flash.total) * 100) : 0;
  const fmt = (iso: string) => new Date(iso).toLocaleString(localeTag(), { hour12: false });
  const snapList = data?.snapshots ?? [];
  const visibleSnaps = showAll ? snapList : snapList.slice(0, SNAPSHOT_PREVIEW_COUNT);

  const openRestore = async (snapshot: ConfigSnapshot) => {
    setRestoreTarget({ snapshot, loading: true, preview: null, error: "", busy: false });
    try {
      const preview = await previewSnapshot(snapshot.id);
      setRestoreTarget((prev) => (prev ? { ...prev, loading: false, preview } : null));
    } catch (err) {
      setRestoreTarget((prev) => (prev ? { ...prev, loading: false, error: sanitizeBaseText(errText(err)) } : null));
    }
  };

  const confirmRestore = async () => {
    if (!restoreTarget) return;
    const snap = restoreTarget.snapshot;
    setRestoreTarget((prev) => (prev ? { ...prev, busy: true } : null));
    try {
      const res = await restoreSnapshot(snap.id);
      setRestoreTarget(null);
      await refresh();
      const warnSuffix = res.warnings?.length
        ? tr("（提醒：{0}）", res.warnings.map(sanitizeBaseText).join(tr("、")))
        : "";
      void run("restore-done", async () => {}, tr("设置已恢复{0}", warnSuffix));
    } catch (err) {
      setRestoreTarget((prev) => (prev ? { ...prev, busy: false, error: sanitizeBaseText(errText(err)) } : null));
    }
  };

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
        meta={snapList.length ? (data?.max_count ? tr("{0} / {1} 个", snapList.length, data.max_count) : tr("{0} 个", snapList.length)) : undefined}
        note={tr("保存面板的 DNS、过滤规则、设备别名等设置，更新前也会自动备份，可随时恢复或下载。")}
        actions={
          <Button variant="primary" disabled={!!busy}
            onClick={() => void run("snap", async () => {
              await zte("system/snapshots", "POST", { source: "manual" });
              await refresh();
            }, tr("快照已创建"))}>
            {busy === "snap" ? tr("正在创建…") : tr("创建快照")}
          </Button>
        }
      >
        {notice}
        {error && <Banner tone="bad">{tr("无法读取快照")} <button className="underline" type="button" onClick={() => void refresh()}>{tr("重试")}</button></Banner>}
        {!data && !error && <Empty>{tr("正在读取快照…")}</Empty>}
        {data && !snapList.length && <div className="border-t border-[var(--u5-hairline)]"><Empty>{tr("还没有快照")}</Empty></div>}
        {!!snapList.length && (
          <div className="divide-y divide-[var(--u5-hairline)] border-t border-[var(--u5-hairline)]">
            {visibleSnaps.map((s) => {
              const title = snapshotDisplayName(s);
              return (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{title || fmt(s.created_at)}</span>
                      <span className="u5-badge shrink-0 bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">{tr(SOURCE[s.source] ?? s.source)}</span>
                      {s.pinned && <span className="u5-badge shrink-0 bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]">{tr("已固定")}</span>}
                    </div>
                    <div className="u5-mono mt-0.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      {title ? `${fmt(s.created_at)} · ` : ""}
                      {fmtBytesShort(s.size_bytes)}
                      {s.version ? ` · ${formatVersion(s.version)}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button disabled={!!busy} onClick={() => void openRestore(s)}>{tr("恢复")}</Button>
                    <a className="u5-btn u5-btn-secondary shrink-0" href={`/api/v1/system/snapshots/${encodeURIComponent(s.id)}/download`} download>{tr("下载")}</a>
                  </div>
                </div>
              );
            })}
            {snapList.length > SNAPSHOT_PREVIEW_COUNT && (
              <div className="pt-2.5">
                <button
                  type="button"
                  onClick={() => setShowAll((v) => !v)}
                  className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)]"
                >
                  {showAll ? tr("收起") : tr("查看全部 {0} 份", snapList.length)}
                </button>
              </div>
            )}
          </div>
        )}
      </Section>

      <SnapshotRestoreDialog
        snapshot={restoreTarget?.snapshot ?? null}
        loading={Boolean(restoreTarget?.loading)}
        preview={restoreTarget?.preview ?? null}
        error={restoreTarget?.error ?? ""}
        busy={Boolean(restoreTarget?.busy)}
        onConfirm={() => void confirmRestore()}
        onCancel={() => setRestoreTarget(null)}
      />
    </>
  );
}
