import { tr, trServer } from "../i18n/index.ts";
import type { TimelineEntry } from "../features/timeline/timelineModel";

/** One event of GET /api/v1/home-history. What the router did not know is left out. */
export interface HistoryEvent {
  id: string;
  ts: number;
  kind: string;
  mac?: string;
  name?: string;
  ip?: string;
  ap?: string;
  ap_name?: string;
  ssid?: string;
  band?: string;
  signal?: number;
  dur?: number;
  from?: string;
  to?: string;
  line?: string;
  op?: string;
  result?: string;
  /** alert, alert_clear: the fault's stable code, family, object, level and the base's wording. */
  code?: string;
  family?: string;
  object?: string;
  level?: string;
  text?: string;
}

export interface HistoryPage { events: HistoryEvent[]; next: number; since: number }

function opText(op?: string): string {
  switch (op) {
    case "port_forward": return tr("修改端口转发");
    case "port_forward_keep": return tr("保留端口转发设置");
    case "dhcp_static": return tr("修改固定 IP");
    case "exit_rules": return tr("修改宽带出口规则");
    case "exit_pause": return tr("暂停或恢复双宽带分流");
    case "adblock_on": return tr("开启广告过滤");
    case "adblock_off": return tr("关闭广告过滤");
    case "adblock_pause": return tr("暂停广告过滤");
    case "adblock_resume": return tr("恢复广告过滤");
    case "wake": return tr("发送网络唤醒");
    case "device_pause": return tr("暂停设备上网");
    case "device_release": return tr("恢复设备上网");
    case "plugin.install": return tr("安装插件");
    case "plugin.update": return tr("更新插件");
    case "plugin.uninstall": return tr("卸载插件");
    case "plugin.start": return tr("启动插件");
    case "plugin.stop": return tr("停止插件");
    case "plugin.exit": return tr("插件进程退出");
    case "plugin.enable": return tr("启用插件");
    case "plugin.disable": return tr("停用插件");
    case "plugin.configure": return tr("修改插件设置");
    case "plugin.rollback": return tr("回滚插件");
    case "plugin.confirm": return tr("确认插件");
    case "plugin.disable_all": return tr("停用全部插件");
    case "plugin.recover": return tr("恢复插件");
    case "dns.update": return tr("更新 DNS 设置");
    case "dns.switch": return tr("切换 DNS");
    case "dns.apply": return tr("应用 DNS 设置");
    case "dns.rollback": return tr("回滚 DNS 设置");
    case "snapshot.create": return tr("创建配置快照");
    case "snapshot.restore": return tr("恢复配置快照");
    case "snapshot.delete": return tr("删除配置快照");
    case "snapshot.rollback": return tr("回滚配置快照");
    case "automation.save": return tr("保存自动化设置");
    case "automation.alert": return tr("触发提醒");
    case "automation.deliver": return tr("发送通知");
    case "ota.preview": return tr("预览面板更新");
    case "ota.apply": return tr("应用面板更新");
    case "ota.confirm": return tr("确认面板更新");
    case "ota.rollback": return tr("回滚面板更新");
    default: return op ?? "";
  }
}

function resultText(result?: string): string {
  switch (result) {
    case "failed": return tr("失败");
    case "rejected": return tr("被拒绝");
    case "rolled_back": return tr("已回滚");
    case "skipped": return tr("已跳过");
    case "partial": return tr("部分完成");
    default: return "";
  }
}
/** Started by the panel itself, not by a person. */
const AUTOMATIC = /^(plugin\.exit|plugin\.recover|dns\.|automation\.(alert|sample|deliver)|ota\.confirm)/;

/** adblock is the first filter list, adblock2 the second, and so on. */
function feedNumber(object?: string): string {
  const m = /^adblock(\d*)$/.exec(object ?? "");
  return m ? m[1] || "1" : object ?? "";
}

function alertSummary(e: HistoryEvent, cleared: boolean): string {
  if (e.family === "feed_error") {
    return cleared ? tr("过滤列表 {0} 恢复更新", feedNumber(e.object)) : tr("过滤列表 {0} 更新失败", feedNumber(e.object));
  }
  const text = trServer(e.text) || e.code || "";
  return cleared ? tr("已恢复：{0}", text) : text;
}

