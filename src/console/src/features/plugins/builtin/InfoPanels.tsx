import { useState } from "react";
import { tr } from "../../../i18n/index.ts";
import { fmtBytesShort } from "../../../engine/zteApi.ts";
import { IconCircleAlert, IconCircleCheck, IconCircleX, IconExternalLink, IconRefresh } from "../../../components/v5/KubaiIcons";
import { CapsuleSeg } from "../../../components/v5/ConsolePrimitives";
import { Banner, Empty } from "../../zte/ui";
import type { V5Module } from "../../../components/v5/ConsoleShell";
import { PluginConfig, PluginLogs } from "../PluginActions";
import { valueOf, type DoctorCheck, type Security } from "./api";
import { Badge, Facts, Note, SubTitle, when, type Tone } from "./parts";
import { PLUGIN_STATE, pluginSince, type PluginBrief } from "./rows";
import type { DoctorHost, SecurityHost, VendorsHost } from "./useBuiltins";

function Check({ tone, title, text, extra }: { tone: Tone; title: string; text: string; extra?: React.ReactNode }) {
  const Icon = tone === "ok" ? IconCircleCheck : tone === "bad" ? IconCircleX : IconCircleAlert;
  return (
    <li className="flex gap-3 py-2.5">
      <Icon size={16} className="mt-0.5 shrink-0" style={{ color: tone === "muted" ? "var(--u5-ink-3)" : `var(--u5-${tone})` }} />
      <div className="min-w-0 flex-1">
        <div className="font-medium text-[var(--u5-ink)]">{title}</div>
        <div className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] [overflow-wrap:anywhere]">{text}</div>
        {extra}
      </div>
    </li>
  );
}

export function VendorsPanel({ b, open }: { b: VendorsHost; open: (m: V5Module) => void }) {
  const v = valueOf(b.vendors.data);
  if (!v) return null;
  const line = (on: { running: boolean; detected: boolean; ports?: number[] }) =>
    on.running ? tr("正在运行") + (on.ports?.length ? tr("，端口 {0}", on.ports.join(", ")) : "") : on.detected ? tr("装了，但现在没有运行") : tr("没有检测到");
  return (
    <div className="flex flex-col gap-4">
      <Note>{tr("路由器自带的游戏加速（如 UU 加速器）和面板的分流规则可以同时使用。这里只显示检测结果，没有需要设置的开关。")}</Note>
      {v.conflict && <Banner tone="bad">{tr("检测到冲突，游戏加速可能不起作用。")}</Banner>}
      <ul className="divide-y divide-[var(--u5-hairline)]">
        <Check tone={v.uu.running ? "ok" : "muted"} title={tr("UU 加速器")} text={line(v.uu)} />
        <Check tone={v.wanchen.running ? "ok" : "muted"} title={tr("原厂加速组件（wanchen）")} text={line(v.wanchen)} />
      </ul>
      {v.recommended_action && (
        <div className="flex flex-col items-start gap-2">
          <SubTitle>{tr("建议")}</SubTitle>
          <p className="text-[length:var(--u5-fs-base)] text-[var(--u5-ink)]">{tr(v.recommended_action)}</p>
          <button type="button" className="u5-btn u5-btn-secondary" onClick={() => open("clients")}>{tr("去网络终端设置")}</button>
        </div>
      )}
    </div>
  );
}

function upgradeLines(s: Security["silent_upgrade"]): [Tone, string, string][] {
  if (!s.known) return [["muted", tr("原厂自动升级"), s.error ? tr("读不到开关：{0}", s.error) : tr("读不到开关")]];
  const row = (v: number | undefined, title: string): [Tone, string, string] | null =>
    v === undefined ? null : [v === 0 ? "ok" : "warn", title, v === 0 ? tr("已关闭") : tr("已打开，原厂可能在后台自动升级固件")];
  return [
    row(s.auto_upgrade, tr("自动升级")),
    row(s.scheduled_upgrade, tr("定时升级")),
    row(s.timer_switch, tr("升级定时器")),
    row(s.upgrade_user_cfg_en, tr("按用户设置升级")),
    row(s.random_upgrade, tr("随机时间升级")),
    row(s.zlink_auto_upgrade, tr("中兴智家自动升级")),
  ].filter((x): x is [Tone, string, string] => !!x);
}

