import { useState } from "react";
import { tr } from "../../../i18n";
import { fmtBytesShort } from "../../../engine/zteApi";
import { Button } from "../../../components/ui/Primitives";
import { CenteredModal, ConfirmDialog, ModalHeader } from "../../../components/v5/ConsolePrimitives";
import { Banner } from "../../zte/ui";
import {
  formatVersion,
  sanitizeBaseText,
  type ConfigSnapshot,
  type CoreUpdatePreview,
  type PreflightCheck,
  type RpkgInspectReport,
  type SnapshotPreviewResult,
  type SystemRollbackPlan,
} from "./api";

export type CoreApplyPhase =
  | "applying"
  | "reconnecting"
  | "pending_confirm"
  | "success"
  | "rolled_back"
  | "relogin"
  | "timeout"
  | "error";

export interface CoreApplyProgressState {
  mode: "update" | "rollback";
  phase: CoreApplyPhase;
  targetVersion?: string;
  currentVersion?: string;
  detail?: string;
  elapsedSec: number;
}

function signatureLabel(status?: string, signed?: boolean): { text: string; tone: "ok" | "warn" } {
  if (status === "verified" || signed) {
    return { text: tr("签名已验证"), tone: "ok" };
  }
  if (status === "signed_unverified") {
    return { text: tr("已签名（未校验公钥）"), tone: "warn" };
  }
  return { text: tr("未签名（本地上传）"), tone: "warn" };
}

function FactRow({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "ok" | "warn" | "bad" }) {
  const color = tone ? `var(--u5-${tone})` : "var(--u5-ink)";
  return (
    <div className="flex items-start justify-between gap-4 border-t border-[var(--u5-hairline)] py-2.5 first:border-t-0">
      <span className="shrink-0 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{label}</span>
      <span className="min-w-0 text-right text-[length:var(--u5-fs-sm)] font-medium [overflow-wrap:anywhere]" style={{ color }}>
        {value}
      </span>
    </div>
  );
}

function checkDotColor(status: string): string {
  switch (status) {
    case "ok":
      return "var(--u5-ok)";
    case "warn":
      return "var(--u5-warn)";
    case "blocked":
      return "var(--u5-bad)";
    default:
      return "var(--u5-ink-3)";
  }
}

