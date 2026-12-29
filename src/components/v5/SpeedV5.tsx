import { tr } from "../../i18n/index.ts";
import React, { useEffect, useId, useMemo, useState } from "react";
import { keepPageFor, useDeferPageUpdate } from "../../engine/pageUpdate.ts";
import {
  IconGlobe as Globe,
  IconLaptop as Laptop,
  IconSearch as Search,
  IconTrash as Trash2,
} from "./KubaiIcons";
import type { NetworkSnapshot } from "../../types/network";
import { deleteSpeedHistory, type LiveSpeedHistoryItem } from "../../engine/liveAdapter";
import type { ZteWan } from "../../engine/zteApi.ts";
import { IspCarrierLogo } from "../IspCarrierLogo";
import { useMetrics } from "../../hooks/useMetrics";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { MobileGlassHeader } from "./ConsolePrimitives";
import {
  speedReadout,
  useSpeedTestRunner,
  type SpeedMode,
} from "../../features/speed/useSpeedTestRunner";
import { SpeedHeroSection } from "../../features/speed/SpeedHeroSection";
import { SpeedHistorySection } from "../../features/speed/SpeedHistorySection";

const selectSpeedSlice = (s: TelemetryState) => ({
  wanOnline: s.snap.wanOnline,
  ispDisplay: s.snap.router.ispDisplay,
  ispName: s.snap.router.ispName,
  wanIp: s.snap.router.wanIp,
  model: s.snap.router.model,
  publicState: s.snap.router.publicState,
  bufferbloatGrade: s.snap.sqm.bufferbloatGrade,
  has25g: s.snap.ports.some((p) => p.status === "up-2.5g"),
});

interface SpeedV5Props {
  snap?: NetworkSnapshot;
  mode: SpeedMode;
  /** The broadband line a "wan" test runs on. */
  wan?: ZteWan;
  modePicker?: React.ReactNode;
  onRunningChange?: (running: boolean) => void;
}

export function SpeedV5({ snap, mode, wan, modePicker, onRunningChange }: SpeedV5Props) {
  const storeSlice = useTelemetrySlice(selectSpeedSlice, shallowEqual);
  const ispDisplay = snap ? snap.router.ispDisplay : storeSlice.ispDisplay;
  const ispName = snap ? snap.router.ispName : storeSlice.ispName;
  const wanIp = snap ? snap.router.wanIp : storeSlice.wanIp;
  const publicState = snap ? snap.router.publicState : storeSlice.publicState;
  const bufferbloatGrade = snap ? snap.sqm.bufferbloatGrade : storeSlice.bufferbloatGrade;
  const has25g = snap ? snap.ports.some((p) => p.status === "up-2.5g") : storeSlice.has25g;

  const compact = useCompactLayout();
  const lines = useMetrics(true)?.lines;

  const runner = useSpeedTestRunner({ mode, wanId: wan?.id, onRunningChange });
  const { running } = runner;
  useDeferPageUpdate(running);

  const gauge = speedReadout(runner.stage, runner.liveDown, runner.liveUp);
  const modeHistory = useMemo(
    () => runner.history.filter((h) => h.type === mode && (mode !== "wan" || !wan || h.target === wan.label)),
    [runner.history, mode, wan],
  );
  const latestValidRun = useMemo(
    () =>
      modeHistory.find(
        (h) => Number.isFinite(h.downMbps) && h.downMbps > 0 && (h.upMbps == null || Number.isFinite(h.upMbps)),
      ) ?? null,
    [modeHistory],
  );

  const line = lines?.find((l) => l.id === wan?.id);
  const carrier = { mobile: tr("中国移动"), unicom: tr("中国联通"), telecom: tr("中国电信") }[line?.carrier ?? ""];
  const sourceMeta =
    mode === "wan"
      ? {
          icon: line?.carrier ? <IspCarrierLogo carrierId={line.carrier} size={26} /> : <Globe size={17} variant="outline" />,
          label: tr("宽带"),
          title: carrier ?? wan?.label ?? tr("公网宽带"),
          subtitle: wan ? [carrier && wan.label, line?.ipv4 || wan.proto.toUpperCase()].filter(Boolean).join(" · ") : wanIp || publicState || "WAN",
        }
      : {
          icon: <Laptop size={17} variant="outline" />,
          label: tr("来源"),
          title: tr("当前设备"),
          subtitle: tr("本浏览器"),
        };

  const targetMeta =
    mode === "wan"
      ? {
          title: tr("苹果 CDN"),
          subtitle: tr("由路由器直接测速"),
        }
      : {
          title: snap?.router.model || storeSlice.model || tr("路由器"),
          subtitle: tr("浏览器到路由器"),
        };

  return (
    <div className="mx-auto w-full max-w-[768px] px-4 py-3 md:px-6 md:py-5">
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 md:gap-5">
        {compact && modePicker && (
          <MobileGlassHeader
            title={tr("网络测速")}
            right={
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent("homelab:open-search"))}
                aria-label={tr("全局搜索")}
                className="u5-glass-btn"
              >
                <Search size={17} strokeWidth={1.9} />
              </button>
            }
          />
        )}

        {modePicker && <div className={compact ? "w-full" : "flex justify-center"}>{modePicker}</div>}

        <SpeedHeroSection
          mode={mode}
          stage={runner.stage}
          running={running}
          valueMbps={gauge.value}
          liveDown={runner.liveDown}
          liveUp={runner.liveUp}
          livePing={runner.livePing}
          liveJitter={runner.liveJitter}
          durationSec={runner.durationSec}
          downSamples={runner.downSamples}
          upSamples={runner.upSamples}
          phaseText={runner.phaseText}
          errorMsg={runner.errorMsg}
          bufferbloatGrade={bufferbloatGrade}
          sourceMeta={sourceMeta}
          targetMeta={targetMeta}
          onStart={runner.startTest}
          onStop={() => runner.stopTest(false)}
          onReset={runner.resetMeasurements}
        />

        <SpeedHistory
          history={runner.history}
          latestItem={latestValidRun}
          loading={runner.historyLoading}
          error={runner.historyError}
          reload={runner.reloadHistory}
          ispName={ispDisplay || ispName}
          has25g={has25g}
        />
      </div>
    </div>
  );
}

