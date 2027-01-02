import { useCallback, useEffect, useState, type ReactNode } from "react";
import { localeTag, tr } from "../../i18n/index.ts";
import { errText, fmtBytesShort, ZteError, zte } from "../../engine/zteApi.ts";
import {
  IconContainer,
  IconExternalLink,
  IconRefresh,
  IconRoute,
  IconSearch,
} from "../../components/v5/KubaiIcons";
import {
  CapsuleSeg,
  CenteredModal,
  MobileGlassHeader,
  ModalHeader,
  OutlineSeg,
} from "../../components/v5/ConsolePrimitives";
import { Button } from "../../components/ui/Primitives";
import { Banner, useAction } from "../zte/ui";
import { filterMarketRepos } from "./pluginFilter";
import { isPackageName } from "./packageName";
import type { PluginBrief } from "./builtin/rows";

interface MarketRepo {
  full_name: string;
  description?: string;
  stargazers_count?: number;
  updated_at?: string;
  html_url?: string;
  topics?: string[];
}

interface MarketAsset {
  id: number;
  name: string;
  size: number;
  arch_match?: boolean;
  fits_storage?: boolean;
}

interface MarketRelease {
  tag_name: string;
  name?: string;
  body?: string;
  published_at?: string;
  assets?: MarketAsset[];
}

interface MissingDepPayload {
  error?: string;
  reason?: string;
  message?: string;
  required_id: string;
  required_min_version?: string;
  installed_version?: string;
  required_repo?: string;
}

interface PendingDepInstall {
  targetRepo: string;
  targetAsset: MarketAsset;
  targetKeyId: number;
  dep: MissingDepPayload;
  depRelease?: MarketRelease;
  depAsset?: MarketAsset;
  depKeyId: number;
  lookupError?: string;
}

type SortKey = "stars" | "updated";

const KNET_OFFICIAL_OWNER = "kongjue";
const KNET_PROXY_REPO = "kongjue/knet-proxy";

function parseMissingDep(err: unknown): MissingDepPayload | null {
  if (!(err instanceof ZteError) || err.status !== 409 || !err.data || typeof err.data !== "object") return null;
  const raw = err.data as Record<string, unknown>;
  if (typeof raw.required_id !== "string" || !raw.required_id.trim()) return null;
  return {
    error: typeof raw.error === "string" ? raw.error : undefined,
    reason: typeof raw.reason === "string" ? raw.reason : undefined,
    message: typeof raw.message === "string" ? raw.message : err.message,
    required_id: raw.required_id.trim(),
    required_min_version: typeof raw.required_min_version === "string" ? raw.required_min_version : undefined,
    installed_version: typeof raw.installed_version === "string" ? raw.installed_version : undefined,
    required_repo: typeof raw.required_repo === "string" ? raw.required_repo.trim() : undefined,
  };
}

function pickKeyAssetId(repo: string, release?: MarketRelease): number {
  // Official KNet proxy packages are verified against KNet's built-in Ed25519 release key.
  if (repo.trim().toLowerCase() === KNET_PROXY_REPO) return 0;
  const pub = release?.assets?.find((a) => a.name.toLowerCase().endsWith(".pub"));
  return pub?.id ?? 0;
}

function pickDepAsset(release?: MarketRelease): MarketAsset | undefined {
  const pkgs = release?.assets?.filter((a) => isPackageName(a.name)) ?? [];
  return (
    pkgs.find((a) => a.arch_match !== false && a.fits_storage !== false) ??
    pkgs.find((a) => a.arch_match !== false) ??
    pkgs[0]
  );
}

function isOfficialRepo(fullName: string): boolean {
  return fullName.trim().toLowerCase().startsWith(`${KNET_OFFICIAL_OWNER}/`);
}

function friendlyRepoName(fullName: string): string {
  const lower = fullName.trim().toLowerCase();
  if (lower === KNET_PROXY_REPO) return "KNet Proxy";
  const slug = fullName.includes("/") ? fullName.split("/")[1] : fullName;
  return slug.replace(/^(knet-plugin-|zteplus-plugin-)/i, "");
}

