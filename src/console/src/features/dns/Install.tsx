import { useState } from "react";
import { Button } from "../../components/ui/Primitives";
import { CapsuleSeg } from "../../components/v5/ConsolePrimitives";
import { fmtBytesShort as bytes } from "../../engine/zteApi";
import { tr } from "../../i18n";
import { Banner, useAction } from "../zte/ui";
import { count, hostOnly, request, safe, type Feed, type Feeds } from "./api";
import { Dialog, Select, lines, link, muted, row } from "./shared";

type Mode = "preset" | "url" | "file";

export function Install({
  data,
  target,
  replace,
  available,
  disabled,
  close,
  refresh,
}: {
  data: Feeds;
  target: string;
  replace: boolean;
  available: number;
  disabled: boolean;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const { meta, presets, sources } = data;
  const [mode, setMode] = useState<Mode>("preset");
  const [category, setCategory] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [preview, setPreview] = useState<Feed>();
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [showNotice, setShowNotice] = useState(false);
  const { busy, run, notice } = useAction();
  const path = "feeds/" + target;
  const taken = new Set(
    Object.entries(sources)
      .filter(([k]) => k !== target)
      .map(([, f]) => f.preset),
  );
  const selected = presets.filter((p) => ids.includes(p.id));
  const size =
    mode !== "preset"
      ? preview?.bytes
      : ids.length && selected.every((p) => p.size_hint_kb)
        ? selected.reduce((n, p) => n + (p.size_hint_kb ?? 0) * 1024, 0)
        : undefined;
  const rules =
    mode !== "preset"
      ? preview?.merged
      : ids.length && selected.every((p) => p.rule_hint)
        ? selected.reduce((n, p) => n + (p.rule_hint ?? 0), 0)
        : undefined;
  const over =
    (size != null && meta.flash_used_bytes - (sources[target]?.bytes ?? 0) + size > meta.flash_budget_bytes) ||
    (rules != null && (mode === "preset" ? meta.merged_rules + rules : rules) > meta.max_rules);
  const conflict =
    selected.some((p) => taken.has(p.id)) ||
    (!replace && (available < ids.length || !!sources[target]?.count || !!sources[target]?.online));
  function reset(value: string) {
    setShowNotice(false);
    setInput(value);
    setPreview(undefined);
    setError("");
  }
  function check() {
    setPreview(undefined);
    setError("");
    if (mode === "url") {
      try {
        const url = new URL(input.trim());
        if (url.protocol !== "https:" || url.port || url.hash || url.username || url.password || input.trim().length > 4096)
          throw Error();
      } catch {
        setError(tr("请用标准 HTTPS 链接，不含用户信息、片段或自定义端口。"));
        return;
      }
    }
    if (mode === "file" && new Blob([input]).size > meta.max_list_bytes) {
      setError(tr("内容超过单份上限。"));
      return;
    }
    setShowNotice(true);
    void run(
      "preview",
      async () => {
        const result = await request<Feed>(path, "POST", {
          action: "preview",
          ...(mode === "url" ? { url: input.trim() } : { text: input }),
        });
        if (!result.preview) throw new Error(tr("未收到有效预览，请重试。"));
        setPreview(result);
      },
      tr("预览完成，5 分钟内可安装。"),
    );
  }
  async function install() {
    const batch = mode === "preset" && !replace;
    const body = batch
      ? { action: "install_batch", presets: ids }
      : mode === "preset"
        ? { action: "install", preset: ids[0] }
        : { action: "apply", preview: preview?.preview };
    setShowNotice(true);
    const ok = await run(
      "install",
      async () => {
        try {
          await request(batch ? "feeds/adblock" : path, "POST", body);
        } finally {
          setPreview(undefined);
          await refresh();
        }
      },
      tr("安装完成"),
    );
    if (ok) close();
  }
  return (
    <Dialog wide title={replace ? tr("更换过滤列表") : tr("添加过滤列表")} close={close} busy={!!busy || reading}>
      <CapsuleSeg<Mode>
        ariaLabel={tr("来源")}
        value={mode}
        className="grid w-full grid-cols-3 sm:inline-flex sm:w-auto [&>button]:!px-2"
        onChange={(v) => {
          if (v === mode) return;
          setIds([]);
          setMode(v);
          reset("");
        }}
        options={[
          { id: "preset", label: tr("内置推荐") },
          { id: "url", label: tr("HTTPS 订阅") },
          { id: "file", label: tr("文件或粘贴") },
        ]}
      />
      <div className={muted}>
        {tr(
          "单份上限 {0}，最多 {1} 份。已用 {2} / {3} 条规则，闪存 {4} / {5}。",
          bytes(meta.max_list_bytes),
          meta.max_lists,
          count(meta.merged_rules),
          count(meta.max_rules),
          bytes(meta.flash_used_bytes),
          bytes(meta.flash_budget_bytes),
        )}
        {meta.plugin_free_bytes != null && tr(" 可用存储 {0}", bytes(meta.plugin_free_bytes))}
        {meta.plugin_floor_bytes != null && tr("，需保留 {0}", bytes(meta.plugin_floor_bytes))}
      </div>
      {mode === "preset" ? (
        <>
          <div className={row}>
            <Select
              label={tr("分类")}
              value={category}
              change={setCategory}
              options={{ "": tr("全部分类"), cn: tr("中文"), global: tr("全球"), privacy: tr("隐私与安全"), device: tr("设备") }}
            />
            {!replace &&
              meta.bundles?.map((b) => {
                const missing = b.preset_ids.filter((id) => !taken.has(id));
                return (
                  <Button
                    key={b.id}
                    disabled={!missing.length || missing.length > available}
                    title={b.description}
                    onClick={() => {
                      setCategory("");
                      setIds(missing);
                    }}
                  >
                    {b.name}
                  </Button>
                );
              })}
          </div>
          <div className={lines + " max-h-[38dvh] overflow-auto"}>
            {presets
              .filter((p) => !category || p.category === category)
              .map((p) => {
                const checked = ids.includes(p.id);
                const added = taken.has(p.id);
                return (
                  <div key={p.id} className="py-3">
                    <label className="flex cursor-pointer items-start gap-3">
                      <input
                        type={replace ? "radio" : "checkbox"}
                        className="mt-1 size-4 shrink-0 accent-[var(--u5-blue)]"
                        checked={(!replace && added) || checked}
                        aria-label={p.name || p.id}
                        disabled={added || (!replace && !checked && ids.length >= available)}
                        onChange={() => setIds(replace ? [p.id] : checked ? ids.filter((id) => id !== p.id) : [...ids, p.id])}
                      />
                      <span className="min-w-0 flex-1">
                        <span className={row}>
                          <strong className="truncate font-medium">{p.name || p.id}</strong>
                          {added ? (
                            <span className={muted}>{tr("已安装")}</span>
                          ) : (
                            p.recommended && <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-blue)]">{tr("推荐")}</span>
                          )}
                          {p.rule_hint != null && <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]">{tr("约 {0} 条", count(p.rule_hint))}</span>}
                          {p.size_hint_kb != null && <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{bytes(p.size_hint_kb * 1024)}</span>}
                        </span>
                        <span className={"block " + muted}>{p.description}</span>
                        {p.warning && <span className="block text-[length:var(--u5-fs-sm)] text-[var(--u5-warn)]">{p.warning}</span>}
                      </span>
                    </label>
                    {checked && (
                      <div className={row + " ml-7 mt-1"}>
                        {p.homepage?.startsWith("https://") && (
                          <a className={link} target="_blank" rel="noreferrer" href={p.homepage}>
                            {tr("项目主页")}
                          </a>
                        )}
                        {p.url.startsWith("https://") && (
                          <a className={link} target="_blank" rel="noreferrer" href={p.url}>
                            {tr("查看原始列表")}
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </>
      ) : (
        <>
          {mode === "url" ? (
            <>
              <input
                className="u5-input"
                type="password"
                autoComplete="new-password"
                aria-label={tr("订阅地址")}
                placeholder="https://…"
                value={input}
                onChange={(e) => reset(e.target.value)}
              />
              {hostOnly(input) && <div className="truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{hostOnly(input)}</div>}
            </>
          ) : (
            <>
              <input
                type="file"
                className="max-w-full text-[length:var(--u5-fs-sm)]"
                aria-label={tr("选择 UTF-8 文件")}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  reset("");
                  if (!file) return;
                  if (file.size > meta.max_list_bytes) {
                    setError(tr("文件超过单份上限。"));
                    return;
                  }
                  setReading(true);
                  try {
                    reset(await file.text());
                  } catch {
                    setError(tr("无法读取文件。"));
                  } finally {
                    setReading(false);
                  }
                }}
              />
              <textarea
                className="u5-input"
                rows={5}
                spellCheck={false}
                placeholder={tr("粘贴域名、hosts 或 AdBlock 规则")}
                aria-label={tr("规则内容")}
                value={input}
                onChange={(e) => reset(e.target.value)}
              />
            </>
          )}
          {location.protocol === "http:" && <div className={muted}>{tr("管理页使用 HTTP，请仅在可信局域网操作。")}</div>}
          {preview && (
            <div className="text-[length:var(--u5-fs-sm)]">
              {tr(
                "拦截 {0} 条，例外 {1} 条，跳过 {2} 条。合并后新增 {3} 条，移除 {4} 条。",
                count(preview.count),
                count(preview.exceptions),
                count(preview.skipped),
                count(preview.added ?? 0),
                count(preview.removed ?? 0),
              )}
            </div>
          )}
        </>
      )}
      {error && <Banner tone="bad">{error}</Banner>}
      {conflict && <Banner tone="warn">{tr("列表已变更，请重新打开。")}</Banner>}
      {over && <Banner tone="warn">{tr("预计可能超出容量，建议减少列表。实际占用以路由器去重、压缩后的结果为准。")}</Banner>}
      {busy ? <div role="status">{safe(meta.progress) || tr("正在处理，请稍候…")}</div> : showNotice && notice}
      <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center sm:justify-between">
        <div className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          {mode === "preset" && tr("已选 {0} 份", ids.length)}
          {rules != null && (mode === "preset" ? tr(" · 去重前约 {0} 条", count(rules)) : tr("合并后拦截 {0} 条", count(rules)))}
          {size != null && tr(" · 预计占用 {0}", bytes(size))}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {mode !== "preset" && (
            <Button disabled={disabled || !input.trim()} onClick={check}>
              {tr("预览")}
            </Button>
          )}
          <Button
            variant="primary"
            disabled={disabled || conflict || (mode === "preset" ? !ids.length : !preview?.preview)}
            onClick={install}
          >
            {replace ? tr("确认更换") : tr("安装选中规则")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