export function SpeedHistory({
  history,
  latestItem,
  loading,
  error,
  reload,
  ispName,
  has25g,
}: {
  history: LiveSpeedHistoryItem[];
  latestItem?: LiveSpeedHistoryItem | null;
  loading: boolean;
  error: boolean;
  reload: () => Promise<void>;
  ispName?: string | null;
  has25g?: boolean;
}) {
  const compact = useCompactLayout();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<"all" | SpeedMode>("all");
  const [showAll, setShowAll] = useState(false);
  const [shareItem, setShareItem] = useState<LiveSpeedHistoryItem | null>(null);
  const [deleteState, setDeleteState] = useState<{ armedId: string | null; error: boolean }>({
    armedId: null,
    error: false,
  });
  useDeferPageUpdate(deleteState.armedId !== null || shareItem !== null);

  useEffect(() => {
    if (!deleteState.armedId) return;
    const t = window.setTimeout(() => setDeleteState((prev) => ({ ...prev, armedId: null })), 5000);
    return () => window.clearTimeout(t);
  }, [deleteState.armedId]);

  const filteredHistory = useMemo(
    () => (historyFilter === "all" ? history : history.filter((h) => h.type === historyFilter)),
    [history, historyFilter],
  );
  const visibleHistory = showAll ? filteredHistory : filteredHistory.slice(0, 12);

  const rows = visibleHistory.map((item) => {
    const armed = deleteState.armedId === item.id;
    const deleteControl = (
      <button
        type="button"
        aria-label={armed ? tr("确认删除") : tr("删除记录")}
        onClick={async (e) => {
          e.stopPropagation();
          setDeleteState((prev) => ({ ...prev, error: false }));
          if (!armed) {
            setDeleteState({ armedId: item.id, error: false });
            return;
          }
          setDeleteState({ armedId: null, error: false });
          const result = await keepPageFor(deleteSpeedHistory(item.id));
          if (result.ok) await reload();
          else setDeleteState((prev) => ({ ...prev, error: true }));
        }}
        className={`inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center whitespace-nowrap rounded-[var(--u5-r-xs)] px-2 text-[length:var(--u5-fs-sm)] md:min-h-8 md:min-w-8 ${
          armed
            ? "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]"
            : "text-[var(--u5-ink-3)] hover:bg-[var(--u5-bad-soft)] hover:text-[var(--u5-bad)]"
        }`}
      >
        {armed ? tr("确认删除") : <Trash2 size={14} />}
      </button>
    );
    return { item, deleteControl };
  });

  const fallbackLatest = useMemo(
    () =>
      history.find(
        (h) => Number.isFinite(h.downMbps) && h.downMbps > 0 && (h.upMbps == null || Number.isFinite(h.upMbps)),
      ) ?? null,
    [history],
  );
  const summaryItem = latestItem === undefined ? fallbackLatest : latestItem;

  return (
    <SpeedHistorySection
      panelId={panelId}
      open={open}
      onToggleOpen={() => {
        setDeleteState({ armedId: null, error: false });
        setOpen((v) => !v);
      }}
      loading={loading}
      error={error}
      totalCount={history.length}
      filteredCount={filteredHistory.length}
      latestSummary={summaryItem}
      historyFilter={historyFilter}
      onFilterChange={(filter) => {
        setDeleteState((prev) => ({ ...prev, armedId: null }));
        setHistoryFilter(filter);
      }}
      deleteError={deleteState.error}
      reload={reload}
      compact={compact}
      rows={rows}
      showAll={showAll}
      onToggleShowAll={() => setShowAll((v) => !v)}
      shareItem={shareItem}
      onSelectShare={setShareItem}
      onCloseShare={() => setShareItem(null)}
      ispName={ispName}
      has25g={has25g}
    />
  );
}
