import { useEffect, useMemo, useState } from "react";
import { HardwareGlyph } from "../../components/HardwareGlyph";
import { Button, ToggleSwitch } from "../../components/ui/Primitives";
import { CapsuleSeg, ConfirmDialog } from "../../components/v5/ConsolePrimitives";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { localeTag, tr } from "../../i18n";
import { telemetryStore } from "../../store/telemetryStore";
import { Banner, Empty, Section, useAction } from "../zte/ui";
import {
  addDomains,
  clean,
  count,
  isBlock,
  pct,
  reasons,
  request,
  safe,
  stamp,
  useRead,
  type Entry,
  type Feeds,
  type Filter,
  type ListName,
  type Manual,
} from "./api";
import {
  formatRestoreClock,
  isAdblockBypassActive,
  isDirectCleanDevice,
  patchDeviceAdblock,
  type RawAdblockDevice,
} from "./deviceAdblock";
import { Client, Dialog, Domain, NavRow, Reading, Select, lines, muted, row, useClients, type OpenClient } from "./shared";

const logPath = "adblock/logs?limit=500";
type Logs = { entries: Entry[] | null };
type DevicesResp = { devices: RawAdblockDevice[] | null };

function rank(entries: Entry[], key: (e: Entry) => string) {
  const groups = new Map<string, number>();
  for (const entry of entries) {
    if (!isBlock(entry.action)) continue;
    const name = key(entry);
    if (name) groups.set(name, (groups.get(name) ?? 0) + 1);
  }
  return [...groups].sort((a, b) => b[1] - a[1]).slice(0, 10);
}

