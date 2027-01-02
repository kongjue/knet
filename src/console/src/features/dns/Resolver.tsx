import { useState } from "react";
import { IconChevronDown } from "../../components/v5/KubaiIcons";
import { Button, ToggleSwitch } from "../../components/ui/Primitives";
import { ConfirmDialog } from "../../components/v5/ConsolePrimitives";
import { tr } from "../../i18n";
import { Banner, Section, SettingRow, useAction } from "../zte/ui";
import { count, pct, request, safe, stamp, useRead } from "./api";
import { Reading, Select, muted, row } from "./shared";
import {
  asUpstream,
  checkConfig,
  difference,
  same,
  strategies,
  unusable,
  wan2SkipsLocalDns,
  type Cache,
  type Config,
  type Probe,
  type ResolverStatus,
  type Upstream,
} from "./resolverModel";
import { Hosts } from "./Hosts";
import { Upstreams } from "./Upstreams";

function CacheStats({ cache }: { cache: Cache }) {
  return (
    <span className={muted + " u5-mono"}>
      {tr("缓存 {0} / {1} 条", count(cache.entries), count(cache.capacity))}
      {!!(cache.hits + cache.misses) && " · " + tr("命中率 {0}", pct(cache.hit_rate))}
    </span>
  );
}

type Edit = (patch: Partial<Config>) => void;
function Advanced({
  c,
  data,
  edit,
  ceiling,
  clearRefresh,
}: {
  c: Config;
  data: ResolverStatus;
  edit: Edit;
  ceiling: number;
  clearRefresh: () => Promise<void>;
}) {
  const clear = useAction();
  const numeric = (key: "cache_size" | "min_ttl" | "max_ttl" | "auto_probe_hours", label: string, min: number, max: number) => (
    <label className="flex flex-col gap-1">
      <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">{label}</span>
      <input
        aria-label={label}
        className="u5-input u5-mono"
        type="number"
        min={min}
        max={max}
        step={1}
        value={Number.isFinite(c[key]) ? c[key] : ""}
        onChange={(e) => {
          const n = e.target.valueAsNumber;
          edit(key === "auto_probe_hours" && n === 0 ? { auto_probe_hours: 0, auto_apply: false } : { [key]: n });
        }}
      />
      <span className={muted + " u5-mono"}>
        {min} – {max}
      </span>
    </label>
  );
  function toggle(
    key: "stock_fallback" | "cache_enabled" | "anti_pollution" | "anti_dot" | "quic_reject" | "auto_apply",
    label: string,
    note: string,
  ) {
    return (
      <SettingRow label={label} note={note}>
        <ToggleSwitch ariaLabel={label} checked={c[key]} onChange={() => edit({ [key]: !c[key] })} />
      </SettingRow>
    );
  }
  const outcome: Record<string, string> = {
    applied: tr("已采用推荐"),
    kept: tr("无需切换"),
    skipped: tr("已跳过"),
    failed: tr("测速或切换失败"),
    probed: tr("已完成测速"),
  };
  return (
    <Section>
      <details className="group">
        <summary className="flex min-h-[40px] items-center justify-between gap-2">
          <span className="u5-sec-title">{tr("高级设置")}</span>
          <IconChevronDown size={15} className="shrink-0 text-[var(--u5-ink-3)] transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-2">
          {toggle("stock_fallback", tr("回落到运营商 DNS"), tr("自选上游都失败时继续解析，查询可能不再加密。"))}
          {toggle(
            "anti_pollution",
            tr("防污染"),
            data.proxy_ready
              ? tr("自动优选时也考虑扩展加密上游，测速会增加网络开销。")
              : tr("扩展上游需要代理支持，当前不可用。开启只会保留偏好，支持后会增加测速开销。"),
          )}
          {toggle(
            "anti_dot",
            tr("防止 DoT 绕过过滤"),
            tr("限制受管设备通过 TCP 853 端口自行解析，强制使用私人 DNS 的设备可能无法联网。"),
          )}
          {toggle("quic_reject", tr("拒绝 QUIC"), tr("阻止插件接管范围内的 IPv4 UDP 443 流量，应用可能改用 TCP 或连接失败。"))}
          {toggle("cache_enabled", tr("缓存解析结果"), tr("重复查询更快，但会占用内存，地址变化也可能稍后才生效。"))}
          <SettingRow label={tr("解析缓存")} note={<CacheStats cache={data.cache} />}>
            <Button
              disabled={!!clear.busy}
              onClick={() =>
                void clear.run(
                  "cache",
                  async () => {
                    await request("dns/cache/clear", "POST");
                    await clearRefresh();
                  },
                  tr("已清空 DNS 缓存"),
                )
              }
            >
              {tr("清空缓存")}
            </Button>
          </SettingRow>
          {clear.notice}
          {c.cache_enabled && (
            <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
              {numeric("cache_size", tr("容量（条）"), 256, ceiling)}
              {numeric("min_ttl", tr("最短 TTL（秒）"), 0, 300)}
              {numeric("max_ttl", tr("最长 TTL（秒）"), 30, 86400)}
            </div>
          )}
          <div className="mt-4 grid gap-3 border-t border-[var(--u5-hairline)] pt-4 md:grid-cols-[200px_1fr]">
            {numeric("auto_probe_hours", tr("自动测速间隔（小时）"), 0, 168)}
            <div>
              <p className={muted}>{tr("定期检查上游速度，会产生少量流量。填 0 关闭，仅用运营商 DNS 时跳过。")}</p>
              {c.auto_probe_hours > 0 &&
                toggle("auto_apply", tr("自动切换上游"), tr("根据测速结果替换当前选择，全家的解析服务可能随之变化。"))}
            </div>
          </div>
          <p className={muted + " mt-2"}>
            {[
              data.auto_probe_running && tr("测速中…"),
              data.last_auto_probe_at && tr("上次测速 {0}", stamp(data.last_auto_probe_at)),
              data.last_auto_apply_status && outcome[data.last_auto_apply_status],
              data.last_auto_apply_at && tr("上次切换 {0}", stamp(data.last_auto_apply_at)),
              data.next_auto_probe_at && tr("下次测速 {0}", stamp(data.next_auto_probe_at)),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {data.last_auto_apply_summary && <p className={muted}>{safe(data.last_auto_apply_summary)}</p>}
        </div>
      </details>
    </Section>
  );
}

export function Resolver({ safeMode }: { safeMode: boolean }) {
  const [editing, setEditing] = useState(false);
  const source = useRead<ResolverStatus>("dns", 30_000, editing);
  return (
    <>
      <Reading source={source} />
      {source.data && (
        <div
          className="contents"
          onFocusCapture={(e) => setEditing(!!e.target.closest("[role=dialog]"))}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setEditing(false);
          }}
        >
          <Editor data={source.data} reload={source.refresh} put={source.put} safeMode={safeMode} />
        </div>
      )}
    </>
  );
}

