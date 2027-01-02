import { useState } from "react";
import { tr } from "../../i18n";
import { errText, fmtBytesShort, ZteError, zte } from "../../engine/zteApi";
import { Button } from "../../components/ui/Primitives";
import { CenteredModal, ModalHeader, ConsoleCheckbox } from "../../components/v5/ConsolePrimitives";
import { isPackageName } from "./packageName";
import { filterMarketRepos } from "./pluginFilter";
import { Banner, useAction, useRouterData } from "../zte/ui";

type Refresh = () => Promise<void>;

type Field = {
  key: string; label: string; type?: string; secret?: boolean; default?: unknown; help?: string;
  min?: number; max?: number; options?: { value: string; label: string }[];
};
export interface Configurable {
  id: string;
  autostart: boolean;
  config?: Record<string, unknown>;
  schema?: { fields?: Field[]; sections?: { fields: Field[] }[] };
}

export function PluginConfig({ plugin, refresh }: { plugin: Configurable; refresh: Refresh }) {
  const { id, autostart, schema } = plugin;
  const fields = [...(schema?.fields ?? []), ...(schema?.sections ?? []).flatMap((s) => s.fields)];
  const [values, setValues] = useState<Record<string, unknown>>({});
  const path = `rpkg/${encodeURIComponent(id)}/config`;
  const { data, error } = useRouterData(() => zte<{ config_files?: Record<string, string> }>(path), 300_000);
  const { run, busy, notice } = useAction();
  const [files, setFiles] = useState<Record<string, string>>({});
  const [auto, setAuto] = useState<boolean>();
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => {
      e.preventDefault();
      void run("config", async () => {
        await zte(path, "PUT", { autostart: auto, values: Object.keys(values).length ? values : undefined, files: Object.keys(files).length ? files : undefined });
        await refresh();
      }, tr("配置已保存"));
    }}>
      {notice}
      <label className="inline-flex cursor-pointer items-center gap-2.5 text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)] select-none">
        <ConsoleCheckbox disabled={!!busy} checked={auto ?? autostart} onChange={(checked) => setAuto(checked)} ariaLabel={tr("开机启动")} />
        <span>{tr("开机启动")}</span>
      </label>
      {fields.map((f) => {
        const secret = f.secret || f.type === "secret" || f.type === "password";
        const value = values[f.key] ?? (secret ? "" : plugin.config?.[f.key] ?? f.default ?? "");
        const numeric = ["number", "integer", "port"].includes(f.type ?? "");
        const update = (next: unknown) => setValues({ ...values, [f.key]: next });
        if (f.type === "boolean" || f.type === "bool") {
          return (
            <div key={f.key} className="flex flex-col gap-1">
              <label className="inline-flex cursor-pointer items-center gap-2.5 text-[length:var(--u5-fs-base)] text-[var(--u5-ink)] select-none">
                <ConsoleCheckbox disabled={!!busy} checked={value === true} onChange={(checked) => update(checked)} ariaLabel={f.label || f.key} />
                <span>{f.label || f.key}</span>
              </label>
              {f.help && <small className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{f.help}</small>}
            </div>
          );
        }
        return <label key={f.key} className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <span>{f.label || f.key}</span>
          {f.options?.length ? (
            <select className="u5-input" disabled={!!busy} value={String(value)} onChange={(e) => update(e.target.value)}>
              <option value="">—</option>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : f.type === "textarea" && !secret ? (
            <textarea className="u5-input !h-auto min-h-24 py-2" disabled={!!busy} value={String(value)} onChange={(e) => update(e.target.value)} />
          ) : (
            <input className="u5-input" type={secret ? "password" : numeric ? "number" : "text"} autoComplete="off"
              disabled={!!busy || typeof value === "object"} min={f.min} max={f.max} value={Array.isArray(value) ? value.join(", ") : String(value)}
              onChange={(e) => update(numeric && e.target.value ? Number(e.target.value) : e.target.value)} />
          )}
          {f.help && <small className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{f.help}</small>}
        </label>;
      })}
      {error && <Banner tone="bad">{error}</Banner>}
      {!data && !error && <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在读取配置…")}</p>}
      {Object.entries(data?.config_files ?? {}).map(([name, value]) => (
        <label key={name} className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] [overflow-wrap:anywhere]">
          <span>{name}</span>
          <textarea className="u5-input u5-mono !h-auto min-h-36 w-full py-2" disabled={!!busy} spellCheck={false}
            value={files[name] ?? value} onChange={(e) => setFiles({ ...files, [name]: e.target.value })} />
        </label>
      ))}
      <Button type="submit" className="self-start" variant="primary" disabled={!!busy || (auto === undefined && !Object.keys(files).length && !Object.keys(values).length)}>{tr("保存配置")}</Button>
    </form>
  );
}

