import { tr } from "../../../i18n/index.ts";
import { fmtBytesShort } from "../../../engine/zteApi.ts";
import {
  IconHome, IconPower, IconRotateCcw,
  type UIIconProps,
} from "../../../components/v5/KubaiIcons";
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
  ha: [IconHome, "#18a5c9"],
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

function stateOf(id: BuiltinId, b: Builtins): State {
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
    case "ha": {
      const h = valueOf(b.ha.data);
      if (!h) return pending(b.ha)!;
      return h.configured
        ? { status: tr("已生成令牌"), tone: "ok", summary: h.masked ? tr("令牌 {0}", h.masked) : "", running: true }
        : { status: tr("未接入"), tone: "muted", running: false };
    }
  }
}

export function builtinRows(b: Builtins): BuiltinRow[] {
  return BUILTIN_IDS.map((id) => {
    const [Icon, color] = MARK[id];
    const s = stateOf(id, b);
    return { id, ...BUILTIN_META[id], Icon, color, status: s.status, tone: s.tone, summary: s.summary ?? "", running: s.running, toggle: s.toggle };
  });
}
