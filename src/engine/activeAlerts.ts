import { tr, trServer } from "../i18n/index.ts";

/** One entry of status.alerts: the base's recent alert list, faults and recoveries alike. */
export interface ZteAlert {
  id: string;
  level: string;
  message: string;
  time: string;
  /** Stable event code, e.g. adblock2_feed_error or adblock2_feed_error_recovered. */
  code?: string;
  /** Family shared by all objects of a condition, e.g. feed_error. Newer bases only. */
  kind?: string;
  object?: string;
  /** On a recovery: the code of the fault that ended. Newer bases only. */
  recovers?: string;
}

/** One entry of status.active_alerts: a fault the base says is still present. */
export interface ZteActiveAlert {
  code: string;
  kind: string;
  object?: string;
  level: string;
  message: string;
  /** How long it has lasted, in seconds. Unknown when derived from an old base. */
  forS?: number;
  /** A one-off warning without its own recovery signal. */
  event?: boolean;
}

/** Faults of one family, shown as one line. */
export interface AlertIssue {
  key: string;
  kind: string;
  severity: "warning" | "critical";
  text: string;
  count: number;
  objects: string[];
  /** The longest of the group, in seconds. */
  forS?: number;
}

export type AlertsView =
  | { state: "checking" }
  | { state: "unavailable" }
  | { state: "ok" }
  | { state: "issues"; issues: AlertIssue[]; stale: boolean };

export interface AlertSource {
  alerts: ZteAlert[];
  /** undefined: the base does not report it (old base). null: not checked yet since start. */
  activeAlerts?: ZteActiveAlert[] | null;
}

const isFault = (level: string) => level === "warn" || level === "warning" || level === "error" || level === "critical";

/** Codes of conditions an old base raises and recovers. Anything else is a one-off. */
const CONDITION = /^(cpu_high|memory_low|plugin_low_space|dns_down|clock_unsynced|[a-z0-9]+_feed_error)$/;

function familyOf(code: string, a: ZteAlert): { kind: string; object?: string } {
  if (a.kind) return { kind: a.kind, object: a.object || undefined };
  const feed = /^([a-z0-9]+)_feed_error$/.exec(code);
  return feed ? { kind: "feed_error", object: feed[1] } : { kind: code };
}

/**
 * Old bases do not say what is still open. Replay their alert list in the
 * order it was recorded, which is the order things happened even when the
 * clock stepped; a recovery closes the fault with the same code. Time stamps
 * are never compared.
 */
export function activeFromAlertList(alerts: readonly ZteAlert[]): ZteActiveAlert[] {
  const open = new Map<string, ZteActiveAlert>();
  for (const a of alerts) {
    const code = a.code || "";
    const ends = a.recovers || (code.endsWith("_recovered") ? code.slice(0, -"_recovered".length) : "");
    if (ends) {
      open.delete(ends);
      continue;
    }
    if (!isFault(a.level)) continue;
    const key = code || `id:${a.id}`;
    const { kind, object } = code ? familyOf(code, a) : { kind: key, object: undefined };
    open.delete(key); // keep the latest wording, in the latest position
    open.set(key, { code: key, kind, object, level: a.level, message: a.message, event: !CONDITION.test(code) });
  }
  return [...open.values()];
}

/** What is still open: the base's own answer, or a replay for an old base. null: not known yet. */
export function activeAlertsOf(src: AlertSource | undefined): ZteActiveAlert[] | null {
  if (!src) return null;
  if (src.activeAlerts === null) return null;
  if (Array.isArray(src.activeAlerts)) return src.activeAlerts;
  return Array.isArray(src.alerts) ? activeFromAlertList(src.alerts) : null;
}

function issueText(kind: string, count: number, message: string): string {
  switch (kind) {
    case "feed_error":
      return count > 1 ? tr("{0} 个过滤列表更新失败", count) : tr("过滤列表更新失败");
    default: {
      const text = trServer(message) || kind;
      return count > 1 ? tr("{0}（{1} 项）", text, count) : text;
    }
  }
}

/** One line per family; the most serious first. */
export function groupIssues(active: readonly ZteActiveAlert[]): AlertIssue[] {
  const groups = new Map<string, ZteActiveAlert[]>();
  for (const a of active) {
    if (!isFault(a.level)) continue;
    const list = groups.get(a.kind) ?? [];
    list.push(a);
    groups.set(a.kind, list);
  }
  const out: AlertIssue[] = [];
  for (const [kind, list] of groups) {
    const durations = list.map((a) => a.forS).filter((n): n is number => typeof n === "number" && Number.isFinite(n));
    out.push({
      key: kind,
      kind,
      severity: list.some((a) => a.level === "error" || a.level === "critical") ? "critical" : "warning",
      text: issueText(kind, list.length, list[list.length - 1].message),
      count: list.length,
      objects: list.map((a) => a.object ?? "").filter(Boolean),
      forS: durations.length ? Math.max(...durations) : undefined,
    });
  }
  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "critical" ? -1 : 1));
}

/**
 * What the home page should say. "ok" only when fresh data from the base
 * says nothing is open; while loading or after a failed read it never is.
 */
export function alertsView(src: AlertSource | undefined, freshness: string): AlertsView {
  const active = activeAlertsOf(src);
  const stale = freshness === "stale" || freshness === "paused";
  if (active === null) return stale ? { state: "unavailable" } : { state: "checking" };
  const issues = groupIssues(active);
  if (issues.length) return { state: "issues", issues, stale };
  if (stale) return { state: "unavailable" };
  if (freshness === "connecting") return { state: "checking" };
  return { state: "ok" };
}

/** Use the same slot numbers as the DNS list editor, even on older bases. */
export function issueLabel(issue: AlertIssue): string {
  if (issue.kind !== "feed_error") return issue.text;
  const slots = issue.objects.map((id) => /^adblock([1-9]\d*)?$/.exec(id));
  if (slots.length !== issue.count || slots.some((m) => !m)) return issue.text;
  const numbers = slots.map((m) => Number(m?.[1] ?? 1)).sort((a, b) => a - b);
  if (numbers.length === 1) return tr("过滤列表 {0} 更新失败", numbers[0]);
  return tr("{0}（列表 {1}）", issue.text, numbers.join(", "));
}

/** Short duration for a line, e.g. "12 分钟". Empty when unknown. */
export function issueAge(forS?: number): string {
  if (typeof forS !== "number" || !Number.isFinite(forS) || forS < 0) return "";
  if (forS < 60) return tr("不到 1 分钟");
  const min = Math.floor(forS / 60);
  if (min < 60) return tr("{0} 分钟", min);
  const h = Math.floor(min / 60);
  if (h < 48) return tr("{0} 小时", h);
  return tr("{0} 天", Math.floor(h / 24));
}
