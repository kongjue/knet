import { useCallback, useEffect, useRef, useState } from "react";
import { localeTag, tr } from "../../../i18n";
import { useDeferPageUpdate } from "../../../engine/pageUpdate";
import { ZteError, errText, fmtBytesShort } from "../../../engine/zteApi";
import { PACKAGE_ACCEPT } from "../../plugins/packageName";
import { Button } from "../../../components/ui/Primitives";
import { CapsuleSeg, ConfirmDialog, OutlineSeg } from "../../../components/v5/ConsolePrimitives";
import { useCompactLayout } from "../../../hooks/useCompactLayout";
import { Banner, Empty, Section, SettingRow, useAction } from "../../zte/ui";
import {
  RESCUE_UI_PATH,
  confirmConsoleUi,
  getConsoleUi,
  trialConsoleUi,
  type ConsoleUiOption,
  type ConsoleUiState,
} from "../../../engine/consoleUi";
import {
  applyCoreUpdate,
  buildFallbackSystemPlan,
  checkCoreUpdate,
  checkPluginUpdates,
  confirmCoreUpdate,
  createSnapshot,
  findUiPlugin,
  formatTrialError,
  formatVersion,
  getCoreUpdateProgress,
  getCoreUpdateStatus,
  getRpkgInventory,
  getSnapshots,
  getSystemUpdatePlan,
  hasCoreUpdateSource,
  hasPluginUpdateSource,
  humanizeFallbackReason,
  humanizeUpdateError,
  inspectUploadedPackage,
  installRpkgFile,
  isPreSnapshotFailed,
  isPrereleaseLabel,
  normalizeChannel,
  previewCoreFetch,
  previewSnapshot,
  restoreSnapshot,
  rollbackCoreUpdate,
  rollbackRpkg,
  sanitizeBaseText,
  setUpdateChannel,
  snapshotDisplayName,
  updatePluginFromMarket,
  updateSystemUpdateTx,
  type ConfigSnapshot,
  type CoreUpdatePreview,
  type CoreUpdateStatus,
  type ReleaseChannel,
  type RpkgInspectReport,
  type RpkgInventory,
  type RpkgItem,
  type SnapshotListResult,
  type SnapshotPreviewResult,
  type SystemUpdatePlan,
} from "./api";
import {
  CorePreviewModal,
  CoreProgressModal,
  RpkgPreviewModal,
  SnapshotRestoreDialog,
  SystemRollbackDialog,
  UiTrialModal,
  type CoreApplyProgressState,
} from "./UpdateDialogs";

const SNAPSHOT_SOURCE: Record<string, string> = {
  auto: "自动",
  manual: "手动",
  ai: "AI 操作前",
};

