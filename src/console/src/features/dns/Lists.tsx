import { useState } from "react";
import { Button, ToggleSwitch } from "../../components/ui/Primitives";
import { CapsuleSeg, ConfirmDialog } from "../../components/v5/ConsolePrimitives";
import { fmtBytesShort as bytes } from "../../engine/zteApi";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { tr } from "../../i18n";
import { Banner, Empty, Section, SettingRow, useAction } from "../zte/ui";
import {
  addDomains,
  clean,
  count,
  hostOnly,
  isBlock,
  pct,
  reasons,
  request,
  safe,
  stamp,
  useRead,
  type Feed,
  type Feeds,
  type Filter,
  type ListName,
  type Manual,
} from "./api";
import { Domain, Reading, Select, lines, muted, row } from "./shared";
import { Install } from "./Install";

const primary = "adblock";
const slot = (n: number) => (n === 1 ? primary : primary + n);
const number = (key: string) => Number(key.slice(7)) || 1;
const online = (f: Feed) => f.online ?? !!(f.url || f.hours);
const installed = (f?: Feed) => !!(f && (online(f) || f.count || f.exceptions || f.error || f.disabled || f.preset));
function name(data: Feeds, key: string) {
  const f = data.sources[key];
  return data.presets.find((p) => p.id === f?.preset)?.name || f?.preset || hostOnly(f?.url) || tr("列表 {0}", number(key));
}

function Meter({ title, used, max, format }: { title: string; used: number; max: number; format: (v: number) => string }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{title}</span>
        <span className="u5-mono text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
          {format(used)} / {format(max)}
        </span>
      </div>
      <div className="dns-bar">
        <span style={{ width: pct(Math.min(1, used / max)), background: used >= max * 0.85 ? "var(--u5-warn)" : undefined }} />
      </div>
    </div>
  );
}