function span(sec?: number): string {
  if (!sec) return "";
  if (sec < 60) return tr("{0} 秒", sec);
  const min = Math.round(sec / 60);
  if (min < 60) return tr("{0} 分钟", min);
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 ? tr("{0} 小时 {1} 分", h, min % 60) : tr("{0} 小时", h);
  return tr("{0} 天 {1} 小时", Math.floor(h / 24), h % 24);
}

const bandId = (band?: string) => (!band ? undefined : band === "wired" ? "wired" : band.startsWith("5") ? "5g" : band.startsWith("2") ? "2.4g" : undefined);

function auditOf(e: HistoryEvent): { category: string; level: "info" | "notice" | "warn" | "critical"; summary: string; fields?: Record<string, string> } {
  const line = e.line?.toUpperCase() ?? "";
  const lasted = span(e.dur);
  switch (e.kind) {
    case "wan_down":
      return { category: "wan", level: "critical", summary: tr("{0} 断开", line) };
    case "wan_up":
      return { category: "wan", level: "notice", summary: tr("{0} 已连接", line), fields: lasted ? { reason: tr("断开了 {0}", lasted) } : undefined };
    case "wan_cut":
      return { category: "wan", level: "critical", summary: tr("{0} 连着但上不了网", line) };
    case "wan_reach":
      return { category: "wan", level: "notice", summary: tr("{0} 恢复上网", line), fields: lasted ? { reason: tr("中断了 {0}", lasted) } : undefined };
    case "wan_ip":
      return { category: "wan", level: "info", summary: tr("{0} 公网地址变化", line), fields: { from: e.from ?? "", to: e.to ?? "" } };
    case "ap_offline":
      return { category: "system", level: "warn", summary: tr("子路由离线：{0}", e.ap_name || e.ip || e.ap || "") };
    case "ap_online":
      return { category: "system", level: "notice", summary: tr("子路由上线：{0}", e.ap_name || e.ip || e.ap || ""), fields: lasted ? { reason: tr("离线了 {0}", lasted) } : undefined };
    case "boot":
      return { category: "system", level: "warn", summary: tr("路由器重启") };
    case "panel_start":
      return { category: "system", level: "notice", summary: tr("面板启动") };
    case "alert":
      return { category: "system", level: e.level === "error" || e.level === "critical" ? "critical" : "warn", summary: alertSummary(e, false) };
    case "alert_clear":
      return { category: "system", level: "notice", summary: alertSummary(e, true) };
    case "op": {
      const note = resultText(e.result);
      return {
        category: AUTOMATIC.test(e.op ?? "") ? "system" : "operation",
        level: e.result === "failed" ? "warn" : "info",
        summary: opText(e.op) + (e.name ? `${tr("：")}${e.name}` : "") + (note ? tr("（{0}）", note) : ""),
        fields: e.mac ? { target: e.mac } : undefined,
      };
    }
    default:
      return { category: "system", level: "info", summary: e.kind };
  }
}

export function historyEntry(e: HistoryEvent): TimelineEntry {
  if (e.kind === "online" || e.kind === "offline" || e.kind === "roam" || e.kind === "ip_change") {
    return {
      id: e.id, ts: e.ts,
      client: {
        ts: Math.floor(e.ts / 1000), time: new Date(e.ts).toISOString(), kind: e.kind,
        mac: (e.mac ?? "").toUpperCase(), name: e.name ?? "", ip: e.ip,
        uplink: e.ap, ssid: e.ssid, band: bandId(e.band), rssiDbm: e.signal, durationSec: e.dur,
        detail: e.kind === "roam" ? tr("漫游：{0} → {1}", e.from || "—", e.to || "—") : e.kind === "ip_change" ? tr("换地址：{0} → {1}", e.from || "—", e.to || "—") : "",
      },
    };
  }
  return { id: e.id, ts: e.ts, audit: { id: e.id, ts: e.ts, ...auditOf(e) } };
}
