import { tr } from "../../../i18n";
import { emitUnauthorized } from "../../../lib/http";
import {
  RESCUE_UI_PATH,
  confirmConsoleUi,
  getConsoleUi,
  readConsoleUiMeta,
  trialConsoleUi,
  type ConsoleUiActive,
  type ConsoleUiFallback,
  type ConsoleUiOption,
  type ConsoleUiState,
  type ConsoleUiTrial,
} from "../../../engine/consoleUi";
import { ZteError, errText, fmtBytesShort, zte, zteMessage } from "../../../engine/zteApi";
import { PROXY_PLUGIN_ID } from "../../proxy/api";
import { isPackageName } from "../../plugins/packageName";

export {
  RESCUE_UI_PATH,
  confirmConsoleUi,
  getConsoleUi,
  readConsoleUiMeta,
  trialConsoleUi,
  type ConsoleUiActive,
  type ConsoleUiFallback,
  type ConsoleUiOption,
  type ConsoleUiState,
  type ConsoleUiTrial,
};

/** Hard compressed upload ceiling enforced by internal/server/selfupdate.go. */
export const MAX_CORE_PACKAGE_BYTES = 5 * 1024 * 1024;
/** Internal flash upload ceiling enforced by internal/rpkg/manifest.go. */
export const MAX_RPKG_INTERNAL_BYTES = 32 * 1024 * 1024;
/** USB storage upload ceiling enforced by internal/rpkghost/types.go. */
export const MAX_RPKG_USB_BYTES = 128 * 1024 * 1024;

/** Upstream official release URL; never surfaced as a HomeLab update source. */
const OFFICIAL_UPSTREAM_HOST_RE = /github\.com\/miohalationm\/zteplus\b/i;
const BASE_BRAND_RE = /zteplus/gi;

/** Replace backend-returned internal daemon name with user-facing "基座" without extra CJK spacing. */
export function sanitizeBaseText(text: string): string {
  if (!text) return "";
  const label = tr("基座");
  const replaced = text.replace(BASE_BRAND_RE, label);
  if (label === "基座") {
    return replaced
      .replace(/基座[ \t]+(?=[\u4e00-\u9fff])/g, "基座")
      .replace(/(?<=[\u4e00-\u9fff])[ \t]+基座/g, "基座");
  }
  return replaced;
}

/** Pre-install check item matching internal/rpkg/check.go and internal/app/preflight.go. */
export interface PreflightCheck {
  id: string;
  status: "ok" | "warn" | "blocked" | "unknown" | string;
  message: string;
  have_bytes?: number;
  need_bytes?: number;
}

export interface UpdateState {
  pending: boolean;
  previous_sha256?: string;
  previous_version?: string;
  previous_product_version?: string;
  target_sha256?: string;
  target_version?: string;
  target_product_version?: string;
  applied_at?: string;
  boot_attempts: number;
  confirmed_at?: string;
  last_rollback_reason: string;
}

export interface UpdateBackupInfo {
  path?: string;
  exists: boolean;
  size: number;
  sha256?: string;
  version?: string;
  product_version?: string;
  product_build?: string;
  mod_time?: string;
}

export interface UpdateCheck {
  current_version: string;
  current_product_version?: string;
  current_build?: string;
  manifest_url: string;
  latest_version: string;
  latest_product_version?: string;
  latest_build?: string;
  published_at?: string;
  notes?: string;
  url?: string;
  sha256?: string;
  size?: number;
  signature?: string;
  has_update: boolean;
  comparison: number;
  notify_only?: boolean;
  checked_at: string;
}

export interface CoreUpdateStatus {
  version: string;
  build: string;
  product_version?: string;
  product_build?: string;
  package_path: string;
  package_exists: boolean;
  package_sha256?: string;
  package_size: number;
  backup?: UpdateBackupInfo;
  state: UpdateState;
  pending: boolean;
  check_state?:
    | "unchecked"
    | "no_release"
    | "up_to_date"
    | "update_available"
    | "source_unreachable"
    | "disabled"
    | "no_source"
    | "no_key"
    | string;
  check_message?: string;
  last_check_error?: string;
  last_check?: UpdateCheck;
  manifest_url: string;
  default_manifest_url: string;
  online_enabled: boolean;
  auto_check: boolean;
  reclaimable_bytes: number;
}

