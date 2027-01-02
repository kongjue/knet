import { tr } from "../../../i18n/index.ts";
import { fmtBytesShort } from "../../../engine/zteApi.ts";
import { activeProxyProvider, proxyCapability, type CapabilitiesSnapshot } from "../../../engine/capabilities";
import {
  IconActivity, IconGamepad, IconHome, IconLockOpen, IconMessages, IconPower, IconRotateCcw, IconRoute, IconShield, IconShieldCheck,
  type UIIconProps,
} from "../../../components/v5/KubaiIcons";
import { PROXY_PLUGIN_ID } from "../../proxy/api";
import type { Configurable } from "../PluginActions";
import type { V5Module } from "../../../components/v5/ConsoleShell";
import { isUnsupported, valueOf, type Loaded } from "./api";
import { BUILTIN_IDS, BUILTIN_META, type BuiltinId } from "./meta";
import type { Tone } from "./parts";
import type { Builtins } from "./useBuiltins";

export type PluginAction = "start" | "stop" | "restart";

export const PLUGIN_STATE: Record<string, string> = {
  running: "运行中", starting: "启动中", stopped: "已停止", backoff: "等待重启", failed: "启动失败", waiting_usb: "等待 U 盘", usb_detached: "U 盘已拔出",
};

export function pluginSince(iso?: string): string {
  const min = iso ? Math.floor((Date.now() - Date.parse(iso)) / 60_000) : NaN;
  if (!(min >= 0)) return "—";
  if (min < 1) return tr("不到 1 分钟");
  if (min < 60) return tr("{0} 分钟", min);
  return min < 1440 ? tr("{0} 小时", Math.floor(min / 60)) : tr("{0} 天 {1} 小时", Math.floor(min / 1440), Math.floor((min % 1440) / 60));
}

export interface PluginBrief extends Configurable {
  manifest: {
    id?: string;
    name?: string;
    version?: string;
    description?: string;
    kind?: string;
    arch?: string;
    author?: string;
    console?: { contract_major: number; min_minor: number } | null;
    provides?: Array<{ capability?: string; adapter?: string }>;
    requires_pkg?: { id?: string; min_version?: string; repo?: string; optional?: boolean };
  };
  state: string;
  running: boolean;
  pid?: number;
  rss_bytes?: number;
  disk_bytes?: number;
  started_at?: string;
  last_error?: string;
  crash_count?: number;
  health_state?: string;
  runtime_summary?: { text?: string };
  web_ui_path?: string;
  direct_ui_url?: string;
  icon_url?: string;
  market_repo?: string;
  update_status?: string;
  latest_version?: string;
  update_channel?: string;
  update_comparison?: number;
  latest_is_prerelease?: boolean;
  rollback_available?: boolean;
  previous_version?: string;
  storage_location?: string;
  active_admin_port?: number;
  depended_by?: string[];
}

export interface BuiltinRow {
  id: BuiltinId;
  name: string;
  desc: string;
  words: string;
  Icon: React.ComponentType<UIIconProps>;
  color: string;
  status: string;
  tone: Tone;
  /** Short facts next to the status; empty when there are none. */
  summary: string;
  /** On or off for the running filter; undefined for tools without such a state. */
  running?: boolean;
  /** A switch shown in the row: its current value and the write that changes it. */
  toggle?: { checked: boolean; label: string; path: string; body: (next: boolean) => unknown };
  /** Where it is set up, for features that have their own page. */
  page?: { module: V5Module; label: string };
}

const MARK: Record<BuiltinId, [React.ComponentType<UIIconProps>, string]> = {
  sidestore: [IconRotateCcw, "#2f7cf6"],
  wol: [IconPower, "#e2742f"],
  ipv6: [IconLockOpen, "#d9467a"],
  ha: [IconHome, "#18a5c9"],
  vendors: [IconGamepad, "#7c5cff"],
  security: [IconShieldCheck, "#22a45d"],
  doctor: [IconActivity, "#14b8a6"],
  ai: [IconMessages, "#8b5cf6"],
  dns: [IconShield, "#22a45d"],
  proxy: [IconRoute, "#d9467a"],
};
export const markOf = (id: BuiltinId) => MARK[id];