export function PluginLogs({ id }: { id: string }) {
  const { data, error } = useRouterData(() => zte<{ logs: string }>(`rpkg/${encodeURIComponent(id)}/logs`), 5_000);
  if (error && !data) return <Banner tone="bad">{tr("读取日志失败：{0}", error)}</Banner>;
  return (
    <pre className="u5-mono min-h-full whitespace-pre-wrap rounded-[var(--u5-r-panel)] border border-[var(--u5-border)] p-3 text-[length:var(--u5-fs-xs)] leading-relaxed text-[var(--u5-ink-2)] [overflow-wrap:anywhere]">
      {data ? data.logs || tr("暂无日志") : tr("正在读取…")}
    </pre>
  );
}

type Repo = { full_name: string; description?: string };
type Asset = { id: number; name: string; size: number; arch_match?: boolean; fits_storage?: boolean };
type Release = { tag_name: string; assets?: Asset[] };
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
  targetAsset: Asset;
  dep: MissingDepPayload;
  depRelease?: Release;
  depAsset?: Asset;
  lookupError?: string;
}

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

function pickDepAsset(release?: Release): Asset | undefined {
  const rpkgs = release?.assets?.filter((a) => isPackageName(a.name)) ?? [];
  return rpkgs.find((a) => a.arch_match !== false && a.fits_storage !== false)
    ?? rpkgs.find((a) => a.arch_match !== false)
    ?? rpkgs[0];
}