export interface CoreUpdatePreview {
  source: string;
  confirm: string;
  expires_at: string;
  version?: string;
  product_version?: string;
  product_build?: string;
  build?: string;
  published_at?: string;
  notes?: string;
  package_sha256: string;
  package_size: number;
  binary_sha256: string;
  binary_size: number;
  signed: boolean;
  signature_state: string;
  manifest_url?: string;
  plugin_free_bytes: number;
  plugin_free_after_bytes: number;
  plugin_floor_bytes: number;
  current_package_sha256?: string;
  current_package_size?: number;
  checks?: PreflightCheck[];
}

export interface CoreUpdateProgress {
  active: boolean;
  op_id?: string;
  phase?: "manifest" | "downloading" | "verifying" | "done" | "canceled" | "error" | string;
  source?: string;
  file_name?: string;
  downloaded_bytes: number;
  total_bytes: number;
  speed_bps?: number;
  stalled_sec?: number;
  started_at?: number;
  error?: string;
}

export interface CoreUpdateResult {
  ok: boolean;
  pending: boolean;
  restart?: boolean;
  freed_bytes?: number;
  state: UpdateState;
}

export interface RpkgManifest {
  id: string;
  name: string;
  version: string;
  revision?: number;
  min_host_version?: string;
  description?: string;
  author?: string;
  publisher?: string;
  arch?: string;
  kind?: string;
  console?: { contract_major: number; min_minor: number };
  provides?: Array<{ capability: string; adapter?: string }>;
  web_ui?: { static_dir?: string; mount?: string; title?: string };
}

export interface RpkgItem {
  id: string;
  manifest: RpkgManifest;
  signature_status?: string;
  publisher?: string;
  package_sha256?: string;
  storage_location?: string;
  state: string;
  running: boolean;
  autostart: boolean;
  last_error?: string;
  market_repo?: string;
  auto_update?: boolean;
  update_status?: string;
  latest_version?: string;
  disk_bytes?: number;
  prev_bytes?: number;
  rollback_available?: boolean;
  previous_version?: string;
  installed_at?: string;
}

export interface RpkgInventory {
  items: RpkgItem[] | null;
  available: boolean;
  reason?: string;
  quarantined?: number;
}

export interface RpkgInspectReport {
  manifest: RpkgManifest;
  files?: Array<{ path: string; size: number }>;
  package_bytes: number;
  expanded_bytes: number;
  estimated_disk_bytes?: number;
  package_sha256: string;
  signature_status: "verified" | "signed_unverified" | "unsigned" | string;
  publisher?: string;
  warnings?: string[];
  checks?: PreflightCheck[];
}

export interface ConfigSnapshot {
  id: string;
  name: string;
  note?: string;
  source: "manual" | "ai" | "auto" | string;
  reason?: "before_update" | "before_plugin" | "before_console" | string;
  pinned: boolean;
  created_at: string;
  size_bytes: number;
  version?: string;
  devices?: number;
  lists?: number;
  rules?: number;
  wol?: number;
  ipv6_rules?: number;
}

export interface SnapshotListResult {
  snapshots: ConfigSnapshot[];
  count?: number;
  max_count?: number;
  total_bytes?: number;
  max_bytes?: number;
  has_baseline?: boolean;
}

export interface SnapshotPreviewResult {
  snapshot: ConfigSnapshot;
  changes: string[];
  valid: boolean;
}

export interface SnapshotRestoreResult {
  snapshot: ConfigSnapshot;
  changes: string[];
  warnings?: string[];
  restored: boolean;
  restarted: boolean;
}

export interface MarketReleaseAsset {
  id: number;
  name: string;
  size: number;
  arch_match?: boolean;
  fits_storage?: boolean;
}

export interface MarketRelease {
  tag_name: string;
  assets?: MarketReleaseAsset[];
}