function matchInstalledPlugin(repo: string, installed: readonly PluginBrief[]): PluginBrief | undefined {
  const lower = repo.trim().toLowerCase();
  return installed.find((p) => {
    if (p.market_repo && p.market_repo.trim().toLowerCase() === lower) return true;
    if (lower === KNET_PROXY_REPO && p.id === "zteclash") return true;
    return false;
  });
}

function formatShortDate(iso?: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleDateString(localeTag(), { year: "numeric", month: "2-digit", day: "2-digit" });
}

export function PluginMarketTab({
  installed,
  compact,
  mobileNav,
  onInstalled,
  onOpenLocalUpload,
}: {
  installed: readonly PluginBrief[];
  compact: boolean;
  mobileNav?: ReactNode;
  onInstalled: () => Promise<void>;
  onOpenLocalUpload: () => void;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("stars");
  const [repos, setRepos] = useState<MarketRepo[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const { run, busy, notice } = useAction();
  const [selected, setSelected] = useState<{ repo: MarketRepo; release: MarketRelease } | null>(null);
  const [armed, setArmed] = useState<number | null>(null);
  const [depInstall, setDepInstall] = useState<PendingDepInstall | null>(null);

  const loadMarket = useCallback(async (q: string, s: SortKey, refresh = false) => {
    setLoading(true);
    setLoadError("");
    try {
      const list = await zte<MarketRepo[]>("rpkg/market", "POST", {
        query: q.trim(),
        sort: s,
        ...(refresh ? { refresh: true } : {}),
      });
      const filtered = filterMarketRepos(list ?? []);
      // Keep official kongjue/* plugins pinned first for clear discoverability.
      filtered.sort((a, b) => Number(isOfficialRepo(b.full_name)) - Number(isOfficialRepo(a.full_name)));
      setRepos(filtered);
    } catch (err) {
      setLoadError(errText(err));
      setRepos((prev) => prev ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMarket("", sort, false);
  }, [loadMarket, sort]);

  const openRepo = (repo: MarketRepo) => {
    void run(
      `release:${repo.full_name}`,
      async () => {
        const release = await zte<MarketRelease>("rpkg/market", "POST", { repo: repo.full_name });
        setArmed(null);
        setDepInstall(null);
        setSelected({ repo, release });
      },
      "",
    );
  };

  const installAsset = (repo: string, release: MarketRelease, asset: MarketAsset) => {
    setDepInstall(null);
    const keyId = pickKeyAssetId(repo, release);
    void run(
      "install",
      async () => {
        try {
          await zte(
            "rpkg/market",
            "POST",
            { repo, package: asset.id, key: keyId, install: true },
            AbortSignal.timeout(810_000),
          );
          await onInstalled();
        } catch (err) {
          const dep = parseMissingDep(err);
          if (!dep || dep.reason === "usb_detached" || dep.reason === "quarantined") throw err;
          let depRelease: MarketRelease | undefined;
          let depAsset: MarketAsset | undefined;
          let depKeyId = 0;
          let lookupError: string | undefined;
          if (dep.required_repo) {
            try {
              depRelease = await zte<MarketRelease>("rpkg/market", "POST", { repo: dep.required_repo });
              depAsset = pickDepAsset(depRelease);
              depKeyId = pickKeyAssetId(dep.required_repo, depRelease);
            } catch (lookupErr) {
              lookupError = errText(lookupErr);
            }
          }
          setDepInstall({
            targetRepo: repo,
            targetAsset: asset,
            targetKeyId: keyId,
            dep,
            depRelease,
            depAsset,
            depKeyId,
            lookupError,
          });
        }
      },
      tr("插件已安装"),
    );
  };

  const confirmInstallWithDep = () => {
    if (!depInstall?.dep.required_repo || !depInstall.depAsset) return;
    const { targetRepo, targetAsset, targetKeyId, dep, depAsset, depKeyId } = depInstall;
    void run(
      "install",
      async () => {
        await zte(
          "rpkg/market",
          "POST",
          { repo: dep.required_repo, package: depAsset.id, key: depKeyId, install: true },
          AbortSignal.timeout(810_000),
        );
        await zte(
          "rpkg/market",
          "POST",
          { repo: targetRepo, package: targetAsset.id, key: targetKeyId, install: true },
          AbortSignal.timeout(810_000),
        );
        setDepInstall(null);
        await onInstalled();
      },
      tr("已安装公共组件并完成插件安装"),
    );
  };

  const sortOptions: Array<{ id: SortKey; label: string }> = [
    { id: "stars", label: tr("按星标") },
    { id: "updated", label: tr("按更新") },
  ];

  const packages = selected?.release.assets?.filter((a) => isPackageName(a.name)) ?? [];

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 px-4 pt-2 pb-6 md:py-5 lg:gap-5 lg:px-8 lg:py-6">
      <MobileGlassHeader title={tr("插件市场")} />
      {mobileNav}

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            {!compact && <h1 className="u5-sec-title">{tr("KNet 插件市场")}</h1>}
            {repos && (
              <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                {tr("{0} 个插件", repos.length)}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
            {tr("来自 KNet 插件生态（topic: knet-plugin），安装前自动校验签名、架构与存储空间。")}
          </p>
        </div>

        <form
          className="flex w-full flex-col gap-2 sm:flex-row sm:items-center md:w-auto"
          onSubmit={(e) => {
            e.preventDefault();
            void loadMarket(query, sort, false);
          }}
        >
          <div className={`u5-search w-full sm:w-[220px] ${compact ? "u5-search-raised" : ""}`}>
            <IconSearch size={compact ? 15 : 13.5} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr("搜索 KNet 插件")}
              aria-label={tr("搜索 KNet 插件")}
            />
          </div>
          <div className="flex items-center gap-2">
            {compact ? (
              <OutlineSeg ariaLabel={tr("市场排序")} value={sort} onChange={setSort} options={sortOptions} className="flex-1" />
            ) : (
              <CapsuleSeg ariaLabel={tr("市场排序")} value={sort} onChange={setSort} options={sortOptions} />
            )}
            <Button
              type="button"
              disabled={loading}
              onClick={() => void loadMarket(query, sort, true)}
              className="shrink-0"
            >
              <IconRefresh size={13} className={loading ? "animate-spin" : ""} />
              <span>{loading ? tr("刷新中…") : tr("刷新")}</span>
            </Button>
          </div>
        </form>
      </div>

      {!selected && notice}
      {loadError && (
        <Banner tone="bad">
          {tr("读取插件市场失败：{0}", loadError)}{" "}
          <button type="button" className="underline" onClick={() => void loadMarket(query, sort, true)}>
            {tr("重试")}
          </button>
        </Banner>
      )}

      {loading && repos === null ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="u5-m-card h-[142px] animate-pulse bg-[var(--u5-subtle)]/55 p-4" />
          ))}
        </div>
      ) : repos && repos.length === 0 ? (
        <div className="u5-m-card flex flex-col items-center gap-3 px-6 py-12 text-center">
          <div className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">
            {query.trim() ? tr("没有找到匹配的 KNet 插件") : tr("当前市场暂无可展示的插件")}
          </div>
          <p className="max-w-md text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
            {tr("第三方插件仓库添加 GitHub topic “knet-plugin” 后会自动出现在此列表；你也可以直接本地上传 .kpkg / .rpkg 安装包。")}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {query.trim() && (
              <Button
                type="button"
                onClick={() => {
                  setQuery("");
                  void loadMarket("", sort, false);
                }}
              >
                {tr("清空搜索")}
              </Button>
            )}
            <Button type="button" variant="primary" onClick={onOpenLocalUpload}>
              {tr("选择本地安装包")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {(repos ?? []).map((repo) => {
            const official = isOfficialRepo(repo.full_name);
            const isProxy = repo.full_name.trim().toLowerCase() === KNET_PROXY_REPO;
            const local = matchInstalledPlugin(repo.full_name, installed);
            const Mark = isProxy ? IconRoute : IconContainer;
            const accent = isProxy ? "#d9467a" : "var(--u5-blue)";
            const updatedText = formatShortDate(repo.updated_at);
            const opening = busy === `release:${repo.full_name}`;
            return (
              <article
                key={repo.full_name}
                className="u5-m-card flex flex-col justify-between gap-3.5 p-4 transition hover:border-[var(--u5-border-strong)]"
              >
                <div className="flex items-start gap-3">
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)]"
                    style={{ color: accent, background: `color-mix(in srgb, ${accent} 15%, transparent)` }}
                  >
                    <Mark size={20} variant="line-duo" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h2 className="truncate text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
                        {friendlyRepoName(repo.full_name)}
                      </h2>
                      {official && (
                        <span className="u5-badge bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]">
                          {tr("官方")}
                        </span>
                      )}
                      {local && (
                        <span className="u5-badge bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]">
                          {local.manifest.version ? tr("已安装 v{0}", local.manifest.version) : tr("已安装")}
                        </span>
                      )}
                    </div>
                    <div className="u5-mono mt-0.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      {repo.full_name}
                    </div>
                    {repo.description && (
                      <p className="mt-2 line-clamp-2 text-[length:var(--u5-fs-sm)] leading-relaxed text-[var(--u5-ink-2)]">
                        {repo.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--u5-hairline)] pt-3">
                  <div className="u5-mono flex flex-wrap items-center gap-3 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {typeof repo.stargazers_count === "number" && <span>★ {repo.stargazers_count}</span>}
                    {updatedText && <span>{tr("更新于 {0}", updatedText)}</span>}
                    {repo.html_url && (
                      <a
                        href={repo.html_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-sans text-[var(--u5-ink-2)] hover:text-[var(--u5-blue)]"
                      >
                        <span>GitHub</span>
                        <IconExternalLink size={11} />
                      </a>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant={local ? "secondary" : "primary"}
                    disabled={!!busy}
                    onClick={() => openRepo(repo)}
                  >
                    {opening ? tr("读取中…") : local ? tr("查看版本") : tr("查看与安装")}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <CenteredModal
        open={Boolean(selected)}
        onClose={() => {
          if (busy !== "install") {
            setSelected(null);
            setArmed(null);
            setDepInstall(null);
          }
        }}
        maxWidth={640}
      >
        {selected && (
          <>
            <ModalHeader
              title={friendlyRepoName(selected.repo.full_name)}
              subtitle={`${selected.repo.full_name} · ${selected.release.tag_name}`}
              onClose={() => {
                if (busy !== "install") {
                  setSelected(null);
                  setArmed(null);
                  setDepInstall(null);
                }
              }}
            />
            <div className="flex max-h-[68vh] flex-col gap-3 overflow-y-auto px-5 pb-5 [overflow-wrap:anywhere]">
              {notice}
              {busy === "install" && (
                <p role="status" className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                  {tr("正在下载校验并安装，请勿关闭页面…")}
                </p>
              )}

              {depInstall && (() => {
                const depLabel = depInstall.dep.required_id === "zteplus-box" ? tr("公共组件") : depInstall.dep.required_id;
                return (
                  <div
                    className="flex flex-col gap-3 rounded-[var(--u5-r-panel)] border border-[var(--u5-warn)]/45 bg-[var(--u5-warn-soft)]/55 p-4"
                    role="alert"
                  >
                    <div className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
                      {depInstall.dep.installed_version ? tr("需要先更新公共组件") : tr("需要先安装公共组件")}
                    </div>
                    <p className="text-[length:var(--u5-fs-sm)] leading-relaxed text-[var(--u5-ink-2)]">
                      {tr("安装 {0} 需要公共组件 {1}", depInstall.targetAsset.name, depLabel)}
                      {depInstall.dep.required_min_version ? tr("（最低版本 {0}）", depInstall.dep.required_min_version) : ""}
                      {depInstall.dep.installed_version ? tr("，当前已装 {0}", depInstall.dep.installed_version) : ""}
                      {tr("。")}
                    </p>
                    <dl className="grid grid-cols-[84px_minmax(0,1fr)] gap-y-1.5 rounded-[var(--u5-r-sm)] bg-[var(--u5-surface)] px-3 py-2.5 text-[length:var(--u5-fs-sm)]">
                      <dt className="text-[var(--u5-ink-3)]">{tr("额外安装")}</dt>
                      <dd className="u5-mono text-[var(--u5-ink)]">
                        {depLabel}
                        {depInstall.depRelease?.tag_name
                          ? ` ${depInstall.depRelease.tag_name}`
                          : depInstall.dep.required_min_version
                            ? ` >= ${depInstall.dep.required_min_version}`
                            : ""}
                      </dd>
                      <dt className="text-[var(--u5-ink-3)]">{tr("组件占用")}</dt>
                      <dd className="u5-mono text-[var(--u5-ink)]">
                        {depInstall.depAsset ? fmtBytesShort(depInstall.depAsset.size) : tr("未知")}
                      </dd>
                      <dt className="text-[var(--u5-ink-3)]">{tr("本次总计")}</dt>
                      <dd className="u5-mono font-medium text-[var(--u5-ink)]">
                        {depInstall.depAsset
                          ? fmtBytesShort(depInstall.depAsset.size + depInstall.targetAsset.size)
                          : tr("约 {0} 以上", fmtBytesShort(depInstall.targetAsset.size))}
                      </dd>
                    </dl>
                    {depInstall.lookupError && (
                      <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-bad)]">
                        {tr("未能读取公共组件版本信息：{0}", depInstall.lookupError)}
                      </p>
                    )}
                    {depInstall.depAsset?.fits_storage === false && (
                      <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-bad)]">
                        {tr("路由器存储空间不足，无法同时安装公共组件。")}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button disabled={!!busy} onClick={() => setDepInstall(null)}>
                        {tr("取消")}
                      </Button>
                      {depInstall.dep.required_repo && depInstall.depAsset && depInstall.depAsset.fits_storage !== false && (
                        <Button variant="primary" disabled={!!busy} onClick={confirmInstallWithDep}>
                          {busy === "install" ? tr("正在安装…") : tr("确认并一并安装")}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {!packages.length ? (
                <p className="py-4 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                  {tr("此版本没有 .kpkg 或 .rpkg 安装包")}
                </p>
              ) : (
                <div className="divide-y divide-[var(--u5-hairline)] border-y border-[var(--u5-hairline)]">
                  {packages.map((a) => {
                    const reason =
                      a.arch_match === false
                        ? tr("架构不匹配或未知")
                        : a.fits_storage === false
                          ? tr("空间不足")
                          : "";
                    return (
                      <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="min-w-0 flex-1">
                          <div className="u5-mono truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
                            {a.name}
                          </div>
                          <div className="u5-mono mt-0.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                            {fmtBytesShort(a.size)}
                          </div>
                        </div>
                        <Button
                          variant={armed === a.id ? "primary" : "secondary"}
                          className="shrink-0"
                          disabled={!!busy || !!reason}
                          onClick={() => {
                            if (armed !== a.id) return setArmed(a.id);
                            setArmed(null);
                            installAsset(selected.repo.full_name, selected.release, a);
                          }}
                        >
                          {reason || (armed === a.id ? tr("确认安装") : tr("安装"))}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}

              {armed !== null && (
                <Banner tone="warn">
                  {tr("插件将在路由器上运行。请确认来源可信，并检查版本和安装包。")}
                </Banner>
              )}
            </div>
          </>
        )}
      </CenteredModal>
    </div>
  );
}
