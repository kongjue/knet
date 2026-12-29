import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tr } from "../../../i18n/index.ts";
import type { ApRadioNode, DeviceKind } from "../../../types/network";
import { HardwareGlyph } from "../../../components/HardwareGlyph";
import { CloseButton } from "../../../components/ui/Primitives";
import { CapsuleSeg, OutlineSeg, fmtCompactRate } from "../../../components/v5/ConsolePrimitives";
import { ConfirmDialog } from "../../../components/v5/primitives/ModalPrimitives";
import { IconCheck, IconSearch } from "../../../components/v5/KubaiIcons";
import { wifiSignalTextClass } from "../../../lib/signalTone";
import { errText, zte } from "../../../engine/zteApi";
import { useDeferPageUpdate, keepPageFor } from "../../../engine/pageUpdate";
import { telemetryStore } from "../../../store/telemetryStore";
import { bandText } from "../../overview/OverviewClientsSection";
import { Banner } from "../../zte/ui";
import { icons, traffic, type DeviceInfo, type EnrichedClient } from "../deviceInfo";
import {
  formatLastSeen,
  isUnnamedDevice,
  resolveAutoKind,
  resolveLocationClue,
  suggestDeviceName,
  validateDeviceAlias,
} from "./namingRules";

type NamingScope = "unnamed" | "all";

interface RowDraft {
  alias?: string;
  icon?: string;
}

interface DeviceNamingModalProps {
  open: boolean;
  clients: EnrichedClient[];
  apNodes: ApRadioNode[];
  compact: boolean;
  updateIcon: (mac: string, icon: string, opts?: { refresh?: boolean }) => Promise<void>;
  refreshDeviceInfo: () => Promise<DeviceInfo[]>;
  onClose: () => void;
}

function macKey(mac: string): string {
  return mac.trim().toLowerCase();
}

function origAliasOf(c: EnrichedClient): string {
  return (c.alias ?? "").trim();
}

function origIconOf(c: EnrichedClient): string {
  return (c.info?.icon ?? "").trim().toLowerCase();
}

function liveRateText(c: EnrichedClient): string | undefined {
  if (!c.online) return undefined;
  const rx = typeof c.rxMbps === "number" && Number.isFinite(c.rxMbps) ? c.rxMbps : 0;
  const tx = typeof c.txMbps === "number" && Number.isFinite(c.txMbps) ? c.txMbps : 0;
  if (rx + tx >= 0.005) {
    return `↓ ${fmtCompactRate(rx)}  ↑ ${fmtCompactRate(tx)}`;
  }
  const day =
    (typeof c.totalRxGb === "number" && Number.isFinite(c.totalRxGb) ? c.totalRxGb : 0) +
    (typeof c.totalTxGb === "number" && Number.isFinite(c.totalTxGb) ? c.totalTxGb : 0);
  if (day >= 0.001) {
    return tr("今日 {0}", traffic(day));
  }
  return undefined;
}

function ipSortValue(ip: string): number {
  const parts = ip.split(".");
  if (parts.length !== 4) return Number.MAX_SAFE_INTEGER;
  return parts.reduce((acc, p) => acc * 256 + (Number(p) || 0), 0);
}