function Countdown({ filter, refresh }: { filter: Filter; refresh: () => Promise<void> }) {
  const [left, setLeft] = useState(filter.pause_remaining_seconds);
  useEffect(() => {
    const end = Date.now() + filter.pause_remaining_seconds * 1000;
    const timer = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft(seconds);
      if (!seconds) {
        clearInterval(timer);
        if (!document.hidden) void refresh();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [filter.pause_remaining_seconds, refresh]);
  return (
    <span className="u5-mono text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-warn)]">
      {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
    </span>
  );
}

function BypassDevicesSection({
  safeMode,
  open,
}: {
  safeMode: boolean;
  open: OpenClient;
}) {
  const devicesSource = useRead<DevicesResp>("devices", 15_000);
  const clients = useClients();
  const { busy, run, notice } = useAction();
  const [adding, setAdding] = useState(false);
  const [selectedMac, setSelectedMac] = useState("");
  const [duration, setDuration] = useState<"60" | "forever">("60");
  const [now, setNow] = useState(() => Date.now());

  const allDevices = useMemo(
    () => (devicesSource.data?.devices ?? []).filter((d) => d.mac && !d.internal && !d.is_mesh_node),
    [devicesSource.data],
  );

  const bypassed = useMemo(
    () => allDevices.filter((d) => isAdblockBypassActive(d, now)),
    [allDevices, now],
  );

  const eligible = useMemo(
    () =>
      allDevices.filter((d) => !isAdblockBypassActive(d, now) && !isDirectCleanDevice(d)),
    [allDevices, now],
  );

  // Auto-refresh when the soonest temporary bypass expires.
  useEffect(() => {
    const soonest = bypassed
      .map((d) => d.adblock_bypass_until ?? 0)
      .filter((t) => t > 0)
      .sort((a, b) => a - b)[0];
    if (!soonest) return;
    const ms = Math.max(1000, soonest * 1000 - Date.now() + 1200);
    const t = window.setTimeout(() => {
      setNow(Date.now());
      void devicesSource.refresh();
    }, Math.min(ms, 2_147_483_647));
    return () => clearTimeout(t);
  }, [bypassed, devicesSource]);

  function openAdd() {
    setSelectedMac(eligible[0]?.mac.toLowerCase() ?? "");
    setDuration("60");
    setAdding(true);
  }

  function restore(mac: string) {
    void run(
      "restore-" + mac,
      async () => {
        await patchDeviceAdblock(mac, false);
        await devicesSource.refresh();
        void telemetryStore.refreshNow();
      },
      tr("已恢复广告过滤"),
    );
  }

  async function confirmAdd() {
    if (!selectedMac) return;
    const ok = await run(
      "add-bypass",
      async () => {
        await patchDeviceAdblock(selectedMac, true, duration === "60" ? 60 : undefined);
        await devicesSource.refresh();
        void telemetryStore.refreshNow();
      },
      duration === "60" ? tr("已临时关闭这台设备的广告过滤") : tr("已关闭这台设备的广告过滤"),
    );
    if (ok) setAdding(false);
  }

  const labelOf = (d: RawAdblockDevice) => {
    const c = clients.get(d.mac.toLowerCase());
    return c?.alias || c?.name || d.alias || d.hostname || d.ip || d.mac;
  };

  return (
    <Section
      title={tr("不过滤的设备")}
      meta={bypassed.length > 0 ? tr("{0} 台", bypassed.length) : false}
      actions={
        <Button disabled={safeMode || !!busy || !eligible.length} onClick={openAdd}>
          {tr("添加设备")}
        </Button>
      }
    >
      {devicesSource.error && <Reading source={devicesSource} />}
      {notice}
      {!devicesSource.data && !devicesSource.error ? (
        <p className={muted}>{tr("正在读取…")}</p>
      ) : bypassed.length === 0 ? (
        <p className={muted}>{tr("所有使用本地 DNS 的设备都在过滤中。")}</p>
      ) : (
        <div className={lines}>
          {bypassed.map((d) => {
            const mac = d.mac.toLowerCase();
            const client = clients.get(mac);
            const name = labelOf(d);
            const statusText = d.adblock_bypass_until
              ? tr("{0} 自动恢复", formatRestoreClock(d.adblock_bypass_until))
              : tr("一直关闭");
            return (
              <div key={mac} className="flex min-h-[52px] items-center justify-between gap-3 py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <HardwareGlyph
                    kind={client?.kind ?? "iot"}
                    model={[client?.model, client?.name, name].filter(Boolean).join(" ")}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    {client ? (
                      <button
                        type="button"
                        onClick={() => open(client.id)}
                        className="block max-w-full truncate text-left text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)] hover:text-[var(--u5-blue)] hover:underline"
                        title={name}
                      >
                        {name}
                      </button>
                    ) : (
                      <div className="truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]" title={name}>
                        {name}
                      </div>
                    )}
                    <div className="u5-mono mt-0.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      {statusText}
                    </div>
                  </div>
                </div>
                <Button disabled={safeMode || !!busy} onClick={() => restore(mac)}>
                  {tr("恢复过滤")}
                </Button>
              </div>
            );
          })}
        </div>
      )}
      {adding && (
        <Dialog title={tr("添加不过滤的设备")} close={() => setAdding(false)} busy={!!busy}>
          <div className={muted}>{tr("选择要跳过广告过滤的设备，可设置 1 小时后自动恢复或一直关闭。")}</div>
          <div className={lines + " max-h-[42dvh] overflow-y-auto"}>
            {eligible.map((d) => {
              const mac = d.mac.toLowerCase();
              const client = clients.get(mac);
              const name = labelOf(d);
              const active = selectedMac === mac;
              return (
                <button
                  key={mac}
                  type="button"
                  onClick={() => setSelectedMac(mac)}
                  className={`flex min-h-[48px] w-full items-center gap-2.5 px-2 py-2.5 text-left transition-colors ${
                    active ? "bg-[var(--u5-selected)] text-[var(--u5-blue)]" : "hover:bg-[var(--u5-hover)]"
                  }`}
                >
                  <HardwareGlyph
                    kind={client?.kind ?? "iot"}
                    model={[client?.model, client?.name, name].filter(Boolean).join(" ")}
                    size="sm"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[length:var(--u5-fs-base)] font-medium">{name}</span>
                    <span className="u5-mono block truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      {d.ip || d.mac}
                    </span>
                  </span>
                  <span
                    className={`size-4 shrink-0 rounded-full border ${
                      active ? "border-[5px] border-[var(--u5-blue)] bg-[var(--u5-surface)]" : "border-[var(--u5-border-strong)]"
                    }`}
                  />
                </button>
              );
            })}
            {!eligible.length && <Empty>{tr("没有可添加的设备")}</Empty>}
          </div>
          <div className="flex flex-col gap-2 pt-1">
            <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">{tr("关闭时长")}</span>
            <CapsuleSeg<"60" | "forever">
              ariaLabel={tr("关闭时长")}
              value={duration}
              onChange={setDuration}
              className="grid w-full grid-cols-2"
              options={[
                { id: "60", label: tr("关 1 小时") },
                { id: "forever", label: tr("一直关闭") },
              ]}
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button onClick={() => setAdding(false)}>{tr("取消")}</Button>
            <Button variant="primary" disabled={!selectedMac || !!busy} onClick={() => void confirmAdd()}>
              {tr("确认关闭过滤")}
            </Button>
          </div>
        </Dialog>
      )}
    </Section>
  );
}

function RankSection({
  title,
  entriesCount,
  items,
  isDevice,
  compact,
  clients,
  open,
}: {
  title: string;
  entriesCount: number;
  items: Array<[string, number]>;
  isDevice: boolean;
  compact: boolean;
  clients: ReturnType<typeof useClients>;
  open: OpenClient;
}) {
  const [expanded, setExpanded] = useState(false);
  const canCollapse = compact && items.length > 5;
  const shown = canCollapse && !expanded ? items.slice(0, 5) : items;

  return (
    <Section title={title} meta={tr("最近 {0} 条查询", entriesCount)}>
      <div className={lines}>
        {shown.map(([name, n], index) => (
          <div key={name} className="grid min-h-11 grid-cols-[18px_minmax(0,1fr)_20%_40px] items-center gap-2 py-2">
            <span className={muted + " u5-mono"}>{index + 1}</span>
            {isDevice ? <Client device={clients.get(name)} fallback={name} open={open} /> : <Domain name={name} />}
            <div className="dns-bar">
              <span style={{ width: pct(n / items[0][1]) }} />
            </div>
            <span className="u5-mono text-right text-[length:var(--u5-fs-sm)]">{n}</span>
          </div>
        ))}
        {!items.length && <Empty>{tr("暂无拦截记录")}</Empty>}
      </div>
      {canCollapse && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="flex min-h-[40px] w-full items-center justify-center rounded-[var(--u5-r-ctrl)] text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:bg-[var(--u5-hover)]"
        >
          {expanded ? tr("收起") : tr("展开全部（共 {0} 条）", items.length)}
        </button>
      )}
      {isDevice && <span className={muted}>{tr("未确认设备身份的查询按 IP 单独统计。")}</span>}
    </Section>
  );
}

export function FilterTab({
  filter: f,
  refresh,
  safeMode,
  open,
  select,
  devices,
  plugins,
}: {
  filter: Filter;
  refresh: () => Promise<void>;
  safeMode: boolean;
  open: OpenClient;
  select: (t: string) => void;
  devices: () => void;
  plugins: () => void;
}) {
  const compact = useCompactLayout();
  const logs = useRead<Logs>(logPath, 15_000);
  const feeds = useRead<Feeds>("feeds/adblock", 60_000);
  const clients = useClients();
  const { run, busy, notice } = useAction();
  const [minutes, setMinutes] = useState(5);
  const [ask, setAsk] = useState<"off" | "pause">();
  const total = f.allowed_today + f.blocked_today;
  const meta = feeds.data?.meta;
  const noRules = !f.blocklist_domains && !f.blacklist_domains;
  const inactive = !f.enabled || safeMode || !f.capture_active || !f.real_running || !!f.last_error || noRules;
  const label = !f.enabled
    ? tr("过滤已关闭")
    : safeMode
      ? tr("安全模式")
      : f.last_error
        ? tr("规则应用失败")
        : !f.capture_active
          ? tr("未接管 DNS")
          : f.paused
            ? tr("过滤已暂停")
            : !f.real_running
              ? tr("过滤未运行")
              : noRules
                ? tr("尚未添加过滤规则")
                : tr("域名过滤运行中");

  function change(key: "on" | "off" | "pause" | "resume") {
    setAsk(undefined);
    void run(
      key,
      async () => {
        if (key === "on" || key === "off") await request("adblock", "PATCH", { enabled: key === "on" });
        else await request("adblock/" + key, "POST", key === "pause" ? { minutes } : undefined);
        await refresh();
      },
      { on: tr("过滤已开启"), off: tr("过滤已关闭"), pause: tr("过滤已暂停"), resume: tr("过滤已恢复") }[key],
    );
  }

  const entries = logs.data?.entries ?? [];
  const domains = rank(entries, (e) => clean(e.domain));
  const byDevice = rank(entries, (e) => e.device_mac?.toLowerCase() || e.client);
  const rulesMeta = meta
    ? [
        tr("{0} 条", count(meta.merged_rules)),
        !meta.auto_refresh
          ? tr("自动更新关")
          : meta.next_refresh
            ? tr("下次 {0}", stamp(meta.next_refresh))
            : tr("暂无更新计划"),
      ].join(" · ")
    : undefined;

  return (
    <>
      <Section first>
        {/* Row 1: status dot + title on left, master switch always pinned to right */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="u5-sec-title flex items-center gap-2">
              <i
                className="size-2 shrink-0 rounded-full"
                style={{ background: f.paused || inactive ? "var(--u5-warn)" : "var(--u5-ok)" }}
              />
              <span className="truncate">{label}</span>
            </h2>
            <p className="mt-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
              {tr("对使用路由器 DNS 的设备生效。")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {/* Desktop inline pause controls next to switch */}
            {!compact &&
              f.enabled &&
              (f.paused ? (
                <>
                  <Countdown filter={f} refresh={refresh} />
                  <Button variant="primary" disabled={!!busy || safeMode} onClick={() => change("resume")}>
                    {tr("立即恢复")}
                  </Button>
                </>
              ) : (
                <>
                  <Select
                    label={tr("暂停时长")}
                    value={minutes}
                    change={(v) => setMinutes(+v)}
                    options={{ 5: tr("5 分钟"), 15: tr("15 分钟"), 30: tr("30 分钟"), 60: tr("60 分钟") }}
                  />
                  <Button disabled={!!busy || inactive} onClick={() => setAsk("pause")}>
                    {tr("暂停过滤##动作")}
                  </Button>
                </>
              ))}
            <ToggleSwitch
              ariaLabel={tr("域名过滤总开关")}
              checked={f.enabled}
              disabled={safeMode || !!busy}
              onChange={() => (f.enabled ? setAsk("off") : change("on"))}
            />
          </div>
        </div>

        {/* Mobile Row 2: aligned pause duration + button */}
        {compact && f.enabled && (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            {f.paused ? (
              <>
                <div className="flex items-center gap-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                  <span>{tr("暂停剩余")}</span>
                  <Countdown filter={f} refresh={refresh} />
                </div>
                <Button variant="primary" disabled={!!busy || safeMode} onClick={() => change("resume")}>
                  {tr("立即恢复")}
                </Button>
              </>
            ) : (
              <>
                <Select
                  label={tr("暂停时长")}
                  value={minutes}
                  change={(v) => setMinutes(+v)}
                  className="!w-full"
                  options={{ 5: tr("5 分钟"), 15: tr("15 分钟"), 30: tr("30 分钟"), 60: tr("60 分钟") }}
                />
                <Button disabled={!!busy || inactive} onClick={() => setAsk("pause")}>
                  {tr("暂停过滤##动作")}
                </Button>
              </>
            )}
          </div>
        )}

        {notice}
        {f.last_error && <Banner tone="bad">{safe(f.last_error)}</Banner>}

        {/* Compact 2x2 KPI strip on mobile, 4 columns on tablet/desktop */}
        <div className="dns-kpi-grid">
          <div className="dns-kpi-cell">
            <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("今日拦截")}</div>
            <div className="u5-mono truncate text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-bad)]">
              {count(f.blocked_today)}
            </div>
          </div>
          <div className="dns-kpi-cell">
            <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("今日放行")}</div>
            <div className="u5-mono truncate text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ok)]">
              {count(f.allowed_today)}
            </div>
          </div>
          <div className="dns-kpi-cell">
            <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("拦截比例")}</div>
            <div className="u5-mono truncate text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">
              {total ? pct(f.blocked_today / total) : "—"}
            </div>
          </div>
          <div className="dns-kpi-cell">
            <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("今日解析失败")}</div>
            <div className="flex items-baseline gap-1.5 min-w-0">
              <span className="u5-mono text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">
                {count(f.errors_today)}
              </span>
              {f.recovered_today > 0 && (
                <span className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                  {tr("恢复 {0}", count(f.recovered_today))}
                </span>
              )}
            </div>
          </div>
        </div>

        {feeds.error && <Reading source={feeds} />}

        {/* Clickable list rows replacing scattered text links */}
        <div className="divide-y divide-[var(--u5-hairline)] border-t border-[var(--u5-hairline)]">
          <NavRow label={tr("过滤规则")} meta={rulesMeta ?? tr("管理规则")} onClick={() => select("lists")} />
          <NavRow
            label={tr("查询记录")}
            meta={logs.data ? tr("最近 {0} 条", entries.length) : undefined}
            onClick={() => select("log")}
          />
        </div>
      </Section>

      <BypassDevicesSection safeMode={safeMode} open={open} />

      <Reading source={logs} />
      {logs.data && (
        <div className="grid gap-4 lg:grid-cols-2 lg:gap-9">
          <RankSection
            title={tr("拦截最多的域名")}
            entriesCount={entries.length}
            items={domains}
            isDevice={false}
            compact={compact}
            clients={clients}
            open={open}
          />
          <RankSection
            title={tr("拦截最多的设备")}
            entriesCount={entries.length}
            items={byDevice}
            isDevice
            compact={compact}
            clients={clients}
            open={open}
          />
        </div>
      )}

      {/* Grouped navigation rows preserving all three destinations without loose footer links */}
      <Section title={tr("相关管理")}>
        <div className="divide-y divide-[var(--u5-hairline)] lg:grid lg:grid-cols-3 lg:gap-4 lg:divide-y-0">
          <div className="lg:rounded-[var(--u5-r-md)] lg:border lg:border-[var(--u5-hairline)] lg:px-3.5">
            <NavRow label={tr("加密 DNS")} note={tr("上游服务器与自定义解析")} onClick={() => select("resolver")} />
          </div>
          <div className="lg:rounded-[var(--u5-r-md)] lg:border lg:border-[var(--u5-hairline)] lg:px-3.5">
            <NavRow label={tr("网络终端")} note={tr("查看全部设备与管控状态")} onClick={devices} />
          </div>
          <div className="lg:rounded-[var(--u5-r-md)] lg:border lg:border-[var(--u5-hairline)] lg:px-3.5">
            <NavRow label={tr("DNS 扩展插件")} note={tr("查看已安装的 DNS 相关插件")} onClick={plugins} />
          </div>
        </div>
      </Section>

      <ConfirmDialog
        open={!!ask}
        danger
        title={ask === "off" ? tr("关闭域名过滤？") : tr("暂停过滤 {0} 分钟？", minutes)}
        description={
          ask === "off"
            ? tr("全家使用本地 DNS 的设备将停止过滤，直到重新开启。已安装的规则和名单会保留。")
            : tr("全家使用本地 DNS 的设备将暂时停止过滤，到时自动恢复。")
        }
        confirmLabel={ask === "off" ? tr("确认关闭") : tr("确认暂停")}
        onCancel={() => setAsk(undefined)}
        onConfirm={() => ask && change(ask)}
      />
    </>
  );
}