export type RpkgPackageKind = "ui" | "proxy" | "other";

export function isNotFoundError(err: unknown): boolean {
  return err instanceof ZteError && (err.status === 404 || err.status === 501);
}

/**
 * True only when our own update source is configured for the base daemon.
 * Upstream official manifests (notify_only or upstream repo URL) are ignored.
 */
export function hasCoreUpdateSource(status: CoreUpdateStatus | null): boolean {
  if (!status || !status.online_enabled) return false;
  if (status.check_state === "no_source" || status.check_state === "no_key") return false;
  if (status.last_check?.notify_only) return false;
  const configured = (status.manifest_url || "").trim();
  const effective = configured || (status.default_manifest_url || "").trim();
  if (!effective) return false;
  if (OFFICIAL_UPSTREAM_HOST_RE.test(effective)) return false;
  if (status.last_check?.manifest_url && OFFICIAL_UPSTREAM_HOST_RE.test(status.last_check.manifest_url)) {
    return false;
  }
  return true;
}

/** True only when a plugin is linked to an online update source repository. */
export function hasPluginUpdateSource(item?: RpkgItem | null): boolean {
  return Boolean(item?.market_repo && item.market_repo.trim() !== "");
}

export function isProxyManifest(m?: RpkgManifest, id?: string): boolean {
  const pkgId = m?.id || id || "";
  if (pkgId === PROXY_PLUGIN_ID) return true;
  return Boolean(m?.provides?.some((p) => p.capability === "proxy"));
}

export function isUiManifest(m?: RpkgManifest): boolean {
  return m?.kind === "page" && Boolean(m?.console);
}

export function classifyRpkgReport(rep: RpkgInspectReport): RpkgPackageKind {
  if (isUiManifest(rep.manifest)) return "ui";
  if (isProxyManifest(rep.manifest, rep.manifest.id)) return "proxy";
  return "other";
}

export function findProxyPlugin(items: RpkgItem[]): RpkgItem | undefined {
  return (
    items.find((x) => x.id === PROXY_PLUGIN_ID) ??
    items.find((x) => isProxyManifest(x.manifest, x.id))
  );
}

export function findUiPlugin(items: RpkgItem[], consoleUi: ConsoleUiState | null): RpkgItem | undefined {
  const meta = readConsoleUiMeta();
  const preferredId = consoleUi?.trial?.id || consoleUi?.active?.id || consoleUi?.options?.[0]?.id || meta?.id;
  if (preferredId) {
    const exact = items.find((x) => x.id === preferredId);
    if (exact) return exact;
  }
  return items.find((x) => isUiManifest(x.manifest));
}

export function formatVersion(v?: string): string {
  const s = (v ?? "").trim();
  if (!s) return "—";
  return s.startsWith("v") || s.startsWith("V") ? s : `v${s}`;
}

export function errorCodeOf(err: unknown): string {
  if (!(err instanceof ZteError) || !err.data || typeof err.data !== "object") return "";
  const code = (err.data as { error?: unknown }).error;
  return typeof code === "string" ? code : "";
}

export function isPreSnapshotFailed(err: unknown): boolean {
  return err instanceof ZteError && err.status === 409 && errorCodeOf(err) === "pre_snapshot_failed";
}

export function snapshotDisplayName(s: ConfigSnapshot): string {
  switch (s.reason) {
    case "before_update":
      return tr("更新基座前备份");
    case "before_plugin":
      return tr("更新插件前备份");
    case "before_console":
      return tr("切换界面前备份");
    default:
      return sanitizeBaseText(s.name || "");
  }
}