export function DeviceNamingModal({
  open,
  clients,
  apNodes,
  compact,
  updateIcon,
  refreshDeviceInfo,
  onClose,
}: DeviceNamingModalProps) {
  const [scope, setScope] = useState<NamingScope>("unnamed");
  const [query, setQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [savedMacs, setSavedMacs] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [summary, setSummary] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Keep devices that were initially unnamed visible while the panel stays open,
  // so rows do not vanish abruptly the moment a user saves them.
  const [sessionUnnamed, setSessionUnnamed] = useState<Set<string>>(() => new Set());
  const dialogRef = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);

  useDeferPageUpdate(open);

  useEffect(() => {
    if (!open) return;
    setScope("unnamed");
    setQuery("");
    setDrafts({});
    setRowErrors({});
    setSavedMacs({});
    setSummary(null);
    setProgress(null);
    setConfirmDiscard(false);
    setSessionUnnamed(new Set(clients.filter(isUnnamedDevice).map((c) => macKey(c.mac))));
    // Focus dialog container cleanly on open
    requestAnimationFrame(() => {
      dialogRef.current?.focus();
    });
    // Only reset when transitioning from closed to open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Stable order: online first, then IP/MAC so live telemetry never makes rows jump while typing.
  const orderedClients = useMemo(() => {
    return [...clients].sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      const ipDiff = ipSortValue(a.ip) - ipSortValue(b.ip);
      if (ipDiff !== 0) return ipDiff;
      return a.mac.localeCompare(b.mac);
    });
  }, [clients]);

  const unnamedCount = useMemo(() => clients.filter(isUnnamedDevice).length, [clients]);

  const getDraftAlias = useCallback(
    (c: EnrichedClient): string => {
      const d = drafts[macKey(c.mac)];
      return d?.alias !== undefined ? d.alias : origAliasOf(c);
    },
    [drafts],
  );

  const getDraftIcon = useCallback(
    (c: EnrichedClient): string => {
      const d = drafts[macKey(c.mac)];
      return d?.icon !== undefined ? d.icon : origIconOf(c);
    },
    [drafts],
  );

  const dirtyItems = useMemo(() => {
    const items: Array<{
      client: EnrichedClient;
      key: string;
      nextAlias: string;
      nextIcon: string;
      aliasChanged: boolean;
      iconChanged: boolean;
      validationError?: string;
    }> = [];
    for (const c of orderedClients) {
      const key = macKey(c.mac);
      const d = drafts[key];
      if (!d) continue;
      const rawAlias = d.alias !== undefined ? d.alias : origAliasOf(c);
      const nextAlias = rawAlias.trim();
      const nextIcon = (d.icon !== undefined ? d.icon : origIconOf(c)).trim().toLowerCase();
      const aliasChanged = nextAlias !== origAliasOf(c);
      const iconChanged = nextIcon !== origIconOf(c);
      if (!aliasChanged && !iconChanged) continue;
      const validationError = aliasChanged ? validateDeviceAlias(rawAlias) : undefined;
      items.push({ client: c, key, nextAlias, nextIcon, aliasChanged, iconChanged, validationError });
    }
    return items;
  }, [orderedClients, drafts]);

  const dirtyByMac = useMemo(() => new Map(dirtyItems.map((it) => [it.key, it])), [dirtyItems]);
  const dirtyCount = dirtyItems.length;
  const invalidCount = useMemo(() => dirtyItems.filter((it) => Boolean(it.validationError)).length, [dirtyItems]);

  // Duplicate effective display-name detection (warn only, never block save)
  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of clients) {
      const key = macKey(c.mac);
      const d = drafts[key];
      const eff = (d?.alias !== undefined ? d.alias.trim() : origAliasOf(c)) || c.name.trim();
      const norm = eff.toLowerCase();
      if (!norm) continue;
      counts.set(norm, (counts.get(norm) ?? 0) + 1);
    }
    const dups = new Set<string>();
    for (const [name, count] of counts) {
      if (count > 1) dups.add(name);
    }
    return dups;
  }, [clients, drafts]);

  const visibleClients = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orderedClients.filter((c) => {
      const key = macKey(c.mac);
      if (scope === "unnamed") {
        const keep = isUnnamedDevice(c) || sessionUnnamed.has(key) || dirtyByMac.has(key) || Boolean(rowErrors[key]);
        if (!keep) return false;
      }
      if (!q) return true;
      const loc = resolveLocationClue(c, apNodes) ?? "";
      const draftAlias = drafts[key]?.alias ?? "";
      const hay = `${c.alias || ""} ${draftAlias} ${c.name} ${c.hostname} ${c.ip} ${c.mac} ${c.vendor ?? ""} ${c.model} ${c.hostName ?? ""} ${loc}`.toLowerCase();
      return hay.includes(q);
    });
  }, [orderedClients, scope, query, sessionUnnamed, dirtyByMac, rowErrors, apNodes, drafts]);

  const requestClose = useCallback(() => {
    if (savingRef.current) return;
    if (dirtyCount > 0) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }, [dirtyCount, onClose]);

  useEffect(() => {
    if (!open || confirmDiscard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, confirmDiscard, requestClose]);

  const setAliasDraft = (c: EnrichedClient, value: string) => {
    const key = macKey(c.mac);
    setDrafts((prev) => ({ ...prev, [key]: { ...prev[key], alias: value } }));
    setRowErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSavedMacs((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSummary(null);
  };

  const setIconDraft = (c: EnrichedClient, value: string) => {
    const key = macKey(c.mac);
    setDrafts((prev) => ({ ...prev, [key]: { ...prev[key], icon: value } }));
    setRowErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSavedMacs((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSummary(null);
  };

  const handleBatchSave = async () => {
    if (savingRef.current || dirtyItems.length === 0 || invalidCount > 0) return;
    savingRef.current = true;
    setSaving(true);
    setSummary(null);
    const snapshot = [...dirtyItems];
    setProgress({ done: 0, total: snapshot.length });

    const nextErrors: Record<string, string> = {};
    const succeeded: Array<{
      key: string;
      aliasCommitted: boolean;
      iconCommitted: boolean;
      expectedAlias: string;
      expectedIcon: string;
      hadError: boolean;
    }> = [];

    try {
      await keepPageFor((async () => {
        for (let i = 0; i < snapshot.length; i++) {
          const item = snapshot[i];
          let aliasOk = !item.aliasChanged;
          let iconOk = !item.iconChanged;
          let errMsg = "";

          if (item.aliasChanged) {
            try {
              await zte<DeviceInfo>("devices/" + encodeURIComponent(item.client.mac), "PATCH", {
                alias: item.nextAlias,
              });
              aliasOk = true;
            } catch (err) {
              errMsg = errText(err);
            }
          }

          if (item.iconChanged) {
            try {
              await updateIcon(item.client.mac, item.nextIcon, { refresh: false });
              iconOk = true;
            } catch (err) {
              const iconErr = errText(err);
              errMsg = errMsg ? `${errMsg}；${iconErr}` : iconErr;
            }
          }

          if (errMsg) nextErrors[item.key] = errMsg;
          succeeded.push({
            key: item.key,
            aliasCommitted: item.aliasChanged && aliasOk,
            iconCommitted: item.iconChanged && iconOk,
            expectedAlias: item.nextAlias,
            expectedIcon: item.nextIcon,
            hadError: Boolean(errMsg),
          });
          setProgress({ done: i + 1, total: snapshot.length });
        }

        const anyCommitted = succeeded.some((s) => s.aliasCommitted || s.iconCommitted);
        let verifiedCount = 0;
        let failedCount = 0;
        const verifiedMacs: Record<string, boolean> = {};
        const clearedFields = new Map<string, { alias: boolean; icon: boolean }>();

        if (anyCommitted) {
          let readbackMap: Map<string, DeviceInfo> | null = null;
          try {
            const devices = await refreshDeviceInfo();
            readbackMap = new Map(devices.map((d) => [macKey(d.mac), d]));
          } catch {
            readbackMap = null;
          }
          await telemetryStore.refreshNow();

          for (const rec of succeeded) {
            const serverDev = readbackMap?.get(rec.key);
            let aliasVerified = !rec.aliasCommitted;
            let iconVerified = !rec.iconCommitted;

            if (readbackMap) {
              if (rec.aliasCommitted) {
                aliasVerified = serverDev != null && (serverDev.alias ?? "").trim() === rec.expectedAlias;
              }
              if (rec.iconCommitted) {
                iconVerified = serverDev != null && (serverDev.icon ?? "").trim().toLowerCase() === rec.expectedIcon;
              }
            } else {
              // Readback request itself failed; do not claim verified
              aliasVerified = false;
              iconVerified = false;
            }

            if ((rec.aliasCommitted && !aliasVerified) || (rec.iconCommitted && !iconVerified)) {
              const verifyErr = readbackMap
                ? tr("读回核对未生效，修改已保留")
                : tr("读回核对失败，请刷新确认");
              nextErrors[rec.key] = nextErrors[rec.key] ? `${nextErrors[rec.key]}；${verifyErr}` : verifyErr;
            }

            const clearAlias = rec.aliasCommitted && aliasVerified;
            const clearIcon = rec.iconCommitted && iconVerified;
            if (clearAlias || clearIcon) {
              clearedFields.set(rec.key, { alias: clearAlias, icon: clearIcon });
            }

            if (!rec.hadError && aliasVerified && iconVerified) {
              verifiedCount++;
              verifiedMacs[rec.key] = true;
            } else {
              failedCount++;
            }
          }
        } else {
          failedCount = succeeded.length;
        }

        // Clear only verified fields; failed rows keep their inputs untouched.
        setDrafts((prev) => {
          const next: Record<string, RowDraft> = { ...prev };
          for (const [key, cleared] of clearedFields) {
            const cur = next[key];
            if (!cur) continue;
            const updated: RowDraft = { ...cur };
            if (cleared.alias) delete updated.alias;
            if (cleared.icon) delete updated.icon;
            if (updated.alias === undefined && updated.icon === undefined) {
              delete next[key];
            } else {
              next[key] = updated;
            }
          }
          return next;
        });

        setRowErrors(nextErrors);
        setSavedMacs((prev) => ({ ...prev, ...verifiedMacs }));

        if (failedCount === 0 && verifiedCount > 0) {
          setSummary({ tone: "ok", text: tr("已保存并核对 {0} 台设备的修改", verifiedCount) });
        } else if (verifiedCount > 0 && failedCount > 0) {
          setSummary({
            tone: "warn",
            text: tr("已保存 {0} 台，{1} 台失败，失败项已保留输入", verifiedCount, failedCount),
          });
        } else if (failedCount > 0) {
          setSummary({
            tone: "bad",
            text: tr("{0} 台设备保存失败，修改已保留，请检查后重试", failedCount),
          });
        }
      })());
    } finally {
      savingRef.current = false;
      setSaving(false);
      setProgress(null);
    }
  };

  if (!open) return null;

  const iconOptions = Object.entries(icons);

  const renderRow = (c: EnrichedClient) => {
    const key = macKey(c.mac);
    const displayName = c.alias || c.name;
    const draftAlias = getDraftAlias(c);
    const draftIcon = getDraftIcon(c);
    const dirty = dirtyByMac.get(key);
    const validationErr = dirty?.validationError ?? (draftAlias.trim() !== origAliasOf(c) ? validateDeviceAlias(draftAlias) : undefined);
    const submitErr = rowErrors[key];
    const isSaved = Boolean(savedMacs[key]) && !dirty && !submitErr;

    const effectiveTrimmed = draftAlias.trim();
    const isDuplicate =
      effectiveTrimmed.length > 0 &&
      duplicateNames.has(effectiveTrimmed.toLowerCase()) &&
      (Boolean(dirty?.aliasChanged) || Boolean(c.alias));

    const suggestion = suggestDeviceName(c);
    const showSuggestion =
      Boolean(suggestion) &&
      suggestion!.toLowerCase() !== effectiveTrimmed.toLowerCase() &&
      suggestion!.toLowerCase() !== displayName.trim().toLowerCase();

    const previewKind: DeviceKind = draftIcon
      ? (icons[draftIcon]?.[1] ?? c.kind)
      : origIconOf(c)
        ? resolveAutoKind(c)
        : c.kind;

    const location = resolveLocationClue(c, apNodes);
    const band = bandText(c);
    const rate = liveRateText(c);
    const lastSeen = !c.online ? formatLastSeen(c.info?.last_seen) : undefined;

    const clues = (
      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
        {c.ip && <span className="u5-mono text-[var(--u5-blue)]">{c.ip}</span>}
        {c.vendor && (
          <span className="max-w-[180px] truncate">
            {c.vendor === "随机 MAC 设备" ? tr("随机 MAC 设备") : c.vendor}
          </span>
        )}
        {location && (
          <span className={c.hostName ? "font-medium text-[var(--u5-ink-2)]" : ""}>{location}</span>
        )}
        {c.band === "wired" ? (
          <span>
            {typeof c.linkSpeedMbps === "number" && c.linkSpeedMbps > 0
              ? tr("有线 {0}", c.linkSpeedMbps >= 1000 ? `${c.linkSpeedMbps / 1000}GbE` : `${c.linkSpeedMbps}M`)
              : tr("有线")}
          </span>
        ) : (
          (band || (typeof c.signalDbm === "number" && c.signalDbm < 0)) && (
            <span className="u5-mono inline-flex items-center gap-1">
              {band && <span>{band}</span>}
              {typeof c.signalDbm === "number" && c.signalDbm < 0 && (
                <span className={`font-medium ${wifiSignalTextClass(c.signalDbm)}`}>{c.signalDbm} dBm</span>
              )}
            </span>
          )
        )}
        {rate && <span className="u5-mono text-[var(--u5-ink-2)]">{rate}</span>}
        {lastSeen && <span>{tr("最近在线 {0}", lastSeen)}</span>}
      </div>
    );

    const statusBadges = (
      <>
        <span
          className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
            c.online ? "bg-[var(--u5-ok)]" : "bg-[var(--u5-border-strong)]"
          }`}
          title={c.online ? tr("在线") : tr("离线")}
        />
        {!c.online && (
          <span className="u5-badge bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]">{tr("离线")}</span>
        )}
        {dirty && (
          <span className="u5-badge bg-[var(--u5-selected)] text-[var(--u5-blue)]">{tr("已改")}</span>
        )}
        {isSaved && (
          <span className="u5-badge bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]">
            <IconCheck size={11} />
            {tr("已保存")}
          </span>
        )}
      </>
    );

    const controls = (
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={draftAlias}
            disabled={saving}
            onChange={(e) => setAliasDraft(c, e.target.value)}
            placeholder={c.alias || c.name || tr("输入设备名称")}
            aria-label={tr("设备名称 {0}", displayName)}
            className={`u5-input min-w-0 flex-1 ${compact ? "!text-[16px]" : ""} ${
              validationErr || submitErr ? "!border-[var(--u5-bad)]" : ""
            }`}
          />
          <select
            aria-label={tr("设备图标 {0}", displayName)}
            value={draftIcon}
            disabled={saving}
            onChange={(e) => setIconDraft(c, e.target.value)}
            className={`u5-input shrink-0 ${compact ? "!w-[122px] !text-[15px]" : "!w-[124px] lg:!w-[132px]"}`}
          >
            <option value="">{tr("自动识别")}</option>
            {iconOptions.map(([id, [label]]) => (
              <option key={id} value={id}>
                {tr(label)}
              </option>
            ))}
          </select>
        </div>

        {(showSuggestion || validationErr || submitErr || isDuplicate) && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {showSuggestion && suggestion && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setAliasDraft(c, suggestion)}
                className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--u5-selected)] px-2.5 py-0.5 text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-blue)] transition hover:brightness-95 active:scale-[0.98] disabled:opacity-50"
              >
                <span className="truncate">{tr("建议：{0}", suggestion)}</span>
              </button>
            )}
            {validationErr && (
              <span role="alert" className="text-[length:var(--u5-fs-xs)] text-[var(--u5-bad)]">
                {validationErr}
              </span>
            )}
            {!validationErr && submitErr && (
              <span role="alert" className="text-[length:var(--u5-fs-xs)] text-[var(--u5-bad)]">
                {submitErr}
              </span>
            )}
            {!validationErr && isDuplicate && (
              <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-warn)]">
                {tr("与另一台设备重名，仍可保存")}
              </span>
            )}
          </div>
        )}
      </div>
    );

    if (compact) {
      return (
        <div
          key={c.id}
          data-device-mac={key}
          className={`u5-m-card flex shrink-0 flex-col gap-2.5 p-3.5 ${
            submitErr || validationErr ? "!border-[color-mix(in_srgb,var(--u5-bad)_45%,transparent)]" : ""
          }`}
        >
          <div className="flex items-start gap-2.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)] ${
                c.online ? "" : "opacity-60"
              }`}
            >
              <HardwareGlyph kind={previewKind} model={`${c.model} ${c.name} ${draftAlias || c.alias || ""}`} size="sm" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[length:var(--u5-fs-md)] font-medium text-[var(--u5-ink)]">
                <span className={`truncate ${c.online ? "" : "text-[var(--u5-ink-3)]"}`}>{displayName}</span>
                {statusBadges}
              </div>
              {clues}
            </div>
          </div>
          {controls}
        </div>
      );
    }

    return (
      <div
        key={c.id}
        data-device-mac={key}
        className={`flex items-start gap-4 px-5 py-3 transition-colors ${
          dirty ? "bg-[color-mix(in_srgb,var(--u5-selected)_35%,transparent)]" : "hover:bg-[var(--u5-hover)]"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)] ${
              c.online ? "" : "opacity-60"
            }`}
          >
            <HardwareGlyph kind={previewKind} model={`${c.model} ${c.name} ${draftAlias || c.alias || ""}`} size="sm" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5 text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">
              <span className={`truncate ${c.online ? "" : "text-[var(--u5-ink-3)]"}`}>{displayName}</span>
              {statusBadges}
            </div>
            {clues}
          </div>
        </div>
        <div className="w-[330px] shrink-0 lg:w-[420px]">{controls}</div>
      </div>
    );
  };

  const footerStatus = saving && progress ? (
    <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
      {tr("正在保存 ({0}/{1})…", progress.done, progress.total)}
    </span>
  ) : invalidCount > 0 ? (
    <span role="alert" className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-bad)]">
      {tr("{0} 项名称不符合要求", invalidCount)}
    </span>
  ) : dirtyCount > 0 ? (
    <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-blue)]">
      {tr("已修改 {0} 台设备", dirtyCount)}
    </span>
  ) : (
    <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
      {tr("仅提交有改动的设备")}
    </span>
  );

  const saveLabel = saving
    ? tr("保存中…")
    : dirtyCount > 0
      ? tr("保存修改 ({0})", dirtyCount)
      : tr("保存修改");

  const emptyState = (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <div className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink-2)]">
        {query.trim()
          ? tr("没有找到匹配的设备")
          : scope === "unnamed"
            ? tr("所有设备都已经起好名字了")
            : tr("暂无设备")}
      </div>
      {!query.trim() && scope === "unnamed" && clients.length > 0 && (
        <button
          type="button"
          onClick={() => setScope("all")}
          className="u5-btn u5-btn-secondary mt-1"
        >
          {tr("查看全部 {0} 台设备", clients.length)}
        </button>
      )}
    </div>
  );

  return (
    <>
      {compact ? (
        <div
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={tr("整理设备名称")}
          className="fixed inset-0 z-[var(--u5-z-modal)] flex h-dvh w-full flex-col bg-[var(--u5-m-bg)] focus:outline-none focus-visible:!outline-none"
        >
          <header className="flex shrink-0 flex-col gap-2.5 border-b border-[var(--u5-hairline)] bg-[var(--u5-surface)] px-4 pt-3 pb-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">
                  {tr("整理设备名称")}
                </h2>
                <p className="mt-0.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                  {tr("一次改好名称和图标，点建议名可快速填入")}
                </p>
              </div>
              <CloseButton onClick={requestClose} disabled={saving} />
            </div>

            <OutlineSeg<NamingScope>
              ariaLabel={tr("设备范围")}
              value={scope}
              onChange={setScope}
              options={[
                { id: "unnamed", label: tr("未命名 ({0})", unnamedCount) },
                { id: "all", label: tr("全部 ({0})", clients.length) },
              ]}
            />

            <div className="u5-search u5-search-raised">
              <IconSearch size={14} className="shrink-0" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tr("搜索名称、IP、厂商或主机")}
              />
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
            <div className="flex flex-col gap-2.5">
              {summary && <Banner tone={summary.tone}>{summary.text}</Banner>}
              {visibleClients.length === 0 ? emptyState : visibleClients.map(renderRow)}
            </div>
          </div>

          <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--u5-hairline)] bg-[var(--u5-surface)] px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
            <div className="min-w-0 truncate">{footerStatus}</div>
            <div className="flex shrink-0 items-center gap-2">
              <button type="button" disabled={saving} onClick={requestClose} className="u5-btn u5-btn-secondary">
                {tr("关闭")}
              </button>
              <button
                type="button"
                disabled={saving || dirtyCount === 0 || invalidCount > 0}
                onClick={() => void handleBatchSave()}
                className="u5-btn u5-btn-primary"
              >
                {saveLabel}
              </button>
            </div>
          </footer>
        </div>
      ) : (
        <div
          className="u5-modal-backdrop"
          onClick={requestClose}
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={tr("整理设备名称")}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88dvh] w-full max-w-[1040px] flex-col overflow-hidden rounded-[var(--u5-r-modal)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)] shadow-[var(--u5-shadow-modal)] focus:outline-none focus-visible:!outline-none"
          >
            <header className="flex shrink-0 flex-col gap-3 border-b border-[var(--u5-hairline)] px-5 pt-4 pb-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">
                    {tr("整理设备名称")}
                  </h2>
                  <p className="mt-0.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                    {tr("一次改好名称和图标，点建议名可快速填入，保存时只提交有改动的设备")}
                  </p>
                </div>
                <CloseButton onClick={requestClose} disabled={saving} />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <CapsuleSeg<NamingScope>
                    ariaLabel={tr("设备范围")}
                    value={scope}
                    onChange={setScope}
                    options={[
                      { id: "unnamed", label: tr("未命名 {0}", unnamedCount) },
                      { id: "all", label: tr("全部 {0}", clients.length) },
                    ]}
                  />
                  <div className="u5-search w-[240px]">
                    <IconSearch size={13.5} />
                    <input
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={tr("搜索名称、IP、厂商或主机")}
                    />
                  </div>
                </div>
                <div className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                  {tr("共显示 {0} 台", visibleClients.length)}
                </div>
              </div>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {summary && (
                <div className="px-5 pt-3">
                  <Banner tone={summary.tone}>{summary.text}</Banner>
                </div>
              )}
              {visibleClients.length === 0 ? (
                emptyState
              ) : (
                <div className="divide-y divide-[var(--u5-hairline)]">
                  {visibleClients.map(renderRow)}
                </div>
              )}
            </div>

            <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--u5-hairline)] bg-[var(--u5-surface)] px-5 py-3">
              <div className="min-w-0 truncate">{footerStatus}</div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" disabled={saving} onClick={requestClose} className="u5-btn u5-btn-secondary">
                  {tr("关闭")}
                </button>
                <button
                  type="button"
                  disabled={saving || dirtyCount === 0 || invalidCount > 0}
                  onClick={() => void handleBatchSave()}
                  className="u5-btn u5-btn-primary"
                >
                  {saveLabel}
                </button>
              </div>
            </footer>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDiscard}
        title={tr("放弃未保存的修改？")}
        description={tr("还有 {0} 台设备的修改尚未保存，关闭后这些修改会丢失。", dirtyCount)}
        confirmLabel={tr("放弃并关闭")}
        cancelLabel={tr("继续编辑")}
        danger
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />
    </>
  );
}