const actions: Record<string, string> = {
  blocked: tr("规则拦截"),
  allowed: tr("放行"),
  paused: tr("暂停过滤"),
  whitelisted: tr("白名单放行"),
  blacklisted: tr("黑名单拦截"),
  nxdomain: tr("域名不存在"),
  error: tr("解析失败"),
};
const types: Record<number, string> = {
  1: "A",
  2: "NS",
  5: "CNAME",
  6: "SOA",
  12: "PTR",
  15: "MX",
  16: "TXT",
  28: "AAAA",
  33: "SRV",
  64: "SVCB",
  65: "HTTPS",
};
const failures: Record<number, string> = {
  1: tr("请求格式错误"),
  2: tr("上游解析失败"),
  4: tr("上游不支持"),
  5: tr("上游拒绝查询"),
};
// A blocking rule may return NXDOMAIN or REFUSED on purpose. For other
// queries keep the resolver response separate from the original policy.
function queryResult({ action, rcode }: Entry) {
  const rejection = isBlock(action);
  const failure = !rejection && (rcode !== 0 || action === "error");
  const category = failure ? (rcode === 3 ? "nxdomain" : "error") : action;
  const tone = rejection || category === "error" ? "bad" : category === "nxdomain" || category === "paused" ? "warn" : "ok";
  return { category, tone };
}