export function SecurityPanel({ b }: { b: SecurityHost }) {
  const { refresh, busy, error } = b.security;
  const s = valueOf(b.security.data);
  if (!s) return null;
  const up = s.silent_upgrade;
  return (
    <div className="flex flex-col gap-4">
      <Note>{tr("只做检查，不改任何设置。原厂自动升级可能把扩展基座清掉，建议全部关闭。")}</Note>
      {error && <Banner tone="bad">{tr("重新检查失败：{0}", error)}</Banner>}
      <SubTitle actions={<button type="button" className="u5-btn u5-btn-secondary" disabled={busy} onClick={() => void refresh()}><IconRefresh size={12} className={busy ? "animate-spin" : ""} />{busy ? tr("检查中…") : tr("重新检查")}</button>}>
        {tr("检查结果")}
      </SubTitle>
      <ul className="divide-y divide-[var(--u5-hairline)]">
        <Check tone={s.sec_guard ? "ok" : "bad"} title={tr("管理端口防护")}
          text={s.sec_guard ? tr("这些端口只允许家里的设备访问，外网连不进来。") : tr("防护规则不在，外网可能连到路由器的管理端口。")}
          extra={s.protected_ports.length > 0 && <div className="u5-mono mt-1 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("端口 {0}", s.protected_ports.join(", "))}{s.lan_cidr ? ` · ${tr("家里网段 {0}", s.lan_cidr)}` : ""}</div>} />
        {upgradeLines(up).map(([tone, title, text]) => <Check key={title} tone={tone} title={title} text={text} />)}
      </ul>
      {up.known && <Badge tone={up.all_locked ? "ok" : "warn"}>{up.all_locked ? tr("原厂自动升级已全部关闭") : tr("原厂自动升级没有全部关闭")}</Badge>}
      {s.last_check && <Note>{tr("检查时间：{0}", when(s.last_check) || "—")}</Note>}
    </div>
  );
}

const STATUS_TONE: Record<string, Tone> = { ok: "ok", warn: "warn", fail: "bad" };

export function DoctorPanel({ b }: { b: DoctorHost }) {
  const d = b.doctor;
  return (
    <div className="flex flex-col gap-4">
      <Note>{tr("体检会让路由器主动连外网和 DNS 服务器做检测，大约要几秒钟。只在你点按钮时运行。")}</Note>
      <SubTitle actions={<button type="button" className="u5-btn u5-btn-primary" disabled={d.running} onClick={() => void d.run()}>{d.running ? tr("体检中…") : d.report ? tr("再体检一次") : tr("开始体检")}</button>}>
        {tr("体检结果")}
      </SubTitle>
      {d.error && <Banner tone="bad">{tr("体检失败：{0}", d.error)}</Banner>}
      {d.running && <p role="status" className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在检查时钟、外网、DNS 和存储…")}</p>}
      {!d.report && !d.running && !d.error && <Empty>{tr("还没有体检")}</Empty>}
      {d.report && (
        <>
          <ul className={`divide-y divide-[var(--u5-hairline)] ${d.running ? "opacity-50" : ""}`}>
            {d.report.checks.map((c: DoctorCheck) => (
              <Check key={c.id} tone={STATUS_TONE[c.status] ?? "muted"} title={tr(c.label)} text={tr(c.summary)}
                extra={(c.suggestion || c.detail) && (
                  <div className="mt-1 flex flex-col gap-0.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)] [overflow-wrap:anywhere]">
                    {c.suggestion && <span className="text-[var(--u5-ink-2)]">{tr("建议：{0}", tr(c.suggestion))}</span>}
                    {c.detail && <span className="u5-mono">{c.detail}</span>}
                  </div>
                )} />
            ))}
          </ul>
          <Facts rows={[[tr("体检时间"), when(d.report.checked_at) || "—"], [tr("用时"), tr("{0} 秒", (d.report.duration_ms / 1000).toFixed(1))]]} />
        </>
      )}
    </div>
  );
}

/** DNS filtering and dual WAN have pages of their own. */
export function LinkPanel({ text, facts, label, go }: { text: string; facts: [string, React.ReactNode][]; label: string; go: () => void }) {
  return (
    <div className="flex flex-col items-start gap-4">
      <Note>{text}</Note>
      {facts.length > 0 && <div className="w-full"><Facts rows={facts} /></div>}
      <button type="button" className="u5-btn u5-btn-primary" onClick={go}>{label}</button>
    </div>
  );
}

/** Proxy is backed by an rpkg plugin; all of its details and actions live here. */
export function ProxyPanel({ plugin: p, loaded, go, onOpenMarket, refresh }: {
  plugin?: PluginBrief;
  loaded: boolean;
  go: () => void;
  onOpenMarket: () => void;
  refresh: () => Promise<void>;
}) {
  const [tab, setTab] = useState<"info" | "logs" | "config">("info");
  if (!loaded) return <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在读取…")}</p>;
  if (!p) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Note>{tr("让接管名单里的设备按规则走代理节点。由 ZTEClash 提供（GPL-3.0）。需要先安装代理组件。")}</Note>
        <div className="w-full"><Facts rows={[[tr("状态"), tr("未启用")]]} /></div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="u5-btn u5-btn-primary" onClick={onOpenMarket}>{tr("打开插件市场")}</button>
          <button type="button" className="u5-btn u5-btn-secondary" onClick={go}>{tr("去代理页设置")}</button>
        </div>
      </div>
    );
  }
  const statusText = PLUGIN_STATE[p.state] ? tr(PLUGIN_STATE[p.state]) : p.state;
  const ui = p.running ? p.web_ui_path || p.direct_ui_url || "" : "";
  const tiles = [
    [tr("内存"), p.running ? fmtBytesShort(p.rss_bytes) : "—"],
    [tr("磁盘占用"), fmtBytesShort(p.disk_bytes)],
    [tr("运行时间"), p.running ? pluginSince(p.started_at) : "—"],
    [tr("异常退出"), tr("{0} 次", p.crash_count ?? 0)],
  ];
  const version = [
    p.manifest.version,
    p.latest_version && p.latest_version !== p.manifest.version ? tr("可更新到 {0}", p.latest_version) : "",
  ].filter(Boolean).join(tr("，"));
  const facts: [string, React.ReactNode][] = [
    [tr("版本"), version || "—"],
    [tr("当前状态"), p.runtime_summary?.text || p.health_state || statusText],
    [tr("开机启动"), p.autostart ? tr("是") : tr("否")],
    [tr("安装位置"), p.storage_location === "usb" ? tr("U 盘") : tr("路由器闪存")],
    [tr("管理端口"), p.active_admin_port ? String(p.active_admin_port) : "—"],
    [tr("组件 ID"), p.id],
    ...(p.last_error ? [[tr("最近错误"), <span key="err" className="text-[var(--u5-bad)]">{p.last_error}</span>] as [string, React.ReactNode]] : []),
  ];
  return (
    <div className="flex flex-col gap-4">
      <Note>{tr("让接管名单里的设备按规则走代理节点。由 ZTEClash 提供（GPL-3.0）。")}</Note>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {tiles.map(([k, v]) => (
          <div key={k} className="u5-tile-soft p-3">
            <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{k}</div>
            <div className="u5-mono mt-1 truncate text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{v}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--u5-hairline)] pb-2.5">
        <CapsuleSeg
          className="max-sm:w-full max-sm:[&>button]:flex-1"
          ariaLabel={tr("代理组件详情")}
          value={tab}
          onChange={setTab}
          options={[{ id: "info", label: tr("信息") }, { id: "logs", label: tr("日志") }, { id: "config", label: tr("配置") }]}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {ui && (
            <a href={ui} target="_blank" rel="noreferrer" className="u5-btn u5-btn-secondary">
              <IconExternalLink size={12} />{tr("打开")}
            </a>
          )}
          <button type="button" className="u5-btn u5-btn-primary" onClick={go}>{tr("去代理页设置")}</button>
        </div>
      </div>
      {tab === "config" ? (
        <PluginConfig plugin={p} refresh={refresh} />
      ) : tab === "logs" ? (
        <div className="min-h-[200px]"><PluginLogs id={p.id} /></div>
      ) : (
        <Facts rows={facts} />
      )}
    </div>
  );
}