type State = { status: string; tone: Tone; summary?: string; running?: boolean; toggle?: BuiltinRow["toggle"] };
const NO: State = { status: tr("此设备不支持"), tone: "muted" };

/** Unsupported, failed or still loading; null once there is data to show. */
function pending<T>(src: { data: Loaded<T> | null; error: string }): State | null {
  if (isUnsupported(src.data)) return NO;
  if (src.data) return null;
  return src.error ? { status: tr("读取失败"), tone: "bad", summary: src.error } : { status: tr("读取中…"), tone: "muted" };
}

const OVERALL: Record<string, [string, Tone]> = { ok: [tr("一切正常"), "ok"], warn: [tr("有提醒"), "warn"], fail: [tr("有问题"), "bad"] };

function stateOf(id: BuiltinId, b: Builtins, plugins: PluginBrief[] | undefined, caps?: CapabilitiesSnapshot): State {
  switch (id) {
    case "sidestore": {
      const s = valueOf(b.sidestore.data);
      if (!s) return pending(b.sidestore)!;
      if (!s.supported) return NO;
      const toggle = { checked: s.enabled, label: tr("本地回环"), path: "sidestore", body: (enabled: boolean) => ({ enabled }) };
      if (!s.enabled) return { status: tr("已关闭"), tone: "muted", running: false, toggle };
      if (!s.running) return { status: tr("未能启动"), tone: "bad", summary: s.error ?? "", running: false, toggle };
      return { status: tr("运行中"), tone: "ok", summary: tr("已转发 {0}", fmtBytesShort(s.bytes_reflected)), running: true, toggle };
    }
    case "wol": {
      const w = valueOf(b.wol.data);
      if (!w) return pending(b.wol)!;
      const n = w.devices?.length ?? 0;
      return { status: tr("可用"), tone: "ok", summary: n ? tr("已添加 {0} 台设备", n) : tr("还没有添加设备") };
    }
    case "ipv6": {
      const v = valueOf(b.ipv6.data);
      if (!v) return pending(b.ipv6)!;
      const rules = v.rules ?? [];
      const on = rules.filter((r) => r.enabled);
      return on.length
        ? { status: tr("放行 {0} 条", on.length), tone: "warn", summary: on.map((r) => r.name || r.suffix).join(tr("、")), running: true }
        : { status: tr("未放行"), tone: "muted", summary: rules.length ? tr("{0} 条规则已停用", rules.length) : "", running: false };
    }
    case "ha": {
      const h = valueOf(b.ha.data);
      if (!h) return pending(b.ha)!;
      return h.configured
        ? { status: tr("已生成令牌"), tone: "ok", summary: h.masked ? tr("令牌 {0}", h.masked) : "", running: true }
        : { status: tr("未接入"), tone: "muted", running: false };
    }
    case "vendors": {
      const v = valueOf(b.vendors.data);
      if (!v) return pending(b.vendors)!;
      const on = [v.uu.running && tr("UU 加速器"), v.wanchen.running && tr("原厂加速组件")].filter(Boolean).join(tr("、"));
      if (v.conflict) return { status: tr("有冲突"), tone: "bad", summary: on };
      return on ? { status: tr("共存中"), tone: "ok", summary: tr("{0} 在运行", on) } : { status: tr("未检测到加速"), tone: "muted" };
    }
    case "security": {
      const s = valueOf(b.security.data);
      if (!s) return pending(b.security)!;
      const up = s.silent_upgrade;
      const summary = !up.known ? tr("读不到原厂自动升级的开关") : up.all_locked ? tr("原厂自动升级已全部关闭") : tr("原厂自动升级没有全部关闭");
      return s.sec_guard
        ? { status: up.known && !up.all_locked ? tr("有提醒") : tr("已防护"), tone: up.known && !up.all_locked ? "warn" : "ok", summary, running: true }
        : { status: tr("未防护"), tone: "bad", summary, running: false };
    }
    case "doctor": {
      const d = b.doctor;
      if (d.running) return { status: tr("体检中…"), tone: "muted" };
      if (d.error) return { status: tr("体检失败"), tone: "bad", summary: d.error };
      if (!d.report) return { status: tr("未体检"), tone: "muted", summary: tr("打开后点“开始体检”") };
      const [text, tone] = OVERALL[d.report.overall] ?? [d.report.overall, "muted"];
      const bad = d.report.checks.filter((c) => c.status !== "ok").map((c) => c.label).join(tr("、"));
      return { status: text, tone, summary: bad || tr("{0} 项都正常", d.report.checks.length) };
    }
    case "ai": {
      if (b.ai.error) return { status: tr("读取失败"), tone: "bad", summary: b.ai.error };
      const a = valueOf(b.ai.data);
      if (!a) return pending(b.ai)!;
      const toggle = { checked: a.enabled, label: tr("AI 助手接口"), path: "ai", body: (enabled: boolean) => ({ enabled }) };
      if (!a.enabled) return { status: tr("已关闭"), tone: "muted", running: false, toggle };
      return {
        status: a.allow_write ? tr("可修改") : tr("只读"), tone: a.allow_write ? "warn" : "ok", running: true, toggle,
        summary: tr("{0} 个工具可用", a.enabled_tool_count),
      };
    }
    case "dns": {
      const d = valueOf(b.adblock.data);
      if (!d) return pending(b.adblock)!;
      if (!d.enabled) return { status: tr("已关闭"), tone: "muted", running: false };
      if (d.paused) return { status: tr("已暂停"), tone: "warn", running: false };
      return { status: tr("过滤中"), tone: "ok", running: true, summary: d.blocked_today != null ? tr("今天拦截 {0} 次", d.blocked_today) : "" };
    }
    case "proxy": {
      if (caps && !caps.compat && caps.data) {
        const cap = proxyCapability(caps);
        const provider = activeProxyProvider(caps);
        if (cap?.state === "unsupported") return NO;
        if (!provider?.installed) {
          return { status: tr("未启用"), tone: "muted", summary: cap?.message || tr("需要先安装代理组件"), running: false };
        }
        const matched = plugins?.find((x) => x.id === provider.id);
        const running = provider.process === "running";
        const status = PLUGIN_STATE[provider.process] ? tr(PLUGIN_STATE[provider.process]) : provider.process;
        const tone: Tone = running ? "ok" : provider.process === "failed" ? "bad" : "muted";
        const summary = provider.error
          ? provider.error
          : [
              provider.name && provider.name !== "ZTEClash" ? provider.name : "",
              provider.version ? `v${provider.version}` : "",
              running && matched?.rss_bytes != null ? tr("内存 {0}", fmtBytesShort(matched.rss_bytes)) : "",
            ]
              .filter(Boolean)
              .join(" · ");
        return { status, tone, summary, running };
      }
      if (!plugins) return { status: tr("读取中…"), tone: "muted" };
      const p = plugins.find((x) => x.id === PROXY_PLUGIN_ID);
      if (!p) return { status: tr("未启用"), tone: "muted", summary: tr("需要先安装代理组件"), running: false };
      const status = PLUGIN_STATE[p.state] ? tr(PLUGIN_STATE[p.state]) : p.state;
      const tone: Tone = p.running ? "ok" : p.state === "failed" || p.state === "backoff" ? "bad" : "muted";
      const summary = p.last_error
        ? p.last_error
        : [p.manifest.version ? `v${p.manifest.version}` : "", p.running && p.rss_bytes != null ? tr("内存 {0}", fmtBytesShort(p.rss_bytes)) : ""]
            .filter(Boolean)
            .join(" · ");
      return { status, tone, summary, running: p.running };
    }
  }
}

const PAGE: Partial<Record<BuiltinId, BuiltinRow["page"]>> = {
  dns: { module: "dns", label: tr("去 DNS 页设置") },
  proxy: { module: "proxy", label: tr("去代理页设置") },
};

export function builtinRows(b: Builtins, plugins: PluginBrief[] | undefined, caps?: CapabilitiesSnapshot): BuiltinRow[] {
  return BUILTIN_IDS.map((id) => {
    const [Icon, color] = MARK[id];
    const s = stateOf(id, b, plugins, caps);
    return { id, ...BUILTIN_META[id], Icon, color, status: s.status, tone: s.tone, summary: s.summary ?? "", running: s.running, toggle: s.toggle, page: PAGE[id] };
  });
}