function PreflightChecksView({ checks }: { checks?: PreflightCheck[] }) {
  if (!checks || checks.length === 0) return null;
  const allOk = checks.every((c) => c.status === "ok");
  if (allOk) {
    return (
      <div className="flex items-center gap-2 rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-subtle)] px-3.5 py-2.5 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ok)]">
        <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--u5-ok)]" />
        <span>{tr("检查通过")}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-subtle)] px-3.5 py-2.5 text-[length:var(--u5-fs-sm)]">
      {checks.map((c) => {
        const hasSpace = typeof c.have_bytes === "number" || typeof c.need_bytes === "number";
        const textCls =
          c.status === "blocked"
            ? "font-medium text-[var(--u5-bad)]"
            : c.status === "warn"
              ? "text-[var(--u5-warn)]"
              : "text-[var(--u5-ink-2)]";
        return (
          <div key={c.id} className="flex items-start gap-2.5">
            <span
              className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full"
              style={{ background: checkDotColor(c.status) }}
            />
            <div className="min-w-0 flex-1">
              <div className={`leading-relaxed [overflow-wrap:anywhere] ${textCls}`}>{sanitizeBaseText(c.message)}</div>
              {hasSpace && (
                <div className="u5-mono mt-0.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                  {tr("可用 {0} / 需要 {1}", fmtBytesShort(c.have_bytes), fmtBytesShort(c.need_bytes))}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Pre-check confirmation modal before applying a base (.xz) update. */
export function CorePreviewModal({
  open,
  preview,
  currentVersion,
  currentPackageSha,
  stagedNotice,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  preview: CoreUpdatePreview | null;
  currentVersion: string;
  currentPackageSha?: string;
  stagedNotice?: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open || !preview) return null;
  const sig = signatureLabel(preview.signature_state, preview.signed);
  const samePkg = Boolean(currentPackageSha && preview.package_sha256 && currentPackageSha.toLowerCase() === preview.package_sha256.toLowerCase());
  const nextVer = preview.version ? formatVersion(preview.version) : tr("未标注版本");
  const versionDiff = `${formatVersion(currentVersion)} → ${nextVer}`;
  const blocked = Boolean(preview.checks?.some((c) => c.status === "blocked"));

  return (
    <CenteredModal open={open} onClose={onCancel} maxWidth={480} dismissible={!busy}>
      <ModalHeader title={tr("确认系统更新")} subtitle={versionDiff} onClose={onCancel} />
      <div className="flex flex-col gap-3.5 px-5 pb-5">
        {samePkg && <Banner tone="warn">{tr("这个安装包与当前正在运行的版本完全一致。")}</Banner>}
        {stagedNotice && <Banner tone="ok">{stagedNotice}</Banner>}

        <div className="rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-subtle)] px-3.5 py-1">
          <FactRow label={tr("版本变化")} value={<span className="u5-mono">{versionDiff}</span>} />
          <FactRow
            label={tr("安装包体积")}
            value={<span className="u5-mono">{tr("包 {0}，程序 {1}", fmtBytesShort(preview.package_size), fmtBytesShort(preview.binary_size))}</span>}
          />
          <FactRow label={tr("签名状态")} value={sig.text} tone={sig.tone} />
          {!preview.checks?.length && (
            <FactRow
              label={tr("更新后剩余空间")}
              value={
                <span className="u5-mono">
                  {fmtBytesShort(preview.plugin_free_after_bytes)}
                  {preview.plugin_floor_bytes > 0 ? tr("（安全底线 {0}）", fmtBytesShort(preview.plugin_floor_bytes)) : ""}
                </span>
              }
              tone="ok"
            />
          )}
        </div>

        <PreflightChecksView checks={preview.checks} />

        {preview.notes && (
          <div className="rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)] px-3.5 py-2.5 text-[length:var(--u5-fs-sm)] leading-relaxed whitespace-pre-line text-[var(--u5-ink-2)]">
            {sanitizeBaseText(preview.notes)}
          </div>
        )}

        {blocked ? (
          <Banner tone="bad">{tr("预检未通过，已禁止继续更新。请先处理上面的阻止项。")}</Banner>
        ) : (
          <Banner tone="warn">
            {tr("更新期间后台会重启，代理会停约 1 分钟，网络不断。更新前会自动备份当前设置。")}
          </Banner>
        )}

        <div className="mt-1 flex items-center justify-end gap-2">
          <Button disabled={busy} onClick={onCancel}>{tr("取消")}</Button>
          <Button variant="primary" disabled={busy || blocked} onClick={onConfirm}>
            {busy ? tr("正在启动更新…") : tr("开始更新")}
          </Button>
        </div>
      </div>
    </CenteredModal>
  );
}

/** Progress and auto-reconnect modal during base update or rollback. */
export function CoreProgressModal({
  state,
  confirmBusy,
  onConfirmStable,
  onRetryReconnect,
  onClose,
}: {
  state: CoreApplyProgressState | null;
  confirmBusy: boolean;
  onConfirmStable: () => void;
  onRetryReconnect: () => void;
  onClose: () => void;
}) {
  if (!state) return null;
  const inProgress = state.phase === "applying" || state.phase === "reconnecting";
  const isRollback = state.mode === "rollback";
  const title = isRollback ? tr("正在退回上一版基座") : tr("正在更新基座");
  const doneTitle =
    state.phase === "pending_confirm"
      ? tr("新版本正常")
      : state.phase === "success"
        ? isRollback
          ? tr("已退回上一版基座")
          : tr("基座更新完成")
        : state.phase === "rolled_back"
          ? tr("新版本未通过检查，已自动退回")
          : state.phase === "relogin"
            ? tr("后台已重启，请重新登录")
            : state.phase === "timeout"
              ? tr("重连等待超时")
              : state.phase === "error"
                ? tr("更新未完成")
                : title;

  const steps: Array<{ key: string; label: string; done: boolean; active: boolean }> = [
    {
      key: "applying",
      label: isRollback ? tr("恢复上一版基座程序") : tr("写入新版本安装包"),
      done: state.phase !== "applying" && state.phase !== "error",
      active: state.phase === "applying",
    },
    {
      key: "reconnecting",
      label: tr("等待后台重启并自动重连"),
      done: ["pending_confirm", "success", "rolled_back", "relogin"].includes(state.phase),
      active: state.phase === "reconnecting",
    },
  ];

  return (
    <CenteredModal open onClose={onClose} maxWidth={460} dismissible={!inProgress}>
      <ModalHeader
        title={doneTitle}
        subtitle={
          state.targetVersion
            ? state.currentVersion && state.currentVersion !== state.targetVersion
              ? `${formatVersion(state.currentVersion)} → ${formatVersion(state.targetVersion)}`
              : formatVersion(state.targetVersion)
            : undefined
        }
        onClose={inProgress ? () => {} : onClose}
      />
      <div className="flex flex-col gap-3.5 px-5 pb-5">
        <div className="flex flex-col gap-2 rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-subtle)] px-3.5 py-3">
          {steps.map((s) => (
            <div key={s.key} className="flex items-center gap-2.5 text-[length:var(--u5-fs-sm)]">
              <span
                className="inline-block h-2 w-2 shrink-0 rounded-full"
                style={{
                  background: s.done
                    ? "var(--u5-ok)"
                    : s.active
                      ? "var(--u5-blue)"
                      : "var(--u5-border-strong)",
                }}
              />
              <span className={s.active ? "font-medium text-[var(--u5-ink)]" : s.done ? "text-[var(--u5-ink-2)]" : "text-[var(--u5-ink-3)]"}>
                {s.label}
              </span>
            </div>
          ))}
        </div>

        {inProgress && (
          <p role="status" className="text-[length:var(--u5-fs-sm)] leading-relaxed text-[var(--u5-ink-2)]">
            {state.phase === "reconnecting"
              ? tr("后台正在重启，代理会停约 1 分钟，网络不断。页面会自动重连（已等待 {0} 秒），请不要关闭浏览器。", state.elapsedSec)
              : tr("正在处理，请稍候，不要关闭页面…")}
          </p>
        )}

        {state.phase === "pending_confirm" && (
          <Banner tone="ok">
            {tr("新版本 {0} 已连上。点下方按钮可立即启用代理；不点也会在约半分钟后自动启用。", formatVersion(state.currentVersion))}
          </Banner>
        )}

        {state.phase === "success" && (
          <Banner tone="ok">
            {state.detail || tr("后台已恢复连接，当前运行 {0}。", formatVersion(state.currentVersion))}
          </Banner>
        )}

        {state.phase === "rolled_back" && (
          <Banner tone="bad">
            {tr(
              "新版本启动检查未通过，系统已自动退回至 {0}。原因：{1}",
              formatVersion(state.currentVersion),
              sanitizeBaseText(state.detail || "") || tr("启动自检失败"),
            )}
          </Banner>
        )}

        {state.phase === "relogin" && (
          <Banner tone="warn">{tr("后台已经重新上线，但登录状态已失效。请刷新页面重新登录查看更新结果。")}</Banner>
        )}

        {state.phase === "timeout" && (
          <Banner tone="warn">{tr("等待时间较长，后台可能仍在启动。您可以立即重试连接，或稍后刷新页面。")}</Banner>
        )}

        {state.phase === "error" && (
          <Banner tone="bad">{sanitizeBaseText(state.detail || "") || tr("更新请求失败，当前版本未受影响。")}</Banner>
        )}

        {!inProgress && (
          <div className="mt-1 flex items-center justify-end gap-2">
            {state.phase === "timeout" && (
              <Button variant="primary" onClick={onRetryReconnect}>{tr("重试连接")}</Button>
            )}
            {state.phase === "relogin" && (
              <Button variant="primary" onClick={() => window.location.reload()}>{tr("刷新页面")}</Button>
            )}
            {state.phase === "pending_confirm" && (
              <Button variant="primary" disabled={confirmBusy} onClick={onConfirmStable}>
                {confirmBusy ? tr("启用中…") : tr("立即启用代理")}
              </Button>
            )}
            <Button variant={state.phase === "success" ? "primary" : "secondary"} onClick={onClose}>
              {tr("完成")}
            </Button>
          </div>
        )}
      </div>
    </CenteredModal>
  );
}

/** Pre-check confirmation modal for UI or Proxy .kpkg/.rpkg installation. */
export function RpkgPreviewModal({
  open,
  target,
  report,
  currentVersion,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  target: "ui" | "proxy";
  report: RpkgInspectReport | null;
  currentVersion?: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open || !report) return null;
  const sig = signatureLabel(report.signature_status, report.signature_status === "verified");
  const publisher = sanitizeBaseText(report.publisher || report.manifest.publisher || report.manifest.author || tr("未署名"));
  const pkgTitle = sanitizeBaseText(report.manifest.name || report.manifest.id);
  const diskBytes = report.estimated_disk_bytes || report.expanded_bytes;
  const fromLabel = currentVersion ? formatVersion(currentVersion) : tr("未安装");
  const toLabel = formatVersion(report.manifest.version);
  const title = target === "ui" ? tr("确认安装界面包") : currentVersion ? tr("确认更新代理插件") : tr("确认安装代理插件");
  const blocked = Boolean(report.checks?.some((c) => c.status === "blocked"));

  return (
    <CenteredModal open={open} onClose={onCancel} maxWidth={480} dismissible={!busy}>
      <ModalHeader title={title} subtitle={pkgTitle} onClose={onCancel} />
      <div className="flex flex-col gap-3.5 px-5 pb-5">
        <div className="rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-subtle)] px-3.5 py-1">
          <FactRow label={tr("名称")} value={`${pkgTitle} (${report.manifest.id})`} />
          <FactRow label={tr("版本变化")} value={<span className="u5-mono">{fromLabel} → {toLabel}</span>} />
          <FactRow label={tr("发布者")} value={`${publisher} · ${sig.text}`} tone={sig.tone} />
          <FactRow
            label={tr("占用空间")}
            value={<span className="u5-mono">{tr("安装包 {0}，解压后约 {1}", fmtBytesShort(report.package_bytes), fmtBytesShort(diskBytes))}</span>}
          />
        </div>

        <PreflightChecksView checks={report.checks} />

        {!!report.warnings?.length && (
          <Banner tone="warn">{report.warnings.map(sanitizeBaseText).join(tr("；"))}</Banner>
        )}

        {blocked ? (
          <Banner tone="bad">{tr("预检未通过，已禁止继续安装。请先处理上面的阻止项。")}</Banner>
        ) : (
          <p className="text-[length:var(--u5-fs-sm)] leading-relaxed text-[var(--u5-ink-2)]">
            {target === "ui"
              ? tr("安装后会自动进入新界面试用，确认正常即切换生效；新版打不开时，会自动回到上一版。")
              : tr("安装或更新期间代理会短暂重启，普通上网不断。更新前会自动备份当前设置。")}
          </p>
        )}

        <div className="mt-1 flex items-center justify-end gap-2">
          <Button disabled={busy} onClick={onCancel}>{tr("取消")}</Button>
          <Button variant="primary" disabled={busy || blocked} onClick={onConfirm}>
            {busy ? tr("正在安装…") : tr("确认安装")}
          </Button>
        </div>
      </div>
    </CenteredModal>
  );
}

/** Modal for console UI trial: prompts password only when `needsPassword` is true, or shows active trial ready to reload. */
export function UiTrialModal({
  open,
  packageName,
  version,
  needsPassword,
  busy,
  error,
  started,
  remainingSec,
  onStart,
  onClose,
}: {
  open: boolean;
  packageName: string;
  version?: string;
  needsPassword: boolean;
  busy: boolean;
  error: string;
  started: boolean;
  remainingSec: number;
  onStart: (password?: string) => void;
  onClose: () => void;
}) {
  const [password, setPassword] = useState("");
  if (!open) return null;

  return (
    <CenteredModal open={open} onClose={onClose} maxWidth={440} dismissible={!busy}>
      <ModalHeader
        title={started ? tr("已进入新界面试用") : tr("试用新界面")}
        subtitle={[sanitizeBaseText(packageName), version ? formatVersion(version) : ""].filter(Boolean).join(" · ")}
        onClose={onClose}
      />
      <div className="flex flex-col gap-3.5 px-5 pb-5">
        {started ? (
          <>
            <Banner tone="ok">
              {tr("新界面试用已开始（还剩 {0} 秒）。新版打不开时，会自动回到上一版。", Math.max(0, remainingSec))}
            </Banner>
            <p className="text-[length:var(--u5-fs-sm)] leading-relaxed text-[var(--u5-ink-2)]">
              {tr("刷新页面即可打开新界面。新界面正常打开后会自动确认并设为默认，仅当前浏览器先试用，不影响其他设备。")}
            </p>
            <div className="mt-1 flex items-center justify-end gap-2">
              <Button onClick={onClose}>{tr("稍后刷新")}</Button>
              <Button variant="primary" onClick={() => window.location.reload()}>{tr("立即刷新体验")}</Button>
            </div>
          </>
        ) : needsPassword ? (
          <form
            className="flex flex-col gap-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (password) onStart(password);
            }}
          >
            <p className="text-[length:var(--u5-fs-sm)] leading-relaxed text-[var(--u5-ink-2)]">
              {tr("首次启用、更换发布者或未签名的界面包需要核对面板密码。新版打不开时，会自动回到上一版。")}
            </p>
            <label className="flex flex-col gap-1.5">
              <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">{tr("面板密码")}</span>
              <input
                className="u5-input"
                type="password"
                autoComplete="current-password"
                placeholder={tr("登录这个面板的密码，不是路由器后台密码")}
                value={password}
                disabled={busy}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            {error && <Banner tone="bad">{sanitizeBaseText(error)}</Banner>}
            <div className="mt-1 flex items-center justify-end gap-2">
              <Button disabled={busy} onClick={onClose}>{tr("取消")}</Button>
              <Button type="submit" variant="primary" disabled={busy || !password}>
                {busy ? tr("验证中…") : tr("开始试用")}
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-3.5">
            <p className="text-[length:var(--u5-fs-sm)] leading-relaxed text-[var(--u5-ink-2)]">
              {tr("新版打不开时，会自动回到上一版。")}
            </p>
            {error && <Banner tone="bad">{sanitizeBaseText(error)}</Banner>}
            <div className="mt-1 flex items-center justify-end gap-2">
              <Button disabled={busy} onClick={onClose}>{tr("取消")}</Button>
              <Button variant="primary" disabled={busy} onClick={() => onStart(undefined)}>
                {busy ? tr("准备中…") : tr("开始试用")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </CenteredModal>
  );
}

/** Double-confirmation dialog before restoring a settings snapshot. */
export function SnapshotRestoreDialog({
  snapshot,
  preview,
  loading,
  error,
  busy,
  onConfirm,
  onCancel,
}: {
  snapshot: ConfigSnapshot | null;
  preview: SnapshotPreviewResult | null;
  loading: boolean;
  error: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!snapshot) return null;
  return (
    <ConfirmDialog
      open
      danger
      maxWidth={460}
      title={tr("恢复这份设置备份？")}
      confirmLabel={busy ? tr("正在恢复…") : tr("确认恢复")}
      busy={busy || loading || Boolean(error)}
      onConfirm={onConfirm}
      onCancel={onCancel}
      description={tr("会恢复面板的 DNS、去广告规则、设备别名与管控策略、网络唤醒和 IPv6 规则等设置。不会改变基座或插件版本，也不会断开宽带。")}
    >
      {loading && <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在比对备份内容…")}</p>}
      {error && <Banner tone="bad">{sanitizeBaseText(error)}</Banner>}
      {!loading && !error && preview && (
        <div className="rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-subtle)] px-3.5 py-2.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          {preview.changes.length > 0 ? (
            <>
              <div className="mb-1.5 font-medium text-[var(--u5-ink)]">{tr("本次恢复会影响以下项目：")}</div>
              <ul className="flex list-disc flex-col gap-1 pl-4">
                {preview.changes.map((c, idx) => (
                  <li key={idx} className="[overflow-wrap:anywhere]">{sanitizeBaseText(c)}</li>
                ))}
              </ul>
            </>
          ) : (
            <span>{tr("这份备份与当前设置没有明显差异。")}</span>
          )}
        </div>
      )}
    </ConfirmDialog>
  );
}

/** Unified trusted rollback confirmation dialog computed from actual update transaction & backups. */
export function SystemRollbackDialog({
  open,
  plan,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  plan: SystemRollbackPlan | null;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open || !plan?.available) return null;
  const targets: string[] = [];
  if (plan.components?.includes("console_ui")) {
    targets.push(
      plan.ui_target_version
        ? tr("界面恢复至 {0}", formatVersion(plan.ui_target_version))
        : tr("界面恢复至上一版"),
    );
  }
  if (plan.components?.includes("base")) {
    targets.push(
      plan.base_target_version
        ? tr("基座恢复至 {0}", formatVersion(plan.base_target_version))
        : tr("基座恢复至上一版"),
    );
  }
  const desc = plan.requires_restart
    ? plan.restart_notice || tr("恢复期间后台会重启，代理会停约 1 分钟，普通上网不断。")
    : tr("恢复后将进入上一版界面试用确认，无需重启后台，普通上网与代理不断。");

  return (
    <ConfirmDialog
      open={open}
      danger
      maxWidth={460}
      title={tr("恢复上一版系统？")}
      description={desc}
      confirmLabel={busy ? tr("正在恢复…") : tr("确认恢复上一版")}
      busy={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <div className="rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-subtle)] px-3.5 py-2 text-[length:var(--u5-fs-sm)]">
        <FactRow label={tr("恢复范围")} value={targets.join(tr("，"))} />
        {plan.reason && <FactRow label={tr("恢复依据")} value={sanitizeBaseText(plan.reason)} />}
        <FactRow
          label={tr("断连影响")}
          value={plan.requires_restart ? tr("后台重启约 1 分钟（普通上网不断）") : tr("无需重启，不断连")}
          tone={plan.requires_restart ? "warn" : "ok"}
        />
      </div>
    </ConfirmDialog>
  );
}

/** Shared pre-check confirmation modal for installing or updating a local plugin package on the Plugins page. */
export function PluginPackagePreviewModal({
  open,
  report,
  kind,
  currentVersion,
  storage,
  usbAvailable,
  onChangeStorage,
  busy,
  rechecking,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  report: RpkgInspectReport | null;
  kind: "proxy_plugin" | "plugin";
  currentVersion?: string;
  storage: "internal" | "usb";
  usbAvailable: boolean;
  onChangeStorage?: (next: "internal" | "usb") => void;
  busy: boolean;
  rechecking?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open || !report) return null;
  const sig = signatureLabel(report.signature_status, report.signature_status === "verified");
  const publisher = sanitizeBaseText(report.publisher || report.manifest.publisher || report.manifest.author || tr("未署名"));
  const pkgTitle = sanitizeBaseText(report.manifest.name || report.manifest.id);
  const diskBytes = report.estimated_disk_bytes || report.expanded_bytes;
  const isUpdate = Boolean(currentVersion);
  const fromLabel = currentVersion ? formatVersion(currentVersion) : tr("未安装");
  const toLabel = formatVersion(report.manifest.version);
  const kindLabel =
    kind === "proxy_plugin"
      ? tr("代理插件")
      : report.manifest.kind === "page"
        ? tr("页面插件")
        : report.manifest.kind === "runtime"
          ? tr("公共组件")
          : tr("服务插件");
  const title = isUpdate ? tr("确认更新插件") : tr("确认安装插件");
  const blocked = Boolean(report.checks?.some((c) => c.status === "blocked"));

  return (
    <CenteredModal open={open} onClose={onCancel} maxWidth={490} dismissible={!busy && !rechecking}>
      <ModalHeader title={title} subtitle={`${pkgTitle} · ${kindLabel}`} onClose={onCancel} />
      <div className="flex flex-col gap-3.5 px-5 pb-5">
        <div className="rounded-[var(--u5-r-sm)] border border-[var(--u5-hairline)] bg-[var(--u5-subtle)] px-3.5 py-1">
          <FactRow label={tr("插件名称")} value={`${pkgTitle} (${report.manifest.id})`} />
          <FactRow label={tr("插件类型")} value={kindLabel} />
          <FactRow label={tr("版本变化")} value={<span className="u5-mono">{fromLabel} → {toLabel}</span>} />
          <FactRow label={tr("发布者")} value={`${publisher} · ${sig.text}`} tone={sig.tone} />
          <FactRow
            label={tr("架构与体积")}
            value={
              <span className="u5-mono">
                {`${report.manifest.arch || "any"} · ${tr("包 {0}，解压约 {1}", fmtBytesShort(report.package_bytes), fmtBytesShort(diskBytes))}`}
              </span>
            }
          />
          {usbAvailable && onChangeStorage && (
            <FactRow
              label={tr("安装位置")}
              value={
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy || rechecking}
                    onClick={() => onChangeStorage("internal")}
                    className={`rounded px-2 py-0.5 text-[length:var(--u5-fs-xs)] font-medium ${
                      storage === "internal"
                        ? "bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]"
                        : "text-[var(--u5-ink-3)] hover:text-[var(--u5-ink)]"
                    }`}
                  >
                    {tr("路由器闪存")}
                  </button>
                  <button
                    type="button"
                    disabled={busy || rechecking}
                    onClick={() => onChangeStorage("usb")}
                    className={`rounded px-2 py-0.5 text-[length:var(--u5-fs-xs)] font-medium ${
                      storage === "usb"
                        ? "bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]"
                        : "text-[var(--u5-ink-3)] hover:text-[var(--u5-ink)]"
                    }`}
                  >
                    {tr("外接 U 盘")}
                  </button>
                </div>
              }
            />
          )}
        </div>

        <PreflightChecksView checks={report.checks} />

        {!!report.warnings?.length && (
          <Banner tone="warn">{report.warnings.map(sanitizeBaseText).join(tr("；"))}</Banner>
        )}

        {blocked ? (
          <Banner tone="bad">{tr("预检未通过，已禁止继续安装。请先处理上面的阻止项。")}</Banner>
        ) : (
          <p className="text-[length:var(--u5-fs-sm)] leading-relaxed text-[var(--u5-ink-2)]">
            {kind === "proxy_plugin"
              ? tr("更新期间代理会短暂重启，普通上网不断，原有配置与订阅保留。更新前会自动备份当前设置。")
              : tr("安装前会自动备份当前设置。请确认插件来源可信后再继续。")}
          </p>
        )}

        <div className="mt-1 flex items-center justify-end gap-2">
          <Button disabled={busy || rechecking} onClick={onCancel}>{tr("取消")}</Button>
          <Button variant="primary" disabled={busy || rechecking || blocked} onClick={onConfirm}>
            {busy ? (isUpdate ? tr("正在更新…") : tr("正在安装…")) : isUpdate ? tr("确认更新") : tr("确认安装")}
          </Button>
        </div>
      </div>
    </CenteredModal>
  );
}