export function ListsTab({ filter, refresh, safeMode }: { filter: Filter; refresh: () => Promise<void>; safeMode: boolean }) {
  const compact = useCompactLayout();
  const source = useRead<Feeds>("feeds/adblock", 15_000);
  const { busy, run, notice } = useAction();
  const [dialog, setDialog] = useState<{ key: string; replace: boolean }>();
  const [ask, setAsk] = useState<{ key: string; action: "remove" | "undo" }>();
  const [query, setQuery] = useState("");
  const [match, setMatch] = useState<Feed>();
  const data = source.data;
  const meta = data?.meta;
  const slots = Array.from({ length: meta?.max_lists ?? 0 }, (_, i) => slot(i + 1));
  const keys = slots.filter((k) => installed(data?.sources[k]));
  const free = slots.filter((k) => !keys.includes(k));
  const locked = !!busy || !!meta?.busy || safeMode;
  const hours = [...new Set([6, 12, 24, 72, 168, meta?.refresh_hours || 24])];
  async function changed() {
    setMatch(undefined);
    await Promise.all([source.refresh(), refresh()]);
  }
  function change(action: string, key = primary, fields = {}) {
    void run(
      action,
      async () => {
        try {
          await request("feeds/" + key, "POST", { action, ...fields });
        } finally {
          await changed();
        }
      },
      tr("过滤列表已更新"),
    );
  }

  const headerActions = data && (
    <>
      {data.undo && (
        <Button disabled={locked} onClick={() => setAsk({ key: primary, action: "undo" })}>
          {tr("恢复上一版")}
        </Button>
      )}
      <Button
        disabled={locked || !keys.some((k) => online(data.sources[k]) && !data.sources[k].disabled)}
        onClick={() => change("refresh_all")}
      >
        {tr("全部更新")}
      </Button>
      <Button
        variant="primary"
        disabled={locked || !free.length}
        onClick={() => setDialog({ key: free[0], replace: false })}
      >
        {tr("添加列表")}
      </Button>
    </>
  );

  return (
    <>
      <Reading source={source} />
      {data && meta && (
        <>
          <Section
            first
            title={tr("过滤列表")}
            meta={tr("已用 {0} / {1} 份", keys.length, meta.max_lists)}
            actions={!compact ? headerActions : undefined}
          >
            {compact && <div className="flex flex-wrap items-center gap-2">{headerActions}</div>}
            {!filter.enabled && <Banner tone="warn">{tr("过滤已关闭，请在过滤总览开启后使用。")}</Banner>}
            {notice}
            {(busy || meta.busy) && (
              <div className={muted} role="status">
                {safe(meta.progress) || tr("正在处理，请稍候…")}
              </div>
            )}
            <div className="grid gap-4 md:grid-cols-2 md:gap-6">
              <div>
                <Meter title={tr("合并规则条数")} used={meta.merged_rules} max={meta.max_rules} format={count} />
                <div className={muted + " u5-mono mt-1"}>
                  {tr("拦截 {0} 条 · 例外 {1} 条", count(meta.merged_block), count(meta.merged_allow))}
                </div>
              </div>
              <Meter title={tr("规则占用闪存")} used={meta.flash_used_bytes} max={meta.flash_budget_bytes} format={bytes} />
            </div>

            <div className="border-t border-[var(--u5-hairline)]">
              <SettingRow
                label={tr("自动更新")}
                note={
                  meta.auto_refresh && meta.next_refresh
                    ? tr("下次更新 {0}", stamp(meta.next_refresh))
                    : tr("关闭后仅手动更新订阅列表")
                }
              >
                <div className="flex items-center gap-2">
                  {!compact && meta.auto_refresh && (
                    <Select
                      label={tr("更新间隔")}
                      value={meta.refresh_hours}
                      disabled={locked}
                      options={Object.fromEntries(hours.map((h) => [h, tr("每 {0} 小时", h)]))}
                      change={(v) => change("settings", primary, { auto_refresh: true, hours: +v })}
                    />
                  )}
                  <ToggleSwitch
                    checked={meta.auto_refresh}
                    ariaLabel={tr("自动更新")}
                    disabled={locked}
                    onChange={() =>
                      change("settings", primary, { auto_refresh: !meta.auto_refresh, hours: meta.refresh_hours || 24 })
                    }
                  />
                </div>
              </SettingRow>
              {compact && meta.auto_refresh && (
                <SettingRow label={tr("更新间隔")}>
                  <Select
                    label={tr("更新间隔")}
                    value={meta.refresh_hours}
                    disabled={locked}
                    options={Object.fromEntries(hours.map((h) => [h, tr("每 {0} 小时", h)]))}
                    change={(v) => change("settings", primary, { auto_refresh: true, hours: +v })}
                  />
                </SettingRow>
              )}
            </div>

            {keys.length ? (
              compact ? (
                <div className={lines}>
                  {keys.map((k) => {
                    const f = data.sources[k];
                    const title = name(data, k);
                    return (
                      <div key={k} className="flex flex-col gap-2 py-3">
                        <div className="flex items-start justify-between gap-2">
                          <strong className="min-w-0 flex-1 truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]" title={title}>
                            {title}
                          </strong>
                          <span
                            className="u5-badge shrink-0"
                            style={{
                              background: f.disabled ? "var(--u5-subtle)" : f.error ? "var(--u5-bad-soft)" : "var(--u5-ok-soft)",
                              color: f.disabled ? "var(--u5-ink-3)" : f.error ? "var(--u5-bad)" : "var(--u5-ok)",
                            }}
                          >
                            {f.disabled ? tr("已停用") : online(f) ? tr("在线订阅") : tr("本地导入")}
                          </span>
                        </div>
                        <div className="u5-mono flex flex-wrap gap-x-2 gap-y-0.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                          <span>{tr("列表 {0}", number(k))}</span>
                          {f.bytes != null && <span>{bytes(f.bytes)}</span>}
                          <span>
                            {tr("拦截 / 例外")} {count(f.count)} / {count(f.exceptions)}
                          </span>
                          {f.updated && <span>{stamp(f.updated)}</span>}
                        </div>
                        {f.error && <div className="text-[length:var(--u5-fs-sm)] text-[var(--u5-bad)]">{safe(f.error)}</div>}
                        <div className="grid grid-cols-2 gap-2 pt-0.5 sm:flex sm:flex-wrap">
                          <Button disabled={locked} onClick={() => change(f.disabled ? "enable" : "disable", k)}>
                            {f.disabled ? tr("启用") : tr("停用")}
                          </Button>
                          {online(f) && (
                            <Button disabled={locked || f.disabled} onClick={() => change("refresh", k)}>
                              {tr("立即更新")}
                            </Button>
                          )}
                          <Button disabled={locked} onClick={() => setDialog({ key: k, replace: true })}>
                            {tr("更换")}
                          </Button>
                          <Button variant="danger" disabled={locked} onClick={() => setAsk({ action: "remove", key: k })}>
                            {tr("删除")}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="min-w-0 overflow-x-auto">
                  <table className="dns-table dns-feeds">
                    <thead>
                      <tr>
                        <th>{tr("名称")}</th>
                        <th className="w-[16%]">{tr("拦截 / 例外")}</th>
                        <th className="w-[15%]">{tr("更新时间")}</th>
                        <th className="w-[290px]">{tr("操作")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {keys.map((k) => {
                        const f = data.sources[k];
                        const title = name(data, k);
                        return (
                          <tr key={k}>
                            <td className="min-w-0">
                              <strong className="block truncate font-medium text-[var(--u5-ink)]" title={title}>
                                {title}
                              </strong>
                              <div className={muted + " truncate"}>
                                {[
                                  tr("列表 {0}", number(k)),
                                  f.disabled ? tr("已停用") : online(f) ? tr("在线订阅") : tr("本地导入"),
                                  f.bytes != null && bytes(f.bytes),
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </div>
                              {f.error && <div className="text-[length:var(--u5-fs-sm)] text-[var(--u5-bad)]">{safe(f.error)}</div>}
                            </td>
                            <td className="u5-mono">
                              {count(f.count)} / {count(f.exceptions)}
                            </td>
                            <td className="u5-mono text-[var(--u5-ink-3)]">{f.updated ? stamp(f.updated) : "—"}</td>
                            <td>
                              <div className={row}>
                                <Button disabled={locked} onClick={() => change(f.disabled ? "enable" : "disable", k)}>
                                  {f.disabled ? tr("启用") : tr("停用")}
                                </Button>
                                {online(f) && (
                                  <Button disabled={locked || f.disabled} onClick={() => change("refresh", k)}>
                                    {tr("立即更新")}
                                  </Button>
                                )}
                                <Button disabled={locked} onClick={() => setDialog({ key: k, replace: true })}>
                                  {tr("更换")}
                                </Button>
                                <Button variant="danger" disabled={locked} onClick={() => setAsk({ action: "remove", key: k })}>
                                  {tr("删除")}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            ) : (
              <Empty>{tr("还没有过滤列表，可添加内置推荐或导入自己的规则。")}</Empty>
            )}
            <form
              className="flex flex-col gap-2 sm:flex-row sm:items-center"
              onSubmit={(e) => {
                e.preventDefault();
                setMatch(undefined);
                void run(
                  "lookup",
                  async () => setMatch(await request<Feed>("feeds/adblock", "POST", { action: "lookup", domain: clean(query) })),
                  tr("查询完成"),
                );
              }}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-md">
                <input
                  className="u5-input min-w-0 flex-1"
                  placeholder={tr("输入域名查找命中的规则")}
                  aria-label={tr("查询域名")}
                  value={query}
                  disabled={!!busy}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setMatch(undefined);
                  }}
                />
                <Button type="submit" disabled={!query.trim() || !!busy || meta.busy}>
                  {tr("查询规则")}
                </Button>
              </div>
              {match && (
                <span role="status" className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                  {[
                    isBlock(match.decision ?? "") ? tr("拦截") : tr("放行"),
                    !filter.enabled ? tr("过滤已关闭") : reasons[match.reason ?? ""] || safe(match.reason),
                    ...(match.matches ?? []).map((n) => name(data, slot(n))),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
            </form>
          </Section>
          {dialog && (
            <Install
              data={data}
              target={dialog.key}
              replace={dialog.replace}
              available={free.length}
              disabled={safeMode || !!meta.busy}
              close={() => setDialog(undefined)}
              refresh={changed}
            />
          )}
          <ConfirmDialog
            open={!!ask}
            danger
            title={ask?.action === "undo" ? tr("恢复上一版规则？") : tr("删除「{0}」？", ask ? name(data, ask.key) : "")}
            description={
              ask?.action === "undo" ? tr("将恢复上一次修改前的列表配置。") : tr("会移除这份列表及其例外，保留手动添加的黑白名单。")
            }
            onCancel={() => setAsk(undefined)}
            onConfirm={() => {
              if (ask) change(ask.action, ask.key);
              setAsk(undefined);
            }}
          />
        </>
      )}
      <ManualLists
        safeMode={safeMode}
        changed={async () => {
          setMatch(undefined);
          await refresh();
        }}
      />
    </>
  );
}

function ManualLists({ safeMode, changed }: { safeMode: boolean; changed: () => Promise<void> }) {
  const compact = useCompactLayout();
  const rules = useRead<Manual>("adblock/manual", 30_000);
  const [list, setList] = useState<ListName>("whitelist");
  const [input, setInput] = useState({ whitelist: "", blacklist: "" });
  const [search, setSearch] = useState("");
  const { busy, run, notice } = useAction();
  const tokens = input[list].match(/[^,;，；\s]+/gu) ?? [];
  const domains = Array.from(new Set(tokens.map(clean)));
  const names = (rules.data?.[list] ?? []).filter((n) => n.includes(clean(search))).sort();
  const locked = safeMode || !!busy;
  function update(remove?: string) {
    if (locked || (!remove && !domains.length)) return;
    void run(
      list,
      async () => {
        try {
          if (remove) await request("adblock/" + list + "/" + encodeURIComponent(remove), "DELETE");
          else {
            await addDomains(list, domains);
            setInput((prev) => ({ ...prev, [list]: "" }));
            setSearch("");
          }
        } finally {
          await Promise.all([rules.refresh(), changed()]);
        }
      },
      tr("名单已更新"),
    );
  }
  return (
    <Section title={tr("手动名单")} note={tr("白名单优先放行，黑名单拦截。添加同一域名会将它从另一份名单移出。")}>
      <Reading source={rules} />
      {notice}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <CapsuleSeg<ListName>
          ariaLabel={tr("手动名单")}
          value={list}
          className={compact ? "grid w-full grid-cols-2" : ""}
          onChange={(v) => {
            setList(v);
            setSearch("");
          }}
          options={(
            [
              ["whitelist", tr("白名单")],
              ["blacklist", tr("黑名单")],
            ] as const
          ).map(([id, label]) => ({
            id,
            label: rules.data ? label + " · " + (rules.data[id]?.length ?? 0) : label,
            disabled: !!busy,
          }))}
        />
        <input
          type="search"
          className="u5-input w-full sm:max-w-xs"
          aria-label={tr("搜索名单")}
          placeholder={tr("搜索名单")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <textarea
          className="u5-input min-w-0 flex-1"
          rows={2}
          aria-label={tr("批量添加域名")}
          placeholder={tr("多个域名用空格、逗号或换行分隔，Ctrl / ⌘ + Enter 添加")}
          disabled={locked}
          value={input[list]}
          onChange={(e) => setInput({ ...input, [list]: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              update();
            }
          }}
        />
        <Button variant="primary" fullWidth={compact} disabled={locked || !domains.length} onClick={() => update()}>
          {domains.length > 1 ? tr("添加 {0} 个", domains.length) : tr("添加")}
        </Button>
      </div>
      <div className={lines + " max-h-80 overflow-auto"}>
        {names.map((d) => (
          <div key={d} className="flex min-h-[44px] items-center justify-between gap-3 py-2">
            <div className="min-w-0 flex-1">
              <Domain name={d} />
            </div>
            <Button variant="danger" disabled={locked} onClick={() => update(d)}>
              {tr("移除")}
            </Button>
          </div>
        ))}
        {rules.data && !names.length && <Empty>{tr("暂无匹配域名")}</Empty>}
      </div>
    </Section>
  );
}