function Editor({
  data,
  reload,
  put,
  safeMode,
}: {
  data: ResolverStatus;
  reload: () => Promise<void>;
  put: (d: ResolverStatus) => void;
  safeMode: boolean;
}) {
  const [draft, setDraft] = useState<{ base: Config; current: Config }>();
  const [remember, setRemember] = useState<Upstream[]>([]);
  const [wan1, setWan1] = useState<Probe>();
  const [wan2, setWan2] = useState<Probe>();
  const [confirm, setConfirm] = useState(false);
  const [showNotice, setShowNotice] = useState(false);
  const save = useAction();
  const c = draft?.current ?? data.config;
  const base = draft?.base ?? data.config;
  const patch = difference(base, c);
  const dw = data.dual_wan_dns;
  const mode = c.dual_wan_mode ?? dw?.mode ?? "auto";
  const auto = mode === "auto";
  const skipsWan2 = wan2SkipsLocalDns({ ...data, config: c });
  const second = auto ? c.upstreams : (c.wan2_upstreams ?? []);
  const ceiling = data.cache_ceiling || 8192;
  const problem = checkConfig(c, ceiling);
  const warning = unusable(c.upstreams, data.upstreams_health, wan1)
    ? tr("主线路的全部自选上游均不可用，请重新测速或更换上游。")
    : dw?.active && !skipsWan2 && unusable(second, dw.upstreams_health ?? [], wan2)
      ? tr("第二条线路的全部自选上游均不可用，请重新测速或更换上游。")
      : "";
  const impact = tr("更改将影响全家使用路由器 DNS 的设备。上游失效或防绕过设置不兼容时，部分设备可能无法打开网页。");
  const caption =
    !data.running || !data.dns_capture_active
      ? tr("本地 DNS 未接管")
      : data.resolver_active
        ? tr("正在使用自选上游")
        : tr("正在使用运营商 DNS");
  function edit(fields: Partial<Config>) {
    setShowNotice(false);
    const current = { ...c, ...fields };
    setDraft(same(current, base) ? undefined : { base, current });
  }
  function setPrimary(list: Upstream[]) {
    if (list.length) edit({ upstreams: list });
    else {
      setRemember(c.upstreams);
      edit({ upstreams: [], stock_fallback: true, anti_pollution: false });
    }
  }
  function restore() {
    const presets = data.presets.filter(
      (p) => p.tags?.includes("推荐") && p.address.startsWith("https://") && p.role === "domestic",
    );
    const choices = presets.length ? presets : data.presets;
    setPrimary(remember.length ? remember : choices.slice(0, 2).map(asUpstream));
  }
  function apply() {
    setConfirm(false);
    setShowNotice(true);
    void save.run(
      "save",
      async () => {
        const latest = await request<ResolverStatus>("dns");
        put(latest);
        const changed = (Object.keys(patch) as (keyof Config)[]).some(
          (k) => !same(latest.config[k], base[k]) && !same(latest.config[k], c[k]),
        );
        if (changed) throw new Error(tr("编辑期间路由器上的同一项已改变。已保留草稿，请核对后放弃草稿并重新编辑。"));
        const result = await request<ResolverStatus>("dns", "PATCH", patch);
        put(result);
        setDraft(undefined);
        setWan1(undefined);
        setWan2(undefined);
      },
      tr("DNS 设置已保存"),
    );
  }
  const strategyNote =
    c.strategy === "race"
      ? tr("同时询问前两台，先返回的结果优先，会多发一次查询。")
      : c.strategy === "fastest"
        ? tr("优先选最近响应快的服务器，超时时尝试备用。")
        : tr("按列表顺序查询，前一台失败才换下一台。");

  return (
    <>
      {!draft && showNotice && save.notice}
      {data.last_error && <Banner tone="bad">{safe(data.last_error)}</Banner>}
      <fieldset disabled={safeMode || !!save.busy} className="contents">
        <Section first>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                <h2 className="u5-sec-title">{tr("上游 DNS")}</h2>
                <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{caption}</span>
              </div>
              <p className="mt-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                {tr("DoH 和 DoT 加密查询，UDP 为明文；编辑和测速仅写入草稿，保存后生效。")}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="hidden text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] sm:inline">{tr("自选上游")}</span>
              <ToggleSwitch
                ariaLabel={tr("自选上游")}
                checked={!!c.upstreams.length}
                disabled={!c.upstreams.length && !remember.length && !data.presets.length}
                onChange={() => (c.upstreams.length ? setPrimary([]) : restore())}
              />
            </div>
          </div>

          <div className="border-t border-[var(--u5-hairline)]">
            <SettingRow label={tr("查询策略")} note={strategyNote}>
              <Select
                label={tr("查询策略")}
                value={c.strategy}
                options={strategies}
                change={(v) => edit({ strategy: v as Config["strategy"] })}
              />
            </SettingRow>
          </div>

          <Upstreams
            wan="wan1"
            list={c.upstreams}
            change={setPrimary}
            presets={data.presets}
            health={data.upstreams_health}
            test={wan1}
            measured={setWan1}
            stock={c.stock_fallback ? data.effective_stock : undefined}
          />
        </Section>
        {dw?.active && (
          <Section>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                  <h2 className="u5-sec-title">{tr("第二条线路 DNS")}</h2>
                  <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                    {tr("绑定 {0} 台设备", dw.wan2_bound_count)}
                  </span>
                </div>
                <p className="mt-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                  {skipsWan2
                    ? tr("绑定第二条线路的设备将跳过本地 DNS 优选和过滤。")
                    : auto
                      ? tr("共用主线路的服务器，通过第二条线路查询并单独缓存。")
                      : tr("仅绑定第二条线路的设备使用下方列表。")}
                </p>
              </div>
              <Select
                label={tr("第二条线路模式")}
                value={mode}
                options={{ auto: tr("共用上游"), custom: tr("单独设置"), stock: tr("运营商直连") }}
                change={(v) =>
                  edit({
                    dual_wan_mode: v as Config["dual_wan_mode"],
                    ...(v === "custom" && !c.wan2_upstreams?.length ? { wan2_upstreams: c.upstreams } : {}),
                  })
                }
              />
            </div>
            {!skipsWan2 && (
              <>
                {!c.upstreams.length && <Banner tone="warn">{tr("需要先在主线路开启自选上游，第二条线路的优选才会运行。")}</Banner>}
                <div className={row + " text-[length:var(--u5-fs-sm)]"}>
                  {dw.wan2_iface && <span className="u5-mono font-medium">{dw.wan2_iface}</span>}
                  <span>{dw.wan2_active ? tr("当前已运行") : tr("当前未运行")}</span>
                  {dw.cache && <CacheStats cache={dw.cache} />}
                </div>
                <Upstreams
                  wan="wan2"
                  list={second}
                  change={(next) => edit({ wan2_upstreams: next })}
                  presets={data.presets}
                  health={dw.upstreams_health ?? []}
                  test={wan2}
                  measured={setWan2}
                  readOnly={auto}
                  stock={c.stock_fallback ? dw.wan2_stock_dns?.join(", ") : undefined}
                />
              </>
            )}
          </Section>
        )}
        <Advanced c={c} data={data} edit={edit} ceiling={ceiling} clearRefresh={reload} />
        <Hosts hosts={c.hosts} change={(hosts) => edit({ hosts })} />
      </fieldset>
      {draft && (
        <div className="dns-save">
          {showNotice && save.notice}
          {(problem || warning) && <Banner tone="bad">{problem || warning}</Banner>}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <strong className="font-medium">{tr("有未保存的修改")}</strong>
              <p className={muted}>{impact}</p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:items-center">
              <Button
                disabled={!!save.busy}
                onClick={() => {
                  setShowNotice(false);
                  setDraft(undefined);
                  setWan1(undefined);
                  setWan2(undefined);
                }}
              >
                {tr("放弃草稿")}
              </Button>
              <Button variant="primary" disabled={safeMode || !!save.busy || !!problem || !!warning} onClick={() => setConfirm(true)}>
                {save.busy ? tr("正在保存…") : tr("保存并应用")}
              </Button>
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={confirm}
        title={tr("应用这份 DNS 设置？")}
        description={impact}
        confirmLabel={tr("确认应用")}
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          if (!safeMode && !problem && !warning) apply();
          else setConfirm(false);
        }}
      >
        <div className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          {strategies[c.strategy]} ·{" "}
          {c.upstreams
            .filter((u) => u.enabled)
            .map((u) => safe(u.name))
            .join("、") || tr("运营商 DNS")}
        </div>
        {!c.stock_fallback && <Banner tone="warn">{tr("未开启运营商回落。上游都失败时将无法解析，请先确认测速结果。")}</Banner>}
      </ConfirmDialog>
    </>
  );
}
