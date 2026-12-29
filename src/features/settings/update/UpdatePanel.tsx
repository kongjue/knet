import { useCallback, useEffect, useRef, useState } from "react";
import { localeTag, tr } from "../../../i18n";
import { useCapabilities } from "../../../engine/capabilities";
import { useDeferPageUpdate } from "../../../engine/pageUpdate";
import { ZteError, errText, fmtBytesShort } from "../../../engine/zteApi";
import { PACKAGE_ACCEPT } from "../../plugins/packageName";
import { Button } from "../../../components/ui/Primitives";
import { ConfirmDialog } from "../../../components/v5/ConsolePrimitives";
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
  latestCoreVersion,
  applyCoreUpdate,
  checkCoreUpdate,
  checkPluginUpdates,
  confirmCoreUpdate,
  createSnapshot,
  findProxyPlugin,
  findUiPlugin,
  formatTrialError,
  formatVersion,
  getCoreUpdateProgress,
  getCoreUpdateStatus,
  getRpkgInventory,
  getSnapshots,
  hasCoreUpdateSource,
  hasPluginUpdateSource,
  humanizeFallbackReason,
  humanizeUpdateError,
  inspectRpkgFile,
  installRpkgFile,
  isPreSnapshotFailed,
  previewCoreFetch,
  previewCoreUpload,
  previewSnapshot,
  restoreSnapshot,
  rollbackCoreUpdate,
  rollbackRpkg,
  sanitizeBaseText,
  snapshotDisplayName,
  updatePluginFromMarket,
  validateInspectedRpkg,
  validateLocalFile,
  type ConfigSnapshot,
  type CoreUpdatePreview,
  type CoreUpdateStatus,
  type RpkgInspectReport,
  type RpkgInventory,
  type RpkgItem,
  type SnapshotListResult,
  type SnapshotPreviewResult,
} from "./api";
import {
  CorePreviewModal,
  CoreProgressModal,
  RpkgPreviewModal,
  SnapshotRestoreDialog,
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
  const caps = useCapabilities();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [core, setCore] = useState<CoreUpdateStatus | null>(null);
  const [consoleUi, setConsoleUi] = useState<ConsoleUiState | null>(null);
  const [rpkg, setRpkg] = useState<RpkgInventory | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotListResult | null>(null);
  const [showAllSnapshots, setShowAllSnapshots] = useState(false);

  const { busy, run, notice } = useAction();
  const [pageError, setPageError] = useState("");
  const [checking, setChecking] = useState(false);
  const [onlineFetchNote, setOnlineFetchNote] = useState("");

  // Core preview & apply/reconnect progress state
  const [corePreview, setCorePreview] = useState<CoreUpdatePreview | null>(null);
  const [coreProgress, setCoreProgress] = useState<CoreApplyProgressState | null>(null);
  const [coreConfirmBusy, setCoreConfirmBusy] = useState(false);
  const [coreRollbackConfirm, setCoreRollbackConfirm] = useState(false);
  const reconnectAbortRef = useRef<AbortController | null>(null);

  // Package (.kpkg/.rpkg) upload inspect/install state (UI or Proxy)
  const [rpkgInspecting, setRpkgInspecting] = useState<"" | "core" | "ui" | "proxy">("");
  const [rpkgPending, setRpkgPending] = useState<{
    target: "ui" | "proxy";
    file: File;
    storage?: string;
    report: RpkgInspectReport;
  } | null>(null);
  const [rpkgInstalling, setRpkgInstalling] = useState(false);
  const [uiRollbackConfirm, setUiRollbackConfirm] = useState(false);
  const [proxyRollbackConfirm, setProxyRollbackConfirm] = useState(false);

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

  // Hidden file inputs per target
  const coreInputRef = useRef<HTMLInputElement>(null);
  const uiInputRef = useRef<HTMLInputElement>(null);
  const proxyInputRef = useRef<HTMLInputElement>(null);

  // Pause auto page reload while dialogs, uploads, or restarts are active
  useDeferPageUpdate(
    Boolean(
      busy ||
      checking ||
      rpkgInspecting ||
      rpkgInstalling ||
      corePreview ||
      coreProgress ||
      rpkgPending ||
      trialModal ||
      restoreTarget ||
      rescueConfirm ||
      preSnapRetry,
    ),
  );

  const loadAll = useCallback(async () => {
    const [coreRes, uiRes, rpkgRes, snapRes] = await Promise.allSettled([
      getCoreUpdateStatus(),
      getConsoleUi(),
      getRpkgInventory(),
      getSnapshots(),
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

  // Refresh once when trial countdown reaches 0 so UI reflects fallback or confirmation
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
  const proxyItem = findProxyPlugin(items);
  const uiItem = findUiPlugin(items, consoleUi);

  // Determine active / unconfirmed UI option under contract 1.0 section 3
  const trialUiOption = consoleUi?.trial
    ? consoleUi.options?.find((o) => o.id === consoleUi.trial?.id)
    : undefined;
  const unconfirmedUiOption: ConsoleUiOption | undefined = consoleUi?.options?.find(
    (o) => o.compatible && !o.confirmed,
  );

  const currentUiVersion = trialUiOption
    ? formatVersion(trialUiOption.version)
    : consoleUi?.active?.version
      ? formatVersion(consoleUi.active.version)
      : uiItem?.manifest.version
        ? formatVersion(uiItem.manifest.version)
        : "—";

  // Check whether our own update source is configured for each component
  const coreHasSource = hasCoreUpdateSource(core);
  const uiHasSource = hasPluginUpdateSource(uiItem);
  const proxyHasSource = hasPluginUpdateSource(proxyItem);
  const anySourceConfigured = coreHasSource || uiHasSource || proxyHasSource;

  // Core online update status (only when our own source is configured)
  const coreHasOnlineUpdate =
    coreHasSource &&
    core?.check_state === "update_available" &&
    Boolean(core.last_check?.has_update) &&
    !core.last_check?.notify_only;

  // Plugin online update status (reported by backend, no client-side version comparison)
  const uiHasOnlineUpdate =
    uiHasSource && (uiItem?.update_status === "available" || uiItem?.update_status === "manual");
  const proxyHasOnlineUpdate =
    proxyHasSource && (proxyItem?.update_status === "available" || proxyItem?.update_status === "manual");

  // Begin UI trial: auto-starts without password when needs_password === false; prompts password when true.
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

  // Reconnect loop after base apply or rollback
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
            setCoreProgress({
              mode,
              phase: "success",
              currentVersion: next.version,
              targetVersion: expectedVersion,
              detail:
                mode === "rollback"
                  ? tr("已退回并重新连上，当前版本 {0}。", formatVersion(next.version))
                  : tr("已更新到 {0}，后台运行正常。", formatVersion(next.version)),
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
          // Network error / 502 / 503 / 504 expected while daemon restarts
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

  const handleCheckUpdates = async () => {
    setPageError("");
    setChecking(true);
    try {
      const jobs: Promise<unknown>[] = [];
      if (coreHasSource) jobs.push(checkCoreUpdate());
      if (uiHasSource || proxyHasSource) jobs.push(checkPluginUpdates());
      const settled = await Promise.allSettled(jobs);
      const firstErr = settled.find((r) => r.status === "rejected");
      await loadAll();
      if (firstErr && firstErr.status === "rejected") {
        setPageError(tr("检查更新未完全成功：{0}", sanitizeBaseText(errText(firstErr.reason))));
      }
    } finally {
      setChecking(false);
    }
  };

  // Reserved one-click online update handler for base when our update source is configured
  const handleCoreOnlineUpdate = async () => {
    if (!core?.last_check || !coreHasOnlineUpdate) return;
    setPageError("");
    setRpkgInspecting("core");
    setOnlineFetchNote(tr("正在从更新源下载并校验基座安装包…"));
    const opId = `upd-${Date.now()}`;
    let polling = true;
    const poll = async () => {
      while (polling) {
        try {
          const p = await getCoreUpdateProgress(AbortSignal.timeout(3000));
          if (!polling) break;
          if (p.active) {
            if (p.phase === "verifying") {
              setOnlineFetchNote(tr("正在校验基座安装包…"));
            } else if (p.total_bytes > 0) {
              const pct = Math.min(99, Math.round((p.downloaded_bytes / p.total_bytes) * 100));
              setOnlineFetchNote(tr("正在下载基座安装包（{0}%）…", pct));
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
      setCorePreview(preview);
    } catch (err) {
      setPageError(humanizeUpdateError(err));
    } finally {
      polling = false;
      setOnlineFetchNote("");
      setRpkgInspecting("");
    }
  };

  // Reserved online one-click update handler for UI or Proxy when our update source is configured
  const handlePluginOnlineUpdate = async (target: "ui" | "proxy", item: RpkgItem, skipSnapshot = false) => {
    if (!item.market_repo) return;
    setPageError("");
    setRpkgInspecting(target);
    try {
      await updatePluginFromMarket(item.market_repo, skipSnapshot);
      const nextUi = await loadAll();
      if (target === "ui" && nextUi) {
        const opt = nextUi.options?.find((o) => o.id === item.id);
        await beginUiTrial({
          id: item.id,
          name: opt?.name || item.manifest.name || item.id,
          version: opt?.version || item.latest_version || item.manifest.version,
          needsPassword: opt ? opt.needs_password : true,
        });
      } else {
        void run(
          "rpkg-online-done",
          async () => {},
          target === "ui" ? tr("界面已更新") : tr("代理插件已更新"),
        );
      }
    } catch (err) {
      if (!skipSnapshot && isPreSnapshotFailed(err)) {
        setPreSnapRetry({
          message: sanitizeBaseText(errText(err)),
          busy: false,
          retry: () => handlePluginOnlineUpdate(target, item, true),
        });
        return;
      }
      setPageError(humanizeUpdateError(err));
    } finally {
      setRpkgInspecting("");
    }
  };

  const handleSelectFile = async (target: "core" | "ui" | "proxy", file: File | undefined) => {
    if (!file) return;
    setPageError("");
    const usbInstalled = target === "proxy" ? proxyItem?.storage_location === "usb" : target === "ui" ? uiItem?.storage_location === "usb" : false;
    const clientErr = validateLocalFile(target, file, usbInstalled);
    if (clientErr) {
      setPageError(clientErr);
      return;
    }

    setRpkgInspecting(target);
    try {
      if (target === "core") {
        const preview = await previewCoreUpload(file);
        setCorePreview(preview);
      } else {
        const storage = usbInstalled ? "usb" : undefined;
        const report = await inspectRpkgFile(file, storage);
        const mismatch = validateInspectedRpkg(target, report, caps.data?.contract);
        if (mismatch) {
          setPageError(mismatch);
          return;
        }
        setRpkgPending({ target, file, storage, report });
      }
    } catch (err) {
      setPageError(humanizeUpdateError(err));
    } finally {
      setRpkgInspecting("");
    }
  };

  const applyCoreWithPreview = async (preview: CoreUpdatePreview, skipSnapshot = false) => {
    const beforeVer = core?.version || "";
    setCorePreview(null);
    setPageError("");
    setCoreProgress({
      mode: "update",
      phase: "applying",
      currentVersion: beforeVer,
      targetVersion: preview.version,
      elapsedSec: 0,
    });

    try {
      const res = await applyCoreUpdate(preview.confirm, skipSnapshot);
      if (res.restart) {
        setCoreProgress({
          mode: "update",
          phase: "reconnecting",
          currentVersion: beforeVer,
          targetVersion: preview.version,
          elapsedSec: 0,
        });
        void waitCoreReconnect("update", beforeVer, preview.version);
      } else {
        setCoreProgress({
          mode: "update",
          phase: res.pending ? "pending_confirm" : "success",
          currentVersion: preview.version || beforeVer,
          targetVersion: preview.version,
          elapsedSec: 0,
        });
        void loadAll();
      }
    } catch (err) {
      if (!skipSnapshot && isPreSnapshotFailed(err)) {
        setCoreProgress(null);
        setPreSnapRetry({
          message: sanitizeBaseText(errText(err)),
          busy: false,
          retry: () => applyCoreWithPreview(preview, true),
        });
        return;
      }
      if (err instanceof ZteError && (err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504)) {
        setCoreProgress({
          mode: "update",
          phase: "reconnecting",
          currentVersion: beforeVer,
          targetVersion: preview.version,
          elapsedSec: 0,
        });
        void waitCoreReconnect("update", beforeVer, preview.version);
        return;
      }
      setCoreProgress({
        mode: "update",
        phase: "error",
        currentVersion: beforeVer,
        targetVersion: preview.version,
        detail: humanizeUpdateError(err),
        elapsedSec: 0,
      });
    }
  };

  const handleApplyCore = async () => {
    if (!corePreview) return;
    await applyCoreWithPreview(corePreview, false);
  };

  const handleRollbackCore = async () => {
    if (!core) return;
    const beforeVer = core.version;
    const prevVer = core.backup?.version || core.state?.previous_version;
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
      const res = await rollbackCoreUpdate(tr("用户手动退回上一版"));
      if (res.restart) {
        setCoreProgress({
          mode: "rollback",
          phase: "reconnecting",
          currentVersion: beforeVer,
          targetVersion: prevVer,
          elapsedSec: 0,
        });
        void waitCoreReconnect("rollback", beforeVer, prevVer);
      } else {
        setCoreProgress({
          mode: "rollback",
          phase: "success",
          currentVersion: prevVer || beforeVer,
          targetVersion: prevVer,
          elapsedSec: 0,
        });
        void loadAll();
      }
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

  const installPendingRpkg = async (
    pending: { target: "ui" | "proxy"; file: File; storage?: string; report: RpkgInspectReport },
    skipSnapshot = false,
  ) => {
    const { target, file, storage, report } = pending;
    setRpkgInstalling(true);
    setPageError("");
    try {
      const installed = await installRpkgFile(file, storage, skipSnapshot);
      setRpkgPending(null);
      const nextUi = await loadAll();
      if (target === "ui" && nextUi) {
        const installedId = installed.id || report.manifest.id;
        const opt = nextUi.options?.find((o) => o.id === installedId);
        await beginUiTrial({
          id: installedId,
          name: opt?.name || installed.manifest?.name || report.manifest.name || installedId,
          version: opt?.version || installed.manifest?.version || report.manifest.version,
          needsPassword: opt ? opt.needs_password : true,
        });
      } else {
        void run(
          "rpkg-done",
          async () => {},
          target === "ui"
            ? tr("界面包已安装（{0}）", formatVersion(installed.manifest?.version || report.manifest.version))
            : tr("代理插件已安装（{0}）", formatVersion(installed.manifest?.version || report.manifest.version)),
        );
      }
    } catch (err) {
      if (!skipSnapshot && isPreSnapshotFailed(err)) {
        setRpkgPending(null);
        setPreSnapRetry({
          message: sanitizeBaseText(errText(err)),
          busy: false,
          retry: () => installPendingRpkg(pending, true),
        });
        return;
      }
      setPageError(humanizeUpdateError(err));
    } finally {
      setRpkgInstalling(false);
    }
  };

  const handleConfirmInstallRpkg = async () => {
    if (!rpkgPending) return;
    await installPendingRpkg(rpkgPending, false);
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

  const handleStartUiTrial = async (password?: string) => {
    if (!trialModal) return;
    await runStartUiTrial(trialModal, password, false);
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

  // Helper to render one-sentence status for Base
  const coreStatusNode = () => {
    if (!core) return null;
    if (core.pending) {
      return <span className="text-[var(--u5-ok)]">{tr("新版本正常，不点也会在约半分钟后自动启用代理")}</span>;
    }
    if (core.state?.last_rollback_reason) {
      return (
        <span className="text-[var(--u5-bad)]">
          {tr("上次更新失败已退回：{0}", sanitizeBaseText(core.state.last_rollback_reason))}
        </span>
      );
    }
    if (coreHasSource) {
      const latestVer = latestCoreVersion(core.last_check);
      if (coreHasOnlineUpdate && latestVer) {
        return (
          <span className="text-[var(--u5-blue)]">
            {tr("有新版 {0}", formatVersion(latestVer))}
          </span>
        );
      }
      if (core.check_state === "up_to_date") {
        return <span className="text-[var(--u5-ok)]">{tr("最新")}</span>;
      }
      if (core.check_state === "no_release") {
        return <span className="text-[var(--u5-ink-3)]">{tr("还没有发布可用更新")}</span>;
      }
      if (core.check_state === "source_unreachable") {
        return <span className="text-[var(--u5-warn)]">{tr("暂时连不上更新源")}</span>;
      }
    }
    return null;
  };

  // Helper to render one-sentence status for Console UI
  const uiStatusNode = () => {
    if (consoleUi?.trial && trialRemainingSec > 0) {
      return (
        <span className="u5-mono text-[var(--u5-warn)]">
          {tr("试用中，还剩 {0} 秒（新版打不开时，会自动回到上一版）", trialRemainingSec)}
        </span>
      );
    }
    if (consoleUi?.last_fallback) {
      return (
        <span className="text-[var(--u5-bad)]">
          {tr("上次更新失败已退回：{0}", humanizeFallbackReason(consoleUi.last_fallback))}
        </span>
      );
    }
    if (unconfirmedUiOption && !consoleUi?.trial) {
      return (
        <span className="text-[var(--u5-blue)]">
          {tr("已安装 {0}，新版打不开时，会自动回到上一版", formatVersion(unconfirmedUiOption.version))}
        </span>
      );
    }
    if (uiHasSource && uiItem) {
      if (uiHasOnlineUpdate && uiItem.latest_version) {
        return (
          <span className="text-[var(--u5-blue)]">
            {tr("有新版 {0}", formatVersion(uiItem.latest_version))}
          </span>
        );
      }
      if (uiItem.update_status === "current") {
        return <span className="text-[var(--u5-ok)]">{tr("最新")}</span>;
      }
      if (uiItem.update_status === "no_release") {
        return <span className="text-[var(--u5-ink-3)]">{tr("还没有发布可用更新")}</span>;
      }
    }
    return null;
  };

  // Helper to render one-sentence status for Proxy plugin
  const proxyStatusNode = () => {
    if (!proxyItem) {
      return <span>{tr("未安装")}</span>;
    }
    if (proxyItem.last_error || proxyItem.state === "failed") {
      return (
        <span className="text-[var(--u5-bad)]">
          {tr("运行异常：{0}", sanitizeBaseText(proxyItem.last_error || "") || tr("启动失败"))}
        </span>
      );
    }
    if (proxyHasSource) {
      if (proxyHasOnlineUpdate && proxyItem.latest_version) {
        return (
          <span className="text-[var(--u5-blue)]">
            {tr("有新版 {0}", formatVersion(proxyItem.latest_version))}
          </span>
        );
      }
      if (proxyItem.update_status === "current") {
        return <span className="text-[var(--u5-ok)]">{tr("最新")}</span>;
      }
      if (proxyItem.update_status === "no_release") {
        return <span className="text-[var(--u5-ink-3)]">{tr("还没有发布可用更新")}</span>;
      }
    }
    return null;
  };

  const showCoreRow = core !== null;
  const showUiRow = consoleUi !== null || uiItem !== undefined;
  const showProxyRow = rpkg !== null && rpkg.available !== false;
  const hasAnyVersionRow = showCoreRow || showUiRow || showProxyRow;

  const snapList = snapshots?.snapshots ?? [];
  const visibleSnaps = showAllSnapshots ? snapList : snapList.slice(0, SNAPSHOT_PREVIEW_COUNT);

  const inlineLinkCls = "text-left text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline disabled:opacity-45";
  const inlineMutedCls = "text-left text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] hover:text-[var(--u5-ink)] hover:underline disabled:opacity-45";
  const anyRowBusy = Boolean(busy || checking || rpkgInspecting || rpkgInstalling || coreProgress);

  const coreStatus = coreStatusNode();
  const coreHasLinks = Boolean(core && (core.pending || core.backup?.exists || coreHasOnlineUpdate));
  const coreNote =
    coreStatus || coreHasLinks ? (
      <>
        {coreStatus}
        {coreHasLinks && core && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1">
            {core.pending && (
              <button
                type="button"
                className={inlineLinkCls}
                disabled={anyRowBusy || coreConfirmBusy}
                onClick={() =>
                  void run("core-confirm", async () => {
                    await confirmCoreUpdate();
                    await loadAll();
                  }, tr("代理已启用"))
                }
              >
                {tr("立即启用代理")}
              </button>
            )}
            {coreHasOnlineUpdate && (
              <button
                type="button"
                className={inlineMutedCls}
                disabled={anyRowBusy}
                onClick={() => coreInputRef.current?.click()}
              >
                {tr("选择安装包更新")}
              </button>
            )}
            {core.backup?.exists && (
              <button
                type="button"
                className={inlineLinkCls}
                disabled={anyRowBusy}
                onClick={() => setCoreRollbackConfirm(true)}
              >
                {core.backup.version
                  ? tr("退回上一版（{0}）", formatVersion(core.backup.version))
                  : tr("退回上一版")}
              </button>
            )}
          </div>
        )}
      </>
    ) : undefined;

  const uiStatus = uiStatusNode();
  const uiTrialActive = Boolean(consoleUi?.trial && trialRemainingSec > 0);
  const uiNeedsTrial = Boolean(unconfirmedUiOption && !consoleUi?.trial);
  const uiCanRollback = Boolean(uiItem?.rollback_available);
  const uiHasLinks = Boolean((uiTrialActive && consoleUi?.trial?.token) || uiNeedsTrial || uiHasOnlineUpdate || uiCanRollback);
  const uiNote =
    uiStatus || uiHasLinks ? (
      <>
        {uiStatus}
        {uiHasLinks && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1">
            {uiTrialActive && consoleUi?.trial?.token && (
              <button
                type="button"
                className={inlineLinkCls}
                disabled={anyRowBusy}
                onClick={() =>
                  void run("ui-confirm", async () => {
                    await confirmConsoleUi(consoleUi.trial!.token);
                    await loadAll();
                  }, tr("新界面已确认生效"))
                }
              >
                {tr("确认正常")}
              </button>
            )}
            {(uiNeedsTrial || uiHasOnlineUpdate) && (
              <button
                type="button"
                className={inlineMutedCls}
                disabled={anyRowBusy}
                onClick={() => uiInputRef.current?.click()}
              >
                {tr("选择安装包更新")}
              </button>
            )}
            {uiCanRollback && uiItem && (
              <button
                type="button"
                className={inlineLinkCls}
                disabled={anyRowBusy}
                onClick={() => setUiRollbackConfirm(true)}
              >
                {uiItem.previous_version
                  ? tr("退回上一版（{0}）", formatVersion(uiItem.previous_version))
                  : tr("退回上一版")}
              </button>
            )}
          </div>
        )}
      </>
    ) : undefined;

  const proxyStatus = proxyStatusNode();
  const proxyHasLinks = Boolean(proxyItem?.rollback_available || proxyHasOnlineUpdate);
  const proxyNote =
    proxyStatus || proxyHasLinks ? (
      <>
        {proxyStatus}
        {proxyHasLinks && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1">
            {proxyHasOnlineUpdate && (
              <button
                type="button"
                className={inlineMutedCls}
                disabled={anyRowBusy}
                onClick={() => proxyInputRef.current?.click()}
              >
                {tr("选择安装包更新")}
              </button>
            )}
            {proxyItem?.rollback_available && (
              <button
                type="button"
                className={inlineLinkCls}
                disabled={anyRowBusy}
                onClick={() => setProxyRollbackConfirm(true)}
              >
                {proxyItem.previous_version
                  ? tr("退回上一版（{0}）", formatVersion(proxyItem.previous_version))
                  : tr("退回上一版")}
              </button>
            )}
          </div>
        )}
      </>
    ) : undefined;

  return (
    <>
      <input
        ref={coreInputRef}
        type="file"
        className="hidden"
        accept={".xz," + PACKAGE_ACCEPT}
        data-update-target="core"
        aria-label={tr("选择基座安装包")}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          void handleSelectFile("core", f);
        }}
      />
      <input
        ref={uiInputRef}
        type="file"
        className="hidden"
        accept={PACKAGE_ACCEPT + ",.xz"}
        data-update-target="ui"
        aria-label={tr("选择界面安装包")}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          void handleSelectFile("ui", f);
        }}
      />
      <input
        ref={proxyInputRef}
        type="file"
        className="hidden"
        accept={PACKAGE_ACCEPT + ",.xz"}
        data-update-target="proxy"
        aria-label={tr("选择代理插件安装包")}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          void handleSelectFile("proxy", f);
        }}
      />

      {notice}
      {pageError && <Banner tone="bad">{pageError}</Banner>}
      {onlineFetchNote && <Banner tone="ok">{onlineFetchNote}</Banner>}
      {loadError && !loading && !hasAnyVersionRow && (
        <Banner tone="bad">
          {tr("读取版本信息失败：{0}", loadError)}{" "}
          <button type="button" className="underline" onClick={() => void loadAll()}>
            {tr("重试")}
          </button>
        </Banner>
      )}

      {loading ? (
        <Section flatFrom="md" title={tr("软件更新")}>
          <Empty>{tr("正在读取版本信息…")}</Empty>
        </Section>
      ) : (
        <>
          {hasAnyVersionRow && (
            <Section
              flatFrom="md"
              title={tr("软件更新")}
              note={tr("先升级基座，再更新界面与代理插件。更新前会自动备份当前设置。")}
              actions={
                anySourceConfigured ? (
                  <Button disabled={anyRowBusy} onClick={() => void handleCheckUpdates()}>
                    {checking ? tr("检查中…") : tr("检查更新")}
                  </Button>
                ) : undefined
              }
            >
              <div className="flex flex-col">
                {showCoreRow && core && (
                  <SettingRow
                    label={
                      <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span>{tr("基座")}</span>
                        <span className="u5-mono text-[length:var(--u5-fs-sm)] font-normal text-[var(--u5-ink-3)]">
                          {formatVersion(core.version)}
                        </span>
                      </span>
                    }
                    note={coreNote}
                  >
                    {coreHasOnlineUpdate ? (
                      <Button
                        variant="primary"
                        disabled={anyRowBusy}
                        onClick={() => void handleCoreOnlineUpdate()}
                      >
                        {rpkgInspecting === "core" ? tr("准备中…") : tr("一键更新")}
                      </Button>
                    ) : (
                      <Button
                        disabled={anyRowBusy}
                        onClick={() => coreInputRef.current?.click()}
                      >
                        {rpkgInspecting === "core" ? tr("预检中…") : tr("选择安装包更新")}
                      </Button>
                    )}
                  </SettingRow>
                )}

                {showUiRow && (
                  <SettingRow
                    label={
                      <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span>{tr("界面")}</span>
                        <span className="u5-mono text-[length:var(--u5-fs-sm)] font-normal text-[var(--u5-ink-3)]">
                          {currentUiVersion}
                        </span>
                      </span>
                    }
                    note={uiNote}
                  >
                    {uiNeedsTrial && unconfirmedUiOption ? (
                      <Button
                        variant="primary"
                        disabled={anyRowBusy}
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
                    ) : uiHasOnlineUpdate && uiItem ? (
                      <Button
                        variant="primary"
                        disabled={anyRowBusy}
                        onClick={() => void handlePluginOnlineUpdate("ui", uiItem)}
                      >
                        {rpkgInspecting === "ui" ? tr("更新中…") : tr("一键更新")}
                      </Button>
                    ) : (
                      <Button
                        disabled={anyRowBusy}
                        onClick={() => uiInputRef.current?.click()}
                      >
                        {rpkgInspecting === "ui" ? tr("检查中…") : tr("选择安装包更新")}
                      </Button>
                    )}
                  </SettingRow>
                )}

                {showProxyRow && (
                  <SettingRow
                    label={
                      <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span>{tr("代理插件")}</span>
                        <span className="u5-mono text-[length:var(--u5-fs-sm)] font-normal text-[var(--u5-ink-3)]">
                          {proxyItem ? formatVersion(proxyItem.manifest.version) : tr("未安装")}
                        </span>
                      </span>
                    }
                    note={proxyNote}
                  >
                    {proxyHasOnlineUpdate && proxyItem ? (
                      <Button
                        variant="primary"
                        disabled={anyRowBusy}
                        onClick={() => void handlePluginOnlineUpdate("proxy", proxyItem)}
                      >
                        {rpkgInspecting === "proxy" ? tr("更新中…") : tr("一键更新")}
                      </Button>
                    ) : (
                      <Button
                        disabled={anyRowBusy}
                        onClick={() => proxyInputRef.current?.click()}
                      >
                        {rpkgInspecting === "proxy"
                          ? tr("检查中…")
                          : proxyItem
                            ? tr("选择安装包更新")
                            : tr("选择安装包安装")}
                      </Button>
                    )}
                  </SettingRow>
                )}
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
                  disabled={anyRowBusy}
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
                      <Button disabled={anyRowBusy} onClick={() => void handleOpenRestore(s)}>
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
        preview={corePreview}
        currentVersion={core?.version || ""}
        currentPackageSha={core?.package_sha256}
        busy={Boolean(coreProgress)}
        onConfirm={() => void handleApplyCore()}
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
              coreProgress.currentVersion || core?.version || "",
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
        open={Boolean(rpkgPending)}
        target={rpkgPending?.target ?? "proxy"}
        report={rpkgPending?.report ?? null}
        currentVersion={
          rpkgPending?.target === "ui"
            ? consoleUi?.active?.version || uiItem?.manifest.version
            : proxyItem?.manifest.version
        }
        busy={rpkgInstalling}
        onConfirm={() => void handleConfirmInstallRpkg()}
        onCancel={() => setRpkgPending(null)}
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
        onStart={(password) => void handleStartUiTrial(password)}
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
          void run(
            "ui-rollback",
            async () => {
              await rollbackRpkg(uiItem.id);
              // The base asks for a fresh trial of the restored bytes; start it here like after an update,
              // otherwise a refresh lands on the rescue page.
              const nextUi = await loadAll();
              const opt = nextUi?.options?.find((o) => o.id === uiItem.id && o.compatible && !o.confirmed);
              if (opt) {
                await beginUiTrial({ id: opt.id, name: opt.name, version: opt.version, needsPassword: opt.needs_password });
              }
            },
            tr("界面已退回上一版"),
          );
        }}
        onCancel={() => setUiRollbackConfirm(false)}
      />

      <ConfirmDialog
        open={proxyRollbackConfirm}
        danger
        title={tr("退回上一版代理插件？")}
        description={tr(
          "将把代理插件退回至上一版本（{0}）。退回期间代理会短暂重启，普通上网不断。",
          proxyItem?.previous_version ? formatVersion(proxyItem.previous_version) : tr("上一版"),
        )}
        confirmLabel={tr("确认退回")}
        busy={busy === "proxy-rollback"}
        onConfirm={() => {
          if (!proxyItem) return;
          setProxyRollbackConfirm(false);
          void run(
            "proxy-rollback",
            async () => {
              await rollbackRpkg(proxyItem.id);
              await loadAll();
            },
            tr("代理插件已退回上一版"),
          );
        }}
        onCancel={() => setProxyRollbackConfirm(false)}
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
        description={tr("救援页用于在界面出问题或打不开时修复系统（如重装界面、退回上一版或恢复设置备份）。仅当前浏览器生效，不影响网络和其他设备。")}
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