/** Upload multipart FormData through window.fetch so the bridge attaches X-CSRF-Token automatically. */
async function zteUpload<T>(path: string, formData: FormData, timeoutMs = 120_000, signal?: AbortSignal): Promise<T> {
  const composed =
    signal && typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function"
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : signal ?? AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    res = await fetch("/api/v1/" + path, {
      method: "POST",
      body: formData,
      cache: "no-store",
      credentials: "same-origin",
      signal: composed,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ZteError(0, tr("上传中断或无法连接路由器"));
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* handled below */
  }
  if (!res.ok) {
    const code = data && typeof data === "object" ? (data as { error?: unknown }).error : "";
    if (res.status === 401 && code !== "invalid_credentials") emitUnauthorized();
    throw new ZteError(res.status, sanitizeBaseText(zteMessage(data) || `HTTP ${res.status}`), data);
  }
  if (data === null) throw new ZteError(res.status, tr("路由器返回了无法识别的内容"));
  return data as T;
}

type Versioned = Record<string, unknown>;

/** Bases since 0.8.0 also report a product version. It is the one people see. */
function shownVersions<T extends object | undefined>(value: T, ...fields: ("version" | "previous_version" | "target_version")[]): T {
  if (!value) return value;
  const out = { ...value } as Versioned;
  for (const field of fields) {
    const product = out[field.replace("version", "product_version")];
    if (product) out[field] = product;
  }
  return out as T;
}

export const latestCoreVersion = (check?: UpdateCheck) => check?.latest_product_version || check?.latest_version;

export async function getCoreUpdateStatus(signal?: AbortSignal): Promise<CoreUpdateStatus | null> {
  try {
    const status = shownVersions(await zte<CoreUpdateStatus>("system/update", "GET", undefined, signal), "version");
    return {
      ...status,
      backup: shownVersions(status.backup, "version"),
      state: shownVersions(status.state, "previous_version", "target_version"),
    };
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
  }
}

export function checkCoreUpdate(signal?: AbortSignal): Promise<UpdateCheck> {
  return zte<UpdateCheck>("system/update/check", "POST", {}, signal ?? AbortSignal.timeout(30_000));
}

export async function previewCoreUpload(file: File, signal?: AbortSignal): Promise<CoreUpdatePreview> {
  const form = new FormData();
  form.append("package", file, file.name);
  return shownVersions(await zteUpload<CoreUpdatePreview>("system/update/preview", form, 120_000, signal), "version");
}

export async function previewCoreFetch(check: UpdateCheck, opId: string, signal?: AbortSignal): Promise<CoreUpdatePreview> {
  return shownVersions(await zte<CoreUpdatePreview>(
    "system/update/preview",
    "POST",
    {
      action: "fetch",
      op_id: opId,
      manifest_url: check.manifest_url || undefined,
      url: check.url || undefined,
      sha256: check.sha256 || undefined,
      signature: check.signature || undefined,
      version: check.latest_version || undefined,
      build: check.latest_build || undefined,
      published_at: check.published_at || undefined,
      notes: check.notes || undefined,
    },
    signal ?? AbortSignal.timeout(300_000),
  ), "version");
}

export function getCoreUpdateProgress(signal?: AbortSignal): Promise<CoreUpdateProgress> {
  return zte<CoreUpdateProgress>("system/update/progress", "GET", undefined, signal);
}

export function applyCoreUpdate(confirm: string, skipSnapshot = false, signal?: AbortSignal): Promise<CoreUpdateResult> {
  const qs = skipSnapshot ? "?snapshot=skip" : "";
  return zte<CoreUpdateResult>(`system/update/apply${qs}`, "POST", { confirm }, signal ?? AbortSignal.timeout(60_000));
}

export function confirmCoreUpdate(signal?: AbortSignal): Promise<CoreUpdateResult> {
  return zte<CoreUpdateResult>("system/update/confirm", "POST", {}, signal);
}

export function rollbackCoreUpdate(reason?: string, signal?: AbortSignal): Promise<CoreUpdateResult> {
  return zte<CoreUpdateResult>(
    "system/update/rollback",
    "POST",
    reason ? { reason } : {},
    signal ?? AbortSignal.timeout(60_000),
  );
}

export async function getRpkgInventory(signal?: AbortSignal): Promise<RpkgInventory | null> {
  try {
    return await zte<RpkgInventory>("rpkg", "GET", undefined, signal);
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
  }
}

export function checkPluginUpdates(signal?: AbortSignal): Promise<{ checked: number; available: number; failed: number }> {
  return zte("rpkg/check-updates", "POST", {}, signal ?? AbortSignal.timeout(35_000));
}

/** Reserved online update flow for plugins linked to our own update repository. */
export async function updatePluginFromMarket(repo: string, skipSnapshot = false, signal?: AbortSignal): Promise<void> {
  const release = await zte<MarketRelease>("rpkg/market", "POST", { repo }, signal ?? AbortSignal.timeout(30_000));
  const pkg = (release.assets ?? []).find(
    (a) => isPackageName(a.name) && a.arch_match !== false && a.fits_storage !== false,
  );
  if (!pkg) {
    throw new Error(tr("更新源里没有适配当前设备的安装包"));
  }
  const qs = skipSnapshot ? "?snapshot=skip" : "";
  await zte(
    `rpkg/market${qs}`,
    "POST",
    { repo, package: pkg.id, key: 0, install: true },
    signal ?? AbortSignal.timeout(300_000),
  );
}

export function inspectRpkgFile(file: File, storage?: string, signal?: AbortSignal): Promise<RpkgInspectReport> {
  const form = new FormData();
  form.append("package", file, file.name);
  const qs = storage === "usb" ? "?storage=usb" : "";
  return zteUpload<RpkgInspectReport>(`rpkg/inspect${qs}`, form, 120_000, signal);
}

export function installRpkgFile(
  file: File,
  storage?: string,
  skipSnapshot = false,
  signal?: AbortSignal,
): Promise<RpkgItem> {
  const form = new FormData();
  form.append("package", file, file.name);
  const params = new URLSearchParams();
  if (storage === "usb") params.set("storage", "usb");
  if (skipSnapshot) params.set("snapshot", "skip");
  const qs = params.toString() ? `?${params.toString()}` : "";
  return zteUpload<RpkgItem>(`rpkg/install${qs}`, form, 180_000, signal);
}

export function rollbackRpkg(id: string, signal?: AbortSignal): Promise<RpkgItem> {
  return zte<RpkgItem>(`rpkg/${encodeURIComponent(id)}/rollback`, "POST", undefined, signal ?? AbortSignal.timeout(60_000));
}

/** Human-friendly message for trialConsoleUi() errors (keeps wrong password inline). */
export function formatTrialError(err: unknown): string {
  if (err instanceof ZteError) {
    const code = errorCodeOf(err);
    if (err.status === 401 && code === "invalid_credentials") {
      return tr("面板密码不对，请重试（不是路由器后台密码）");
    }
    if (err.status === 429) {
      return tr("密码输错次数过多，请稍后再试");
    }
    if (err.status === 409 && code === "starting") {
      return tr("基座正在启动，请稍后再试");
    }
  }
  return sanitizeBaseText(errText(err));
}

export async function getSnapshots(signal?: AbortSignal): Promise<SnapshotListResult | null> {
  try {
    return await zte<SnapshotListResult>("system/snapshots", "GET", undefined, signal);
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
  }
}

export function createSnapshot(name?: string, source: "manual" | "auto" = "manual", signal?: AbortSignal): Promise<ConfigSnapshot> {
  return zte<ConfigSnapshot>("system/snapshots", "POST", { ...(name ? { name } : {}), source }, signal);
}

export function previewSnapshot(id: string, signal?: AbortSignal): Promise<SnapshotPreviewResult> {
  return zte<SnapshotPreviewResult>(`system/snapshots/${encodeURIComponent(id)}/preview`, "POST", {}, signal);
}

export function restoreSnapshot(id: string, signal?: AbortSignal): Promise<SnapshotRestoreResult> {
  return zte<SnapshotRestoreResult>(`system/snapshots/${encodeURIComponent(id)}/restore`, "POST", {}, signal ?? AbortSignal.timeout(60_000));
}

/** Validate local file selection before sending bytes to the router. */
export function validateLocalFile(target: "core" | "ui" | "proxy", file: File, usbInstalled = false): string | null {
  const lower = file.name.toLowerCase();
  if (file.size <= 0) {
    return tr("所选文件是空的，请重新选择安装包。");
  }
  if (target === "core") {
    if (isPackageName(lower)) {
      return tr("这是界面或插件安装包，不能用来更新基座。请到“界面”或“代理插件”行上传，基座安装包应为 .xz 格式。");
    }
    if (!lower.endsWith(".xz")) {
      return tr("文件格式不对：基座安装包应为 .xz 文件。");
    }
    if (file.size > MAX_CORE_PACKAGE_BYTES) {
      return tr("基座安装包超过 5 MB 限制（当前 {0}），请确认选对了文件。", fmtBytesShort(file.size));
    }
    return null;
  }
  if (lower.endsWith(".xz")) {
    return tr("这是基座安装包（.xz），不能在这里安装。请到“基座”行上传。");
  }
  if (!isPackageName(lower)) {
    return target === "ui"
      ? tr("文件格式不对：界面需要 .kpkg 安装包（也支持 .rpkg）。")
      : tr("文件格式不对：代理插件需要 .kpkg 安装包（也支持 .rpkg）。");
  }
  const limit = usbInstalled ? MAX_RPKG_USB_BYTES : MAX_RPKG_INTERNAL_BYTES;
  if (file.size > limit) {
    return tr("安装包超过大小限制（上限 {0}，当前 {1}）。", fmtBytesShort(limit), fmtBytesShort(file.size));
  }
  return null;
}

/** Human-friendly mismatch check after /api/v1/rpkg/inspect succeeds. */
export function validateInspectedRpkg(
  target: "ui" | "proxy",
  report: RpkgInspectReport,
  contract?: { major: number; minor: number } | null,
): string | null {
  const kind = classifyRpkgReport(report);
  const pkgName = sanitizeBaseText(report.manifest.name || report.manifest.id || tr("未知安装包"));
  if (target === "ui") {
    if (kind === "proxy") {
      return tr("这是代理插件安装包（{0}），不是界面包。请到“代理插件”行上传。", pkgName);
    }
    if (kind !== "ui") {
      return tr("这是普通插件包（{0}），不是界面包，不能用来更新界面。如需安装普通插件，请前往“插件管理”。", pkgName);
    }
    const spec = report.manifest.console;
    const major = contract?.major ?? 1;
    const minor = contract?.minor ?? 0;
    if (spec && (spec.contract_major !== major || spec.min_minor > minor)) {
      return tr("这个界面包需要更新的基座，请先升级基座后再安装界面。");
    }
    return null;
  }
  if (kind === "ui") {
    return tr("这是界面安装包（{0}），不是代理插件。请到“界面”行上传。", pkgName);
  }
  if (kind !== "proxy") {
    return tr("这是其他插件包（{0}），不是代理插件。如需安装普通插件，请前往“插件管理”。", pkgName);
  }
  return null;
}

export function humanizeFallbackReason(fb?: ConsoleUiFallback | null): string {
  if (!fb) return "";
  if (fb.message) return sanitizeBaseText(fb.message);
  switch (fb.reason) {
    case "not_confirmed":
      return tr("新界面 2 分钟内没有确认正常");
    case "missing":
      return tr("界面包或文件缺失");
    case "damaged":
      return tr("界面包校验失败");
    case "disabled":
      return tr("界面包已停用");
    case "safe_mode":
      return tr("安全模式下暂不使用界面包");
    case "incompatible":
      return tr("界面需要更新的基座，请先升级基座");
    default:
      return sanitizeBaseText(fb.reason) || tr("未知原因");
  }
}

export function humanizeUpdateError(err: unknown): string {
  const msg = sanitizeBaseText(errText(err));
  if (/ELF|magic|xz|CRC32|解压失败/i.test(msg)) {
    return tr("安装包校验未通过，文件可能损坏或不是有效的基座安装包（{0}）。", msg);
  }
  if (/空间不足|tmpfs/i.test(msg)) {
    return tr("路由器空间暂时不够，无法预检或安装：{0}", msg);
  }
  return msg;
}