export function PluginMarket({ close, refresh }: { close: () => void; refresh: Refresh }) {
  const { run, busy, notice } = useAction();
  const [repos, setRepos] = useState<Repo[]>();
  const [selected, setSelected] = useState<{ repo: string; release: Release }>();
  const [armed, setArmed] = useState<number>();
  const [depInstall, setDepInstall] = useState<PendingDepInstall | null>(null);
  const packages = selected?.release.assets?.filter((a) => isPackageName(a.name)) ?? [];
  const dismiss = () => { if (busy !== "install") close(); };

  const installAsset = (repo: string, asset: Asset) => {
    setDepInstall(null);
    let needDep = false;
    void run(
      "install",
      async () => {
        try {
          await zte("rpkg/market", "POST", { repo, package: asset.id, key: 0, install: true }, AbortSignal.timeout(810_000));
          await refresh();
        } catch (err) {
          const dep = parseMissingDep(err);
          if (!dep || dep.reason === "usb_detached" || dep.reason === "quarantined") throw err;
          needDep = true;
          let depRelease: Release | undefined;
          let depAsset: Asset | undefined;
          let lookupError: string | undefined;
          if (dep.required_repo) {
            try {
              depRelease = await zte<Release>("rpkg/market", "POST", { repo: dep.required_repo });
              depAsset = pickDepAsset(depRelease);
            } catch (lookupErr) {
              lookupError = errText(lookupErr);
            }
          }
          setDepInstall({ targetRepo: repo, targetAsset: asset, dep, depRelease, depAsset, lookupError });
        }
      },
      tr("插件已安装"),
    ).then((ok) => {
      if (ok && needDep) {
        // The dependency confirmation card replaces a raw error; nothing else to do.
      }
    });
  };

  const confirmInstallWithDep = () => {
    if (!depInstall?.dep.required_repo || !depInstall.depAsset) return;
    const { targetRepo, targetAsset, dep, depAsset } = depInstall;
    void run(
      "install",
      async () => {
        await zte(
          "rpkg/market",
          "POST",
          { repo: dep.required_repo, package: depAsset.id, key: 0, install: true },
          AbortSignal.timeout(810_000),
        );
        await zte(
          "rpkg/market",
          "POST",
          { repo: targetRepo, package: targetAsset.id, key: 0, install: true },
          AbortSignal.timeout(810_000),
        );
        setDepInstall(null);
        await refresh();
      },
      tr("已安装公共组件并完成插件安装"),
    );
  };

  return (
    <CenteredModal open onClose={dismiss} maxWidth={680}>
      <ModalHeader title={tr("插件市场")} onClose={dismiss} />
      <div className="flex max-h-[68vh] flex-col gap-3 overflow-y-auto px-5 pb-5 [overflow-wrap:anywhere]">
        <form className="flex shrink-0 gap-2" onSubmit={(e) => {
          e.preventDefault();
          const query = String(new FormData(e.currentTarget).get("query") ?? "").trim();
          void run("search", async () => {
            setSelected(undefined);
            setArmed(undefined);
            setDepInstall(null);
            setRepos(undefined);
            setRepos(filterMarketRepos(await zte<Repo[]>("rpkg/market", "POST", { query }) ?? []));
          }, tr("搜索完成"));
        }}>
          <input className="u5-input min-w-0 flex-1" type="search" name="query" placeholder={tr("搜索插件市场")} aria-label={tr("搜索插件市场")} />
          <Button type="submit" disabled={!!busy}>{tr("搜索")}</Button>
        </form>
        {!depInstall && notice}
        {busy && <p role="status" className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{busy === "install" ? tr("正在安装，请勿关闭页面…") : tr("读取中…")}</p>}
        {depInstall && (() => {
          const depLabel = depInstall.dep.required_id === "zteplus-box" ? tr("公共组件") : depInstall.dep.required_id;
          return (
          <div className="flex flex-col gap-3 rounded-[var(--u5-r-panel)] border border-[var(--u5-warn)]/45 bg-[var(--u5-warn-soft)]/55 p-4" role="alert">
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
                {depInstall.depRelease?.tag_name ? ` ${depInstall.depRelease.tag_name}` : depInstall.dep.required_min_version ? ` >= ${depInstall.dep.required_min_version}` : ""}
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
            {!depInstall.depAsset && !depInstall.lookupError && (
              <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                {depInstall.dep.required_repo
                  ? tr("未找到适配当前架构的公共组件安装包（仓库：{0}）。", depInstall.dep.required_repo)
                  : tr("请先在插件市场安装公共组件 {0} 后再重试。", depLabel)}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button disabled={!!busy} onClick={() => setDepInstall(null)}>{tr("取消")}</Button>
              {depInstall.dep.required_repo && depInstall.depAsset && depInstall.depAsset.fits_storage !== false && (
                <Button variant="primary" disabled={!!busy} onClick={confirmInstallWithDep}>
                  {busy === "install" ? tr("正在安装…") : tr("确认并一并安装")}
                </Button>
              )}
            </div>
          </div>
          );
        })()}
        {!repos && !busy && !notice && <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("输入关键词搜索，留空查看全部插件。")}</p>}
        {!selected && repos?.length === 0 && <p className="py-4 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("没有符合条件的插件")}</p>}
        {!selected && repos && repos.length > 0 && (
          <div className="divide-y divide-[var(--u5-hairline)]">
            {repos.map(({ full_name: repo, description }) => (
              <button type="button" className="block w-full rounded-[var(--u5-r-xs)] px-2 py-2.5 text-left transition hover:bg-[var(--u5-hover)]" key={repo} disabled={!!busy}
                onClick={() => void run("release", async () => {
                  const release = await zte<Release>("rpkg/market", "POST", { repo });
                  setDepInstall(null);
                  setSelected({ repo, release });
                }, tr("已读取版本信息"))}>
                <strong className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{repo}</strong>
                {description && <span className="mt-0.5 block text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{description}</span>}
              </button>
            ))}
          </div>
        )}
        {selected && <>
          <Button className="self-start" disabled={!!busy} onClick={() => { setSelected(undefined); setArmed(undefined); setDepInstall(null); }}>{tr("返回列表")}</Button>
          <strong className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{selected.repo} · {selected.release.tag_name}</strong>
          {!packages.length && <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("此版本没有 .kpkg 或 .rpkg 安装包")}</p>}
          {packages.map((a) => {
            const reason = !a.arch_match ? tr("架构不匹配或未知") : a.fits_storage === false ? tr("空间不足") : "";
            return <div key={a.id} className="flex items-center justify-between gap-3 border-t border-[var(--u5-hairline)] py-2.5">
              <span className="u5-mono min-w-0 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink)]">{a.name} · {fmtBytesShort(a.size)}</span>
              <Button className="shrink-0" disabled={!!busy || !!reason} onClick={() => {
                if (armed !== a.id) return setArmed(a.id);
                setArmed(undefined);
                installAsset(selected.repo, a);
              }}>{reason || (armed === a.id ? tr("确认安装") : tr("安装"))}</Button>
            </div>;
          })}
          {armed != null && <Banner tone="warn">{tr("插件将在路由器上运行。请确认来源可信，并检查版本和安装包。")}</Banner>}
        </>}
      </div>
    </CenteredModal>
  );
}