const SNAPSHOT_PREVIEW_COUNT = 5;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("aborted", "AbortError"));
      return;
    }
    const t = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(t);
      reject(new DOMException("aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function fmtDate(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(localeTag(), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function UpdatePanel() {
  const compact = useCompactLayout();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [core, setCore] = useState<CoreUpdateStatus | null>(null);
  const [consoleUi, setConsoleUi] = useState<ConsoleUiState | null>(null);
  const [rpkg, setRpkg] = useState<RpkgInventory | null>(null);
  const [planData, setPlanData] = useState<SystemUpdatePlan | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotListResult | null>(null);
  const [showAllSnapshots, setShowAllSnapshots] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  const { busy, run, notice } = useAction();
  const [pageError, setPageError] = useState("");
  const [checking, setChecking] = useState(false);
  const [switchingChannel, setSwitchingChannel] = useState(false);
  const [onlineFetchNote, setOnlineFetchNote] = useState("");
  const [inspectingPkg, setInspectingPkg] = useState(false);

  // Core preview & apply/reconnect progress state
  const [corePreview, setCorePreview] = useState<{ preview: CoreUpdatePreview; baseOnlyNotice: boolean } | null>(null);
  const [coreProgress, setCoreProgress] = useState<CoreApplyProgressState | null>(null);
  const [coreConfirmBusy, setCoreConfirmBusy] = useState(false);
  const [systemRollbackConfirm, setSystemRollbackConfirm] = useState(false);
  const [coreRollbackConfirm, setCoreRollbackConfirm] = useState(false);
  const [uiRollbackConfirm, setUiRollbackConfirm] = useState(false);
  const reconnectAbortRef = useRef<AbortController | null>(null);

  // Local Console UI .kpkg inspect/install state (from unified package picker)
  const [uiPendingPkg, setUiPendingPkg] = useState<{
    file: File;
    report: RpkgInspectReport;
  } | null>(null);
  const [rpkgInstalling, setRpkgInstalling] = useState(false);

  // Console UI trial modal & rescue page confirmation
  const [trialModal, setTrialModal] = useState<{
    id: string;
    name: string;
    version?: string;
    needsPassword: boolean;
    started: boolean;
    error: string;
    busy: boolean;
  } | null>(null);
  const [rescueConfirm, setRescueConfirm] = useState(false);

  // Pre-snapshot failure confirmation (409 pre_snapshot_failed -> retry with ?snapshot=skip)
  const [preSnapRetry, setPreSnapRetry] = useState<{
    message: string;
    retry: () => Promise<void>;
    busy: boolean;
  } | null>(null);

  // Snapshot restore state
  const [restoreTarget, setRestoreTarget] = useState<{
    snapshot: ConfigSnapshot;
    preview: SnapshotPreviewResult | null;
    loading: boolean;
    error: string;
    busy: boolean;
  } | null>(null);

  // Live 1-second clock for UI trial countdown
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const trialExpiresAt = consoleUi?.trial?.expires_at ?? 0;
  const trialRemainingSec = trialExpiresAt > 0 ? Math.max(0, trialExpiresAt - nowSec) : 0;

  useEffect(() => {
    if (!trialExpiresAt) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const timer = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [trialExpiresAt]);

  // Single unified file input for System Update (Base or Console UI, identified server-side)
  const systemPkgInputRef = useRef<HTMLInputElement>(null);

  useDeferPageUpdate(
    Boolean(
      busy ||
        checking ||
        switchingChannel ||
        inspectingPkg ||
        rpkgInstalling ||
        corePreview ||
        coreProgress ||
        uiPendingPkg ||
        trialModal ||
        restoreTarget ||
        rescueConfirm ||
        preSnapRetry ||
        systemRollbackConfirm,
    ),
  );

  const loadAll = useCallback(async () => {
    const [coreRes, uiRes, rpkgRes, snapRes, planRes] = await Promise.allSettled([
      getCoreUpdateStatus(),
      getConsoleUi(),
      getRpkgInventory(),
      getSnapshots(),
      getSystemUpdatePlan(),
    ]);
    let failed = "";
    let nextConsoleUi: ConsoleUiState | null = null;
    if (coreRes.status === "fulfilled") setCore(coreRes.value);
    else failed = sanitizeBaseText(errText(coreRes.reason));
    if (uiRes.status === "fulfilled") {
      nextConsoleUi = uiRes.value;
      setConsoleUi(uiRes.value);
    } else if (!failed) {
      failed = sanitizeBaseText(errText(uiRes.reason));
    }
    if (rpkgRes.status === "fulfilled") setRpkg(rpkgRes.value);
    else if (!failed) failed = sanitizeBaseText(errText(rpkgRes.reason));
    if (snapRes.status === "fulfilled") setSnapshots(snapRes.value);
    else if (!failed) failed = sanitizeBaseText(errText(snapRes.reason));
    if (planRes.status === "fulfilled") setPlanData(planRes.value);
    setLoadError(failed);
    setLoading(false);
    return nextConsoleUi;
  }, []);

  useEffect(() => {
    void loadAll();
    return () => {
      reconnectAbortRef.current?.abort();
    };
  }, [loadAll]);

  useEffect(() => {
    if (trialExpiresAt > 0 && trialRemainingSec === 0) {
      const t = window.setTimeout(() => {
        void loadAll();
      }, 1500);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [trialExpiresAt, trialRemainingSec, loadAll]);

  const items: RpkgItem[] = rpkg?.items ?? [];
  const uiItem = findUiPlugin(items, consoleUi);
  const plan: SystemUpdatePlan = planData ?? buildFallbackSystemPlan(core, consoleUi, uiItem);
  const activeChannel: ReleaseChannel = normalizeChannel(plan.channel || core?.channel);

  const trialUiOption = consoleUi?.trial
    ? consoleUi.options?.find((o) => o.id === consoleUi.trial?.id)
    : undefined;
  const unconfirmedUiOption: ConsoleUiOption | undefined = consoleUi?.options?.find(
    (o) => o.compatible && !o.confirmed,
  );

  const isEmbeddedUi = Boolean(plan.ui.embedded || consoleUi?.embedded || consoleUi?.active?.embedded);
  const currentBaseVersion = plan.base.current_version || core?.product_version || core?.version || "";
  const currentUiVersion = trialUiOption
    ? trialUiOption.version
    : consoleUi?.active?.version || plan.ui.current_version || uiItem?.manifest.version || "";

  const coreHasSource = hasCoreUpdateSource(core);
  const uiHasSource = !isEmbeddedUi && hasPluginUpdateSource(uiItem);
  const anySourceConfigured = coreHasSource || uiHasSource;

  const updatePlan = plan.update_plan;
  const rollbackPlan = plan.rollback_plan;
  const tx = plan.transaction;
  const legacyBatch = (tx.plan?.length ?? 0) > 1 || (tx.applied?.length ?? 0) > 1 || tx.phase === "base_done_ui_pending";
  const interrupted = legacyBatch || ["base_pending", "ui_pending", "ui_trial", "unavailable"].includes(tx.phase);
  const stopUpdate = interrupted || Boolean(core?.pending || consoleUi?.trial);
  const bothAvailable = plan.base.has_update && plan.ui.has_update;

  const uiTrialActive = Boolean(consoleUi?.trial && trialRemainingSec > 0);
  const uiNeedsTrial = Boolean(unconfirmedUiOption && !consoleUi?.trial);

  const anyBusy = Boolean(
    busy || checking || switchingChannel || inspectingPkg || rpkgInstalling || coreProgress,
  );

  const beginUiTrial = useCallback(
    async (opt: { id: string; name: string; version?: string; needsPassword: boolean }, skipSnapshot = false) => {
      if (opt.needsPassword) {
        setTrialModal({
          id: opt.id,
          name: opt.name,
          version: opt.version,
          needsPassword: true,
          started: false,
          error: "",
          busy: false,
        });
        return;
      }
      setPageError("");
      try {
        await trialConsoleUi(opt.id, undefined, undefined, skipSnapshot);
        await loadAll();
        setTrialModal({
          id: opt.id,
          name: opt.name,
          version: opt.version,
          needsPassword: false,
          started: true,
          error: "",
          busy: false,
        });
      } catch (err) {
        if (!skipSnapshot && isPreSnapshotFailed(err)) {
          setPreSnapRetry({
            message: sanitizeBaseText(errText(err)),
            busy: false,
            retry: () => beginUiTrial(opt, true),
          });
          return;
        }
        setTrialModal({
          id: opt.id,
          name: opt.name,
          version: opt.version,
          needsPassword: false,
          started: false,
          error: formatTrialError(err),
          busy: false,
        });
      }
    },
    [loadAll],
  );

  const runUiOnlinePhase = useCallback(
    async (targetItem: RpkgItem, skipSnapshot = false) => {
      if (!targetItem.market_repo) return;
      setPageError("");
      setInspectingPkg(true);
      setOnlineFetchNote(tr("正在下载并校验界面更新包…"));
      try {
        await updateSystemUpdateTx({
          action: "advance",
          phase: "ui_pending",
        });
        await updatePluginFromMarket(targetItem.market_repo, skipSnapshot, undefined, activeChannel);
        await updateSystemUpdateTx({
          action: "advance",
          phase: "ui_trial",
        });
        const nextUi = await loadAll();
        if (nextUi) {
          const opt = nextUi.options?.find((o) => o.id === targetItem.id);
          await beginUiTrial({
            id: targetItem.id,
            name: opt?.name || targetItem.manifest.name || targetItem.id,
            version: opt?.version || targetItem.latest_version || targetItem.manifest.version,
            needsPassword: opt ? opt.needs_password : true,
          });
        }
      } catch (err) {
        if (!skipSnapshot && isPreSnapshotFailed(err)) {
          setPreSnapRetry({
            message: sanitizeBaseText(errText(err)),
            busy: false,
            retry: () => runUiOnlinePhase(targetItem, true),
          });
          return;
        }
        const msg = humanizeUpdateError(err);
        await updateSystemUpdateTx({ action: "fail", phase: "ui_failed", error: msg });
        await loadAll();
        setPageError(msg);
      } finally {
        setOnlineFetchNote("");
        setInspectingPkg(false);
      }
    },
    [activeChannel, beginUiTrial, loadAll],
  );

  const waitCoreReconnect = useCallback(
    async (mode: "update" | "rollback", beforeVersion: string, expectedVersion?: string) => {
      reconnectAbortRef.current?.abort();
      const ctrl = new AbortController();
      reconnectAbortRef.current = ctrl;
      const startedAt = Date.now();
      const maxWaitMs = 95_000;

      try {
        await sleep(1600, ctrl.signal);
      } catch {
        return;
      }

      while (!ctrl.signal.aborted) {
        const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
        setCoreProgress((prev) => (prev ? { ...prev, phase: "reconnecting", elapsedSec } : prev));
        try {
          const next = await getCoreUpdateStatus(AbortSignal.timeout(4000));
          if (ctrl.signal.aborted) return;
          if (next) {
            setCore(next);
            const reason = sanitizeBaseText((next.state?.last_rollback_reason || "").trim());
            if (mode === "update" && reason) {
              await updateSystemUpdateTx({ action: "fail", phase: "base_failed", error: reason });
              setCoreProgress({
                mode,
                phase: "rolled_back",
                currentVersion: next.version,
                targetVersion: expectedVersion,
                detail: reason,
                elapsedSec,
              });
              void loadAll();
              return;
            }
            // The old daemon may still respond before restart. Only the target can confirm success.
            const observed = next.product_version || next.version;
            if (!expectedVersion || formatVersion(observed) !== formatVersion(expectedVersion) ||
                formatVersion(observed) === formatVersion(beforeVersion) || (mode === "rollback" && next.pending)) {
              throw new Error("target version not yet confirmed");
            }
            if (mode === "update" && next.pending) {
              setCoreProgress({
                mode,
                phase: "pending_confirm",
                currentVersion: next.version,
                targetVersion: expectedVersion,
                elapsedSec,
              });
              void loadAll();
              return;
            }
            // GET plan reconciles base_pending against the running version and health.
            if (mode === "rollback") await updateSystemUpdateTx({ action: "rolled_back" });
            setCoreProgress({
              mode,
              phase: "success",
              currentVersion: next.version,
              targetVersion: expectedVersion,
              detail:
                mode === "rollback"
                  ? tr("已恢复上一版并重新连上，当前基座 {0}。", formatVersion(next.version))
                  : tr("系统已更新到 {0}，运行正常。", formatVersion(next.version)),
              elapsedSec,
            });
            void loadAll();
            return;
          }
        } catch (err) {
          if (ctrl.signal.aborted) return;
          if (err instanceof ZteError && err.status === 401) {
            setCoreProgress({
              mode,
              phase: "relogin",
              currentVersion: beforeVersion,
              targetVersion: expectedVersion,
              elapsedSec,
            });
            return;
          }
        }

        if (Date.now() - startedAt >= maxWaitMs) {
          setCoreProgress({
            mode,
            phase: "timeout",
            currentVersion: beforeVersion,
            targetVersion: expectedVersion,
            elapsedSec: Math.round((Date.now() - startedAt) / 1000),
          });
          return;
        }
        try {
          await sleep(1500, ctrl.signal);
        } catch {
          return;
        }
      }
    },
    [loadAll],
  );

  const runReadOnlyCheck = useCallback(async () => {
    const jobs: Promise<unknown>[] = [];
    if (coreHasSource) jobs.push(checkCoreUpdate());
    if (uiHasSource) jobs.push(checkPluginUpdates());
    const settled = await Promise.allSettled(jobs);
    const firstErr = settled.find((r) => r.status === "rejected");
    await loadAll();
    if (firstErr && firstErr.status === "rejected") {
      setPageError(tr("检查更新未完全成功：{0}", sanitizeBaseText(errText(firstErr.reason))));
    }
  }, [coreHasSource, uiHasSource, loadAll]);

  const handleCheckUpdates = async () => {
    if (anyBusy) return;
    setPageError("");
    setChecking(true);
    try {
      await runReadOnlyCheck();
    } finally {
      setChecking(false);
    }
  };

  /** Switch channel (stable | beta), then immediately re-check. Never restarts, downgrades, or auto-installs. */
  const handleChannelChange = async (next: ReleaseChannel) => {
    if (anyBusy || next === activeChannel) return;
    setPageError("");
    setSwitchingChannel(true);
    try {
      await setUpdateChannel(next);
      await runReadOnlyCheck();
    } catch (err) {
      setPageError(sanitizeBaseText(errText(err)));
      await loadAll();
    } finally {
      setSwitchingChannel(false);
    }
  };

  /** One component per request, including on legacy servers. */
  const handleUnifiedOnlineUpdate = async () => {
    if (stopUpdate || anyBusy || !updatePlan.has_update) return;
    setPageError("");
    const comps = updatePlan.components ?? [];
    const hasBase = comps.includes("base") && core?.last_check;
    const hasUi = !comps.includes("base") && comps.includes("console_ui") && Boolean(uiItem?.market_repo);

    if (hasBase && core?.last_check) {
      setInspectingPkg(true);
      setOnlineFetchNote(tr("正在从更新源下载并校验系统安装包…"));
      const opId = `upd-${Date.now()}`;
      let polling = true;
      const poll = async () => {
        while (polling) {
          try {
            const p = await getCoreUpdateProgress(AbortSignal.timeout(3000));
            if (!polling) break;
            if (p.active) {
              if (p.phase === "verifying") {
                setOnlineFetchNote(tr("正在校验系统安装包签名与完整性…"));
              } else if (p.total_bytes > 0) {
                const pct = Math.min(99, Math.round((p.downloaded_bytes / p.total_bytes) * 100));
                setOnlineFetchNote(tr("正在下载系统安装包（{0}%）…", pct));
              }
            }
          } catch {
            /* ignore transient poll failures */
          }
          await sleep(800).catch(() => {});
        }
      };
      void poll();
      try {
        const preview = await previewCoreFetch(core.last_check, opId);
        setCorePreview({ preview, baseOnlyNotice: bothAvailable });
      } catch (err) {
        setPageError(humanizeUpdateError(err));
      } finally {
        polling = false;
        setOnlineFetchNote("");
        setInspectingPkg(false);
      }
      return;
    }

    if (hasUi && uiItem) {
      try {
        await updateSystemUpdateTx({
          action: "start",
          channel: activeChannel,
          plan: ["console_ui"],
          ui_from: currentUiVersion,
          ui_to: plan.ui.latest_version || uiItem.latest_version,
        });
      } catch (err) {
        setPageError(humanizeUpdateError(err));
        await loadAll();
        return;
      }
      await runUiOnlinePhase(uiItem, false);
    }
  };

  /** Unified local package selection — server inspects magic bytes, ELF/manifest & signature (no extension guessing). */
  const handleSelectSystemPackage = async (file: File | undefined) => {
    if (!file || anyBusy) return;
    setPageError("");
    setInspectingPkg(true);
    try {
      const inspected = await inspectUploadedPackage(file, "system");
      if (inspected.kind === "base" && inspected.core_preview) {
        setCorePreview({ preview: inspected.core_preview, baseOnlyNotice: false });
        return;
      }
      if (inspected.kind === "console_ui" && inspected.rpkg_report) {
        setUiPendingPkg({ file, report: inspected.rpkg_report });
        return;
      }
      setPageError(tr("这个安装包不是系统基座或界面安装包，请前往「插件管理」页安装。"));
    } catch (err) {
      setPageError(humanizeUpdateError(err));
    } finally {
      setInspectingPkg(false);
    }
  };

  const applyCoreWithPreview = async (
    entry: { preview: CoreUpdatePreview; baseOnlyNotice: boolean },
    skipSnapshot = false,
  ) => {
    const { preview } = entry;
    const beforeVer = currentBaseVersion || core?.version || "";
    const targetVer = preview.product_version || preview.version || "";
    setCorePreview(null);
    setPageError("");

    try {
      if (!skipSnapshot) await updateSystemUpdateTx({
        action: "start",
        channel: activeChannel,
        plan: ["base"],
        base_from: beforeVer,
        base_to: targetVer,
      });
    } catch (err) {
      setPageError(humanizeUpdateError(err));
      await loadAll();
      return;
    }

    setCoreProgress({
      mode: "update",
      phase: "applying",
      currentVersion: beforeVer,
      targetVersion: targetVer,
      elapsedSec: 0,
    });

    try {
      await applyCoreUpdate(preview.confirm, skipSnapshot);
      void waitCoreReconnect("update", beforeVer, targetVer);
    } catch (err) {
      if (!skipSnapshot && isPreSnapshotFailed(err)) {
        setCoreProgress(null);
        setPreSnapRetry({
          message: sanitizeBaseText(errText(err)),
          busy: false,
          retry: () => applyCoreWithPreview(entry, true),
        });
        return;
      }
      if (err instanceof ZteError && (err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504)) {
        setCoreProgress({
          mode: "update",
          phase: "reconnecting",
          currentVersion: beforeVer,
          targetVersion: targetVer,
          elapsedSec: 0,
        });
        void waitCoreReconnect("update", beforeVer, targetVer);
        return;
      }
      const msg = humanizeUpdateError(err);
      await updateSystemUpdateTx({ action: "fail", phase: "base_failed", error: msg });
      setCoreProgress({
        mode: "update",
        phase: "error",
        currentVersion: beforeVer,
        targetVersion: targetVer,
        detail: msg,
        elapsedSec: 0,
      });
    }
  };

  const handleRollbackCore = async () => {
    if (!core) return;
    const beforeVer = currentBaseVersion || core.version;
    const prevVer = core.backup?.product_version || core.backup?.version || core.state?.previous_version;
    setCoreRollbackConfirm(false);
    setPageError("");
    setCoreProgress({
      mode: "rollback",
      phase: "applying",
      currentVersion: beforeVer,
      targetVersion: prevVer,
      elapsedSec: 0,
    });
    try {
      await rollbackCoreUpdate(tr("用户手动退回上一版"));
      void waitCoreReconnect("rollback", beforeVer, prevVer);
    } catch (err) {
      if (err instanceof ZteError && (err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504)) {
        setCoreProgress({
          mode: "rollback",
          phase: "reconnecting",
          currentVersion: beforeVer,
          targetVersion: prevVer,
          elapsedSec: 0,
        });
        void waitCoreReconnect("rollback", beforeVer, prevVer);
        return;
      }
      setCoreProgress({
        mode: "rollback",
        phase: "error",
        currentVersion: beforeVer,
        targetVersion: prevVer,
        detail: sanitizeBaseText(errText(err)),
        elapsedSec: 0,
      });
    }
  };

  const runUiRollback = async () => {
    if (!uiItem) return;
    await rollbackRpkg(uiItem.id);
    // The base revokes approval when the interface bytes change, a rollback included.
    // Start a fresh trial here so a refresh never lands on the rescue page.
    const nextUi = await loadAll();
    const opt = nextUi?.options?.find((o) => o.id === uiItem.id && o.compatible && !o.confirmed);
    if (opt) {
      await beginUiTrial({
        id: opt.id,
        name: opt.name,
        version: opt.version,
        needsPassword: opt.needs_password,
      });
    }
  };

  /** Unified trusted rollback following rollbackPlan (reverse order: UI first, then Base). */
  const handleConfirmSystemRollback = async () => {
    if (legacyBatch || !rollbackPlan.available || rollbackPlan.components?.length !== 1) return;
    const comps = rollbackPlan.components ?? [];
    setSystemRollbackConfirm(false);
    setPageError("");

    if (comps.includes("console_ui") && !comps.includes("base")) {
      void run(
        "ui-rollback",
        async () => {
          if (!uiItem) return;
          await rollbackRpkg(uiItem.id);
          await updateSystemUpdateTx({ action: "rolled_back" });
          const nextUi = await loadAll();
          const opt = nextUi?.options?.find((o) => o.id === uiItem.id && o.compatible && !o.confirmed);
          if (opt) {
            await beginUiTrial({
              id: opt.id,
              name: opt.name,
              version: opt.version,
              needsPassword: opt.needs_password,
            });
          }
        },
        tr("界面已退回上一版"),
      );
      return;
    }

    if (comps.length !== 1) return;
    if (comps.includes("base")) {
      await handleRollbackCore();
    }
  };

  const handleConfirmCoreStable = async () => {
    setCoreConfirmBusy(true);
    try {
      await confirmCoreUpdate();
      await loadAll();
      setCoreProgress((prev) =>
        prev
          ? {
              ...prev,
              phase: "success",
              detail: tr("代理已启用，新版本运行正常。"),
            }
          : null,
      );
    } catch (err) {
      setPageError(sanitizeBaseText(errText(err)));
    } finally {
      setCoreConfirmBusy(false);
    }
  };

  const installPendingUiPkg = async (
    pending: { file: File; report: RpkgInspectReport },
    skipSnapshot = false,
  ) => {
    const { file, report } = pending;
    setRpkgInstalling(true);
    setPageError("");
    let started = skipSnapshot;
    try {
      if (!skipSnapshot) await updateSystemUpdateTx({
        action: "start",
        channel: activeChannel,
        plan: ["console_ui"],
        ui_from: currentUiVersion,
        ui_to: report.manifest.version,
      });
      started = true;
      const installed = await installRpkgFile(file, undefined, skipSnapshot);
      setUiPendingPkg(null);
      await updateSystemUpdateTx({
        action: "advance",
        phase: "ui_trial",
      });
      const nextUi = await loadAll();
      if (nextUi) {
        const installedId = installed.id || report.manifest.id;
        const opt = nextUi.options?.find((o) => o.id === installedId);
        await beginUiTrial({
          id: installedId,
          name: opt?.name || installed.manifest?.name || report.manifest.name || installedId,
          version: opt?.version || installed.manifest?.version || report.manifest.version,
          needsPassword: opt ? opt.needs_password : true,
        });
      }
    } catch (err) {
      if (!skipSnapshot && isPreSnapshotFailed(err)) {
        setUiPendingPkg(null);
        setPreSnapRetry({
          message: sanitizeBaseText(errText(err)),
          busy: false,
          retry: () => installPendingUiPkg(pending, true),
        });
        return;
      }
      const msg = humanizeUpdateError(err);
      if (started) await updateSystemUpdateTx({ action: "fail", phase: "ui_failed", error: msg });
      setPageError(msg);
    } finally {
      setRpkgInstalling(false);
    }
  };

  const runStartUiTrial = async (
    modal: { id: string; name: string; version?: string; needsPassword: boolean },
    password?: string,
    skipSnapshot = false,
  ) => {
    setTrialModal((prev) => (prev ? { ...prev, busy: true, error: "" } : null));
    try {
      await trialConsoleUi(modal.id, password, undefined, skipSnapshot);
      await loadAll();
      setTrialModal((prev) => (prev ? { ...prev, busy: false, started: true, error: "" } : null));
    } catch (err) {
      if (!skipSnapshot && isPreSnapshotFailed(err)) {
        setTrialModal((prev) => (prev ? { ...prev, busy: false } : null));
        setPreSnapRetry({
          message: sanitizeBaseText(errText(err)),
          busy: false,
          retry: () => runStartUiTrial(modal, password, true),
        });
        return;
      }
      setTrialModal((prev) => (prev ? { ...prev, busy: false, error: formatTrialError(err) } : null));
    }
  };

  const handleOpenRestore = async (snap: ConfigSnapshot) => {
    setPageError("");
    setRestoreTarget({ snapshot: snap, preview: null, loading: true, error: "", busy: false });
    try {
      const preview = await previewSnapshot(snap.id);
      setRestoreTarget((prev) =>
        prev && prev.snapshot.id === snap.id ? { ...prev, preview, loading: false } : prev,
      );
    } catch (err) {
      setRestoreTarget((prev) =>
        prev && prev.snapshot.id === snap.id
          ? { ...prev, loading: false, error: sanitizeBaseText(errText(err)) }
          : prev,
      );
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;
    const snap = restoreTarget.snapshot;
    setRestoreTarget((prev) => (prev ? { ...prev, busy: true } : null));
    try {
      const res = await restoreSnapshot(snap.id);
      setRestoreTarget(null);
      await loadAll();
      const warnSuffix = res.warnings?.length
        ? tr("（提醒：{0}）", res.warnings.map(sanitizeBaseText).join(tr("、")))
        : "";
      void run("restore-done", async () => {}, tr("设置已恢复{0}", warnSuffix));
    } catch (err) {
      setRestoreTarget((prev) => (prev ? { ...prev, busy: false, error: sanitizeBaseText(errText(err)) } : null));
    }
  };

  const hasSystemInfo = core !== null || consoleUi !== null || uiItem !== undefined;
  const snapList = snapshots?.snapshots ?? [];
  const visibleSnaps = showAllSnapshots ? snapList : snapList.slice(0, SNAPSHOT_PREVIEW_COUNT);

  const channelOptions: Array<{ id: ReleaseChannel; label: string }> = [
    { id: "stable", label: tr("稳定版") },
    { id: "beta", label: tr("测试版") },
  ];

  const baseIsPre = plan.base.is_prerelease ?? isPrereleaseLabel(currentBaseVersion);
  const uiIsPre = plan.ui.is_prerelease ?? isPrereleaseLabel(currentUiVersion);
  const runningPrerelease = baseIsPre || uiIsPre;
  const aheadOfStable =
    activeChannel === "stable" &&
    ((baseIsPre && (plan.base.comparison ?? 0) < 0) || (uiIsPre && (plan.ui.comparison ?? 0) < 0));

  const mainStatusTone = () => {
    if (core?.state?.last_rollback_reason || consoleUi?.last_fallback || tx.phase === "base_failed" || tx.phase === "ui_failed") {
      return "text-[var(--u5-bad)]";
    }
    if (uiTrialActive) return "text-[var(--u5-warn)]";
    if (updatePlan.has_update || uiNeedsTrial || tx.phase === "base_done_ui_pending") return "text-[var(--u5-blue)]";
    if (core?.pending || core?.check_state === "up_to_date" || uiItem?.update_status === "current") {
      return "text-[var(--u5-ok)]";
    }
    return "text-[var(--u5-ink-2)]";
  };

  const mainStatusText = () => {
    if (core?.pending) {
      return tr("新版本运行正常，点下方按钮立即启用代理（不点也会约半分钟后自动启用）");
    }
    if (uiTrialActive) {
      return tr("新界面试用中，还剩 {0} 秒（打不开会自动退回上一版）", trialRemainingSec);
    }
    if (uiNeedsTrial && unconfirmedUiOption) {
      return tr("新版本界面已安装（{0}），请开始试用确认生效", formatVersion(unconfirmedUiOption.version));
    }
    if (interrupted) return tr("上次更新状态待核对，已停止后续更新");
    if (bothAvailable) return tr("基座和界面均有更新，本次仅更新基座");
    if (core?.state?.last_rollback_reason) {
      return tr("上次更新未通过自检，已自动退回：{0}", sanitizeBaseText(core.state.last_rollback_reason));
    }
    if (consoleUi?.last_fallback) {
      return tr("上次界面更新已退回：{0}", humanizeFallbackReason(consoleUi.last_fallback));
    }
    if (tx.phase === "base_failed" || tx.phase === "ui_failed") {
      return tr("上次系统更新未完成：{0}", sanitizeBaseText(tx.error || tr("已停止后续步骤")));
    }
    if (core?.check_state === "source_unreachable") {
      return tr("暂时连不上更新源，请检查网络或使用本地安装包");
    }
    return sanitizeBaseText(updatePlan.summary);
  };

  const inlineLinkCls =
    "text-left text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline disabled:opacity-45";

  return (
    <>
      <input
        ref={systemPkgInputRef}
        type="file"
        className="hidden"
        accept={PACKAGE_ACCEPT + ",.xz"}
        data-update-target="system"
        aria-label={tr("选择系统安装包")}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          void handleSelectSystemPackage(f);
        }}
      />

      {notice}
      {pageError && <Banner tone="bad">{pageError}</Banner>}
      {onlineFetchNote && <Banner tone="ok">{onlineFetchNote}</Banner>}
      {loadError && !loading && !hasSystemInfo && (
        <Banner tone="bad">
          {tr("读取版本信息失败：{0}", loadError)}{" "}
          <button type="button" className="underline" onClick={() => void loadAll()}>
            {tr("重试")}
          </button>
        </Banner>
      )}

      {loading ? (
        <Section flatFrom="md" title={tr("系统更新")}>
          <Empty>{tr("正在读取版本信息…")}</Empty>
        </Section>
      ) : (
        <>
          {hasSystemInfo && (
            <Section
              flatFrom="md"
              title={tr("系统更新")}
              note={tr("统一检查并更新系统基座与控制台界面，更新前自动备份设置。代理等插件请在「插件管理」页独立更新。")}
            >
              <div className="flex flex-col gap-4 pt-1">
                {/* Release Channel Selector */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--u5-hairline)] pb-3.5">
                  <div className="min-w-0">
                    <div className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">
                      {tr("更新渠道")}
                    </div>
                    <div className="mt-0.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      {activeChannel === "beta"
                        ? tr("当前接收正式版与测试版（Beta）提示，需手动确认才会安装。")
                        : tr("默认仅接收正式稳定版；切回稳定版不会自动降级，也不会重启。")}
                    </div>
                  </div>
                  <div className="shrink-0">
                    {compact ? (
                      <OutlineSeg
                        ariaLabel={tr("更新渠道")}
                        value={activeChannel}
                        onChange={(v) => void handleChannelChange(v)}
                        options={channelOptions}
                      />
                    ) : (
                      <CapsuleSeg
                        ariaLabel={tr("更新渠道")}
                        value={activeChannel}
                        onChange={(v) => void handleChannelChange(v)}
                        options={channelOptions}
                      />
                    )}
                  </div>
                </div>

                {/* Channel fallback / ahead-of-stable honest hints */}
                {plan.channel_fallback && (
                  <Banner tone="warn">
                    {sanitizeBaseText(plan.channel_message || tr("测试渠道暂时不可用，当前仅检查正式版更新。"))}
                  </Banner>
                )}
                {!plan.channel_fallback && aheadOfStable && (
                  <Banner tone="warn">
                    {tr(
                      "当前运行测试版（高于当前稳定版），切回稳定版不会自动降级；后续将在更高正式版发布后提示更新。",
                    )}
                  </Banner>
                )}

                {interrupted && !core?.pending && !uiTrialActive && (
                  <Banner tone="bad">
                    {tx.phase === "unavailable" ? tx.error : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span>{tr("核对当前版本和备份后，可清除记录。此操作不会回退或安装任何组件。")}</span>
                        <Button disabled={anyBusy} onClick={() => {
                          void updateSystemUpdateTx({ action: "clear" }).then(() => loadAll())
                            .catch((err) => setPageError(humanizeUpdateError(err)));
                        }}>{tr("仅清除更新记录")}</Button>
                      </div>
                    )}
                  </Banner>
                )}

                {/* Unified Status & Compact Version Readout */}
                <div className="flex flex-col gap-3 rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-subtle)]/55 p-4">
                  <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-start lg:justify-between">
                    <div className="min-w-0 lg:flex-[1_1_18rem]">
                      <div className={`text-[length:var(--u5-fs-md)] font-semibold ${mainStatusTone()}`}>
                        {switchingChannel
                          ? tr("正在切换渠道并重新检查更新…")
                          : checking
                            ? tr("正在检查更新…")
                            : mainStatusText()}
                      </div>
                      <div className="u5-mono mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                        {isEmbeddedUi ? (
                          <>
                            <span>{tr("系统 {0}", formatVersion(currentBaseVersion))}</span>
                            <span aria-hidden="true">·</span>
                            <span>{tr("界面已内置")}</span>
                          </>
                        ) : (
                          <>
                            <span>{tr("基座 {0}", formatVersion(currentBaseVersion))}</span>
                            <span aria-hidden="true">·</span>
                            <span>{tr("界面 {0}", formatVersion(currentUiVersion))}</span>
                          </>
                        )}
                        {runningPrerelease && (
                          <span className="u5-badge bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]">
                            {tr("测试版")}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Unified Single Action Set — NO side-by-side base/UI buttons */}
                    <div className="flex flex-wrap items-center gap-2">
                      {core?.pending && (
                        <Button
                          variant="primary"
                          disabled={anyBusy || coreConfirmBusy}
                          onClick={() =>
                            void run(
                              "core-confirm",
                              async () => {
                                await confirmCoreUpdate();
                                await loadAll();
                              },
                              tr("代理已启用"),
                            )
                          }
                        >
                          {tr("立即启用代理")}
                        </Button>
                      )}
                      {uiTrialActive && consoleUi?.trial?.token && (
                        <Button
                          variant="primary"
                          disabled={anyBusy}
                          onClick={() =>
                            void run(
                              "ui-confirm",
                              async () => {
                                await confirmConsoleUi(consoleUi.trial!.token);
                                await loadAll();
                              },
                              tr("新界面已确认生效"),
                            )
                          }
                        >
                          {tr("确认新界面正常")}
                        </Button>
                      )}
                      {uiNeedsTrial && unconfirmedUiOption ? (
                        <Button
                          variant="primary"
                          disabled={anyBusy}
                          onClick={() =>
                            void beginUiTrial({
                              id: unconfirmedUiOption.id,
                              name: unconfirmedUiOption.name,
                              version: unconfirmedUiOption.version,
                              needsPassword: unconfirmedUiOption.needs_password,
                            })
                          }
                        >
                          {tr("试用新界面")}
                        </Button>
                      ) : updatePlan.has_update ? (
                        <>
                          <Button
                            variant="primary"
                            disabled={anyBusy || stopUpdate}
                            onClick={() => void handleUnifiedOnlineUpdate()}
                          >
                            {inspectingPkg ? tr("准备中…") : tr("立即更新")}
                          </Button>
                          {anySourceConfigured && (
                            <Button disabled={anyBusy} onClick={() => void handleCheckUpdates()}>
                              {checking ? tr("检查中…") : tr("重新检查")}
                            </Button>
                          )}
                        </>
                      ) : (
                        anySourceConfigured && (
                          <Button
                            variant="primary"
                            disabled={anyBusy}
                            onClick={() => void handleCheckUpdates()}
                          >
                            {checking ? tr("检查中…") : tr("检查更新")}
                          </Button>
                        )
                      )}

                      <Button
                        disabled={anyBusy || stopUpdate}
                        onClick={() => systemPkgInputRef.current?.click()}
                      >
                        {inspectingPkg ? tr("校验中…") : tr("选择安装包")}
                      </Button>

                      {!legacyBatch && rollbackPlan.available && rollbackPlan.components?.length === 1 && (
                        <Button
                          disabled={anyBusy}
                          onClick={() => setSystemRollbackConfirm(true)}
                        >
                          {tr("恢复上一版")}
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Explicit Restart / Disconnect / Compatibility Notice */}
                  {updatePlan.has_update && updatePlan.restart_notice && (
                    <div className="rounded-[var(--u5-r-sm)] border border-[var(--u5-warn)]/35 bg-[var(--u5-warn-soft)]/45 px-3 py-2 text-[length:var(--u5-fs-xs)] leading-relaxed text-[var(--u5-ink-2)]">
                      {bothAvailable ? tr("基座重启确认后会回收旧包。请重新检查并单独更新界面，两者不能一起回退。") : sanitizeBaseText(updatePlan.restart_notice)}
                    </div>
                  )}
                  {updatePlan.compatibility_warning && (
                    <Banner tone="bad">{sanitizeBaseText(updatePlan.compatibility_warning)}</Banner>
                  )}

                  {/* Collapsible Details, Changelog & Advanced Single-Component Recovery */}
                  <div className="border-t border-[var(--u5-hairline)] pt-2.5">
                    <button
                      type="button"
                      className="text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-2)] hover:text-[var(--u5-ink)]"
                      onClick={() => setShowDetails((v) => !v)}
                    >
                      {showDetails ? tr("收起更新详情与高级选项") : tr("查看更新详情与高级选项")}
                    </button>

                    {showDetails && (
                      <div className="mt-3 flex flex-col gap-3 text-[length:var(--u5-fs-sm)]">
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div className="rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)] p-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[var(--u5-ink)]">{tr("系统基座")}</span>
                              <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                                {formatVersion(currentBaseVersion)}
                              </span>
                            </div>
                            <div className="mt-1 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]">
                              {plan.base.has_update && plan.base.latest_version
                                ? tr(
                                    "可更新至 {0}{1}",
                                    formatVersion(plan.base.latest_version),
                                    plan.base.latest_is_prerelease ? tr("（测试版）") : "",
                                  )
                                : plan.base.latest_version && (plan.base.comparison ?? 0) < 0
                                  ? tr("当前高于渠道最新 {0}（不降级）", formatVersion(plan.base.latest_version))
                                  : core?.check_state === "up_to_date"
                                    ? tr("当前渠道最新")
                                    : core?.check_state === "no_release"
                                      ? tr("当前渠道暂无发布")
                                      : tr("未检查")}
                            </div>
                            {plan.base.backup_available && (
                              <div className="mt-2">
                                <button
                                  type="button"
                                  className={inlineLinkCls}
                                  disabled={anyBusy}
                                  onClick={() => setCoreRollbackConfirm(true)}
                                >
                                  {plan.base.backup_version
                                    ? tr("仅恢复上一版基座（{0}）", formatVersion(plan.base.backup_version))
                                    : tr("仅恢复上一版基座")}
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)] p-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[var(--u5-ink)]">{tr("控制台界面")}</span>
                              <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                                {formatVersion(currentUiVersion)}
                              </span>
                            </div>
                            <div className="mt-1 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]">
                              {isEmbeddedUi
                                ? tr("已随系统内置，与基座同步更新与回退")
                                : plan.ui.has_update && plan.ui.latest_version
                                  ? tr(
                                      "可更新至 {0}{1}",
                                      formatVersion(plan.ui.latest_version),
                                      plan.ui.latest_is_prerelease ? tr("（测试版）") : "",
                                    )
                                  : plan.ui.latest_version && (plan.ui.comparison ?? 0) < 0
                                    ? tr("当前高于渠道最新 {0}（不降级）", formatVersion(plan.ui.latest_version))
                                    : uiItem?.update_status === "current"
                                      ? tr("当前渠道最新")
                                      : uiItem?.update_status === "no_release"
                                        ? tr("当前渠道暂无发布")
                                        : tr("未检查")}
                            </div>
                            {!isEmbeddedUi && uiItem?.rollback_available && (
                              <div className="mt-2">
                                <button
                                  type="button"
                                  className={inlineLinkCls}
                                  disabled={anyBusy}
                                  onClick={() => setUiRollbackConfirm(true)}
                                >
                                  {uiItem.previous_version
                                    ? tr("仅恢复上一版界面（{0}）", formatVersion(uiItem.previous_version))
                                    : tr("仅恢复上一版界面")}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {plan.base.notes && (
                          <div className="rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)] px-3 py-2.5 text-[length:var(--u5-fs-xs)] leading-relaxed whitespace-pre-line text-[var(--u5-ink-2)]">
                            <div className="mb-1 font-medium text-[var(--u5-ink)]">{tr("更新说明")}</div>
                            {sanitizeBaseText(plan.base.notes)}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </Section>
          )}

          {snapshots !== null && (
            <Section
              flatFrom="md"
              title={tr("设置备份")}
              meta={
                snapList.length > 0
                  ? snapshots.max_count
                    ? tr("{0} / {1} 份", snapList.length, snapshots.max_count)
                    : tr("{0} 份", snapList.length)
                  : undefined
              }
              note={tr("更新前会自动备份当前设置，出现问题时可以随时恢复。")}
              actions={
                <Button
                  disabled={anyBusy}
                  onClick={() =>
                    void run(
                      "create-snap",
                      async () => {
                        await createSnapshot(undefined, "manual");
                        await loadAll();
                      },
                      tr("已备份当前设置"),
                    )
                  }
                >
                  {busy === "create-snap" ? tr("备份中…") : tr("立即备份")}
                </Button>
              }
            >
              {snapList.length === 0 ? (
                <div className="border-t border-[var(--u5-hairline)]">
                  <Empty>{tr("还没有设置备份")}</Empty>
                </div>
              ) : (
                <div className="flex flex-col">
                  {visibleSnaps.map((s) => {
                    const displayTitle = snapshotDisplayName(s);
                    return (
                      <SettingRow
                        key={s.id}
                        label={
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <span className="[overflow-wrap:anywhere]">{displayTitle || fmtDate(s.created_at)}</span>
                            <span className="u5-badge bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">
                              {tr(SNAPSHOT_SOURCE[s.source] ?? s.source)}
                            </span>
                            {s.pinned && (
                              <span className="u5-badge bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]">
                                {tr("已固定")}
                              </span>
                            )}
                          </span>
                        }
                        note={
                          <span className="u5-mono">
                            {displayTitle ? `${fmtDate(s.created_at)} · ` : ""}
                            {fmtBytesShort(s.size_bytes)}
                            {s.version ? ` · ${formatVersion(s.version)}` : ""}
                          </span>
                        }
                      >
                        <Button disabled={anyBusy} onClick={() => void handleOpenRestore(s)}>
                          {tr("恢复")}
                        </Button>
                      </SettingRow>
                    );
                  })}
                  {snapList.length > SNAPSHOT_PREVIEW_COUNT && (
                    <button
                      type="button"
                      onClick={() => setShowAllSnapshots((v) => !v)}
                      className="border-t border-[var(--u5-hairline)] pt-3 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)]"
                    >
                      {showAllSnapshots ? tr("收起") : tr("查看全部 {0} 份", snapList.length)}
                    </button>
                  )}
                </div>
              )}
            </Section>
          )}

          {consoleUi !== null && (
            <div className="flex items-center justify-end px-1 pt-1 pb-4 md:pb-0">
              <button
                type="button"
                className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)] transition-colors hover:text-[var(--u5-ink-2)] hover:underline"
                onClick={() => setRescueConfirm(true)}
              >
                {tr("打开救援页")}
              </button>
            </div>
          )}
        </>
      )}

      <CorePreviewModal
        open={Boolean(corePreview)}
        preview={corePreview?.preview ?? null}
        currentVersion={currentBaseVersion}
        currentPackageSha={core?.package_sha256}
        stagedNotice={
          corePreview?.baseOnlyNotice
            ? tr("基座重启确认后会回收旧包。请重新检查并单独更新界面，两者不能一起回退。")
            : undefined
        }
        busy={Boolean(coreProgress)}
        onConfirm={() => {
          if (corePreview) void applyCoreWithPreview(corePreview, false);
        }}
        onCancel={() => setCorePreview(null)}
      />

      <CoreProgressModal
        state={coreProgress}
        confirmBusy={coreConfirmBusy}
        onConfirmStable={() => void handleConfirmCoreStable()}
        onRetryReconnect={() => {
          if (coreProgress) {
            void waitCoreReconnect(
              coreProgress.mode,
              coreProgress.currentVersion || currentBaseVersion,
              coreProgress.targetVersion,
            );
          }
        }}
        onClose={() => {
          reconnectAbortRef.current?.abort();
          setCoreProgress(null);
        }}
      />

      <RpkgPreviewModal
        open={Boolean(uiPendingPkg)}
        target="ui"
        report={uiPendingPkg?.report ?? null}
        currentVersion={currentUiVersion}
        busy={rpkgInstalling}
        onConfirm={() => {
          if (uiPendingPkg) void installPendingUiPkg(uiPendingPkg, false);
        }}
        onCancel={() => setUiPendingPkg(null)}
      />

      <UiTrialModal
        open={Boolean(trialModal)}
        packageName={trialModal?.name || tr("新界面")}
        version={trialModal?.version}
        needsPassword={Boolean(trialModal?.needsPassword)}
        busy={Boolean(trialModal?.busy)}
        error={trialModal?.error || ""}
        started={Boolean(trialModal?.started)}
        remainingSec={trialRemainingSec || 120}
        onStart={(password) => {
          if (trialModal) void runStartUiTrial(trialModal, password, false);
        }}
        onClose={() => setTrialModal(null)}
      />

      <SnapshotRestoreDialog
        snapshot={restoreTarget?.snapshot ?? null}
        preview={restoreTarget?.preview ?? null}
        loading={Boolean(restoreTarget?.loading)}
        error={restoreTarget?.error || ""}
        busy={Boolean(restoreTarget?.busy)}
        onConfirm={() => void handleConfirmRestore()}
        onCancel={() => setRestoreTarget(null)}
      />

      <SystemRollbackDialog
        open={systemRollbackConfirm}
        plan={rollbackPlan}
        busy={anyBusy}
        onConfirm={() => void handleConfirmSystemRollback()}
        onCancel={() => setSystemRollbackConfirm(false)}
      />

      <ConfirmDialog
        open={coreRollbackConfirm}
        danger
        title={tr("退回上一版基座？")}
        description={tr(
          "将退回至上一版基座（{0}）。退回期间后台会重启，代理会停约 1 分钟，网络不断。",
          core?.backup?.version ? formatVersion(core.backup.version) : tr("上一版"),
        )}
        confirmLabel={tr("确认退回")}
        onConfirm={() => void handleRollbackCore()}
        onCancel={() => setCoreRollbackConfirm(false)}
      />

      <ConfirmDialog
        open={uiRollbackConfirm}
        danger
        title={tr("退回上一版界面？")}
        description={tr(
          "将把界面退回至上一版本（{0}）。退回后刷新页面生效，网络与代理不受影响。",
          uiItem?.previous_version ? formatVersion(uiItem.previous_version) : tr("上一版"),
        )}
        confirmLabel={tr("确认退回")}
        busy={busy === "ui-rollback"}
        onConfirm={() => {
          if (!uiItem) return;
          setUiRollbackConfirm(false);
          void run("ui-rollback", runUiRollback, tr("界面已退回上一版"));
        }}
        onCancel={() => setUiRollbackConfirm(false)}
      />

      <ConfirmDialog
        open={Boolean(preSnapRetry)}
        danger
        maxWidth={460}
        title={tr("设置备份失败，还没有做任何改动")}
        description={
          preSnapRetry?.message ||
          tr("更新前的自动设置备份未能完成，路由器还没有做任何改动。您可以取消后重试，或选择不备份直接继续。")
        }
        confirmLabel={preSnapRetry?.busy ? tr("继续中…") : tr("不备份，继续更新")}
        busy={Boolean(preSnapRetry?.busy)}
        onConfirm={() => {
          if (!preSnapRetry) return;
          const job = preSnapRetry.retry;
          setPreSnapRetry((prev) => (prev ? { ...prev, busy: true } : null));
          void job().finally(() => setPreSnapRetry(null));
        }}
        onCancel={() => setPreSnapRetry(null)}
      />

      <ConfirmDialog
        open={rescueConfirm}
        title={tr("打开救援页？")}
        description={tr(
          "救援页用于在界面出问题或打不开时修复系统（如重装界面、退回上一版或恢复设置备份）。仅当前浏览器生效，不影响网络和其他设备。",
        )}
        confirmLabel={tr("打开救援页")}
        onConfirm={() => {
          setRescueConfirm(false);
          window.location.assign(RESCUE_UI_PATH);
        }}
        onCancel={() => setRescueConfirm(false)}
      />
    </>
  );
}