function Outcome({ e, inline = false }: { e: Entry; inline?: boolean }) {
  const { category: result, tone } = queryResult(e);
  const list = e.policy?.list;
  const detail = e.reason
    ? reasons[e.reason] || safe(e.reason)
    : result === "error"
      ? failures[e.rcode] || tr("错误码 {0}", e.rcode)
      : "";
  const policy =
    e.policy &&
    (e.policy.reason === "lan host"
      ? tr("本地解析")
      : !e.policy.filtering
        ? tr("当时过滤已关闭")
        : reasons[e.policy.reason ?? ""] || actions[e.policy.action]);
  const badge = (
    <span className="u5-badge" style={{ background: "var(--u5-" + tone + "-soft)", color: "var(--u5-" + tone + ")" }}>
      {actions[result] || result}
    </span>
  );
  if (inline) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-1.5 text-right">
        {badge}
        {detail && <span className={muted}>{detail}</span>}
      </div>
    );
  }
  return (
    <>
      {badge}
      {detail && <div className={muted + " mt-0.5"}>{detail}</div>}
      {policy && policy !== detail && <div className={muted}>{tr("当时策略 · {0}", policy)}</div>}
      {list && (
        <div className={muted}>
          {list.slot ? tr("列表 {0}", list.slot) : list.sources ? tr("{0} 份合并列表", list.sources) : ""}
          {" · "}
          {tr("第 {0} 版", list.generation)}
          {list.updated && " · " + stamp(list.updated)}
        </div>
      )}
    </>
  );
}

export function LogTab({ open, safeMode }: { open: OpenClient; safeMode: boolean }) {
  const compact = useCompactLayout();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState("");
  const [mac, setMac] = useState("");
  const [paused, setPaused] = useState(false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [limit, setLimit] = useState(100);
  const [confirm, setConfirm] = useState(false);
  const { busy, run, notice } = useAction();
  const clients = useClients();
  const manual = useRead<Manual>("adblock/manual", 60_000);
  const logs = useRead<Logs>(
    logPath + (mac ? "&device=" + encodeURIComponent(mac) : ""),
    10_000,
    paused || hover || focus || !!busy || confirm,
  );
  const entries = logs.data?.entries ?? [];
  const labels = Object.fromEntries([...clients].map(([key, d]) => [key, d.alias || d.name || d.mac]));
  const matched = entries
    .filter((e) => {
      const key = e.device_mac?.toLowerCase() ?? "";
      if (mac && key !== mac) return false;
      if (result === "allBlocked" ? !isBlock(e.action) : result && queryResult(e).category !== result) return false;
      return [e.domain, e.client, key, labels[key]].join(" ").toLowerCase().includes(query.trim().toLowerCase());
    })
    .reverse(); // The API returns the selected tail in chronological order.
  const white = new Set(manual.data?.whitelist?.map(clean));
  const black = new Set(manual.data?.blacklist?.map(clean));
  function add(domain: string, list: ListName) {
    void run(
      list,
      async () => {
        await addDomains(list, [domain]);
        await manual.refresh();
      },
      list === "whitelist" ? tr("{0} 已加入白名单", domain) : tr("{0} 已加入黑名单", domain),
    );
  }
  const toolbarButtons = (
    <>
      <Button disabled={!!busy} onClick={logs.refresh}>
        {tr("刷新")}
      </Button>
      <Button onClick={() => setPaused(!paused)}>{paused ? tr("恢复刷新") : tr("暂停刷新")}</Button>
      <Button variant="danger" disabled={!!busy} onClick={() => setConfirm(true)}>
        {tr("清空记录")}
      </Button>
    </>
  );
  return (
    <Section
      first
      title={tr("查询记录")}
      meta={tr("匹配 {0} 条", matched.length)}
      actions={!compact ? toolbarButtons : undefined}
    >
      {compact && <div className="grid grid-cols-3 gap-2">{toolbarButtons}</div>}
      <div className={compact ? "grid grid-cols-2 gap-2" : row}>
        <input
          type="search"
          className={`u5-input ${compact ? "col-span-2" : "basis-52 flex-1"}`}
          placeholder={tr("搜索域名、设备名或 IP")}
          aria-label={tr("搜索查询记录")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(100);
          }}
        />
        <Select
          label={tr("查询结果")}
          value={result}
          className={compact ? "!w-full" : ""}
          options={{ "": tr("全部结果"), allBlocked: tr("全部拦截"), ...actions }}
          change={(v) => {
            setResult(v);
            setLimit(100);
          }}
        />
        <Select
          label={tr("设备")}
          value={mac}
          className={compact ? "!w-full" : ""}
          options={{ "": tr("全部设备"), ...labels }}
          change={(v) => {
            setMac(v);
            setLimit(100);
          }}
        />
      </div>
      <div className={muted}>
        {mac ? tr("仅显示最近 500 条查询中能确认属于该设备的记录，含当时的策略。") : tr("最多保留最近 500 条查询。")}{" "}
        {paused ? tr("自动刷新已暂停。") : hover || focus ? tr("操作列表时暂缓刷新。") : tr("每 10 秒刷新一次。")}
      </div>
      <Reading source={logs} />
      <Reading source={manual} />
      {notice}
      {compact ? (
        <div
          className={lines}
          onFocus={() => setFocus(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false);
          }}
        >
          {matched.slice(0, limit).map((e, i) => {
            const domain = clean(e.domain);
            const device = clients.get(e.device_mac?.toLowerCase() ?? "");
            const metaLine = [
              types[e.qtype] || tr("类型 {0}", e.qtype),
              e.cached && tr("缓存"),
              e.elapsed_ms != null && e.elapsed_ms + " ms",
              e.retried && tr("已重试"),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <div key={e.time + i} className="flex flex-col gap-2 py-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <Domain name={e.domain} />
                  </div>
                  <time
                    title={stamp(e.time)}
                    className="u5-mono shrink-0 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]"
                  >
                    {new Date(e.time).toLocaleTimeString(localeTag(), { hour12: false })}
                  </time>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <Client open={open} device={device} fallback={e.client} />
                  </div>
                  <Outcome e={e} inline />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="u5-mono min-w-0 flex-1 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {metaLine}
                    {device && (device.alias || device.name) !== e.client ? " · " + e.client : ""}
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    {white.has(domain) ? (
                      <span className={muted}>{tr("已加白")}</span>
                    ) : (
                      <Button disabled={!!busy || safeMode} onClick={() => add(domain, "whitelist")}>
                        {tr("加白名单")}
                      </Button>
                    )}
                    {black.has(domain) ? (
                      <span className={muted}>{tr("已拉黑")}</span>
                    ) : (
                      <Button disabled={!!busy || safeMode} onClick={() => add(domain, "blacklist")}>
                        {tr("加黑名单")}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <table
            className="dns-table dns-log"
            onPointerEnter={(e) => setHover(e.pointerType === "mouse")}
            onPointerLeave={() => setHover(false)}
            onFocus={() => setFocus(true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false);
            }}
          >
            <thead>
              <tr>
                <th className="w-[88px]">{tr("时间")}</th>
                <th>{tr("域名")}</th>
                <th className="w-[21%]">{tr("设备")}</th>
                <th className="w-[17%]">{tr("结果")}</th>
                <th className="w-[176px]">{tr("操作")}</th>
              </tr>
            </thead>
            <tbody>
              {matched.slice(0, limit).map((e, i) => {
                const domain = clean(e.domain);
                const device = clients.get(e.device_mac?.toLowerCase() ?? "");
                return (
                  <tr key={e.time + i}>
                    <td className="u5-mono text-[var(--u5-ink-3)]">
                      <time title={stamp(e.time)}>
                        {new Date(e.time).toLocaleTimeString(localeTag(), { hour12: false })}
                      </time>
                    </td>
                    <td className="min-w-0">
                      <Domain name={e.domain} />
                      <div className={muted + " ml-6 truncate"}>
                        {[
                          types[e.qtype] || tr("类型 {0}", e.qtype),
                          e.cached && tr("缓存"),
                          e.elapsed_ms != null && e.elapsed_ms + " ms",
                          e.retried && tr("已重试"),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </td>
                    <td className="min-w-0">
                      <Client open={open} device={device} fallback={e.client} />
                      {device && (device.alias || device.name) !== e.client && (
                        <div className={muted + " u5-mono truncate"}>{e.client}</div>
                      )}
                    </td>
                    <td>
                      <Outcome e={e} />
                    </td>
                    <td>
                      <div className={row}>
                        {white.has(domain) ? (
                          <span className={muted}>{tr("已加白")}</span>
                        ) : (
                          <Button disabled={!!busy || safeMode} onClick={() => add(domain, "whitelist")}>
                            {tr("加白名单")}
                          </Button>
                        )}
                        {black.has(domain) ? (
                          <span className={muted}>{tr("已拉黑")}</span>
                        ) : (
                          <Button disabled={!!busy || safeMode} onClick={() => add(domain, "blacklist")}>
                            {tr("加黑名单")}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {logs.data && !matched.length && <Empty>{tr("没有匹配的查询记录")}</Empty>}
      {matched.length > limit && (
        <Button fullWidth={compact} onClick={() => setLimit(limit + 100)}>
          {tr("加载更多")}
        </Button>
      )}
      <ConfirmDialog
        open={confirm}
        danger
        title={tr("清空全部查询记录？")}
        description={tr("包括筛选之外的记录，清空后无法恢复。")}
        confirmLabel={tr("确认清空")}
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          void run(
            "clear",
            async () => {
              await request("adblock/logs", "DELETE");
              logs.put({ entries: [] });
            },
            tr("查询记录已清空"),
          );
        }}
      />
    </Section>
  );
}
