import { tr } from "../../i18n/index.ts";
import { alertsView, issueLabel, issueAge, type AlertSource, type AlertsView } from "../../engine/activeAlerts.ts";
import { IconCircleCheck, IconTriangleAlert } from "../../components/v5/KubaiIcons";

/** The home page's alert block: open faults only, or a clear all-well line. */
export function OverviewAlertsBody({ zte, freshness }: { zte?: AlertSource; freshness: string }) {
  return <AlertsBody view={alertsView(zte, freshness)} />;
}

export function AlertsBody({ view }: { view: AlertsView }) {
  const muted = "text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]";
  switch (view.state) {
    case "checking":
      return <div className={muted}>{tr("正在读取告警…")}</div>;
    case "unavailable":
      return <div className={muted}>{tr("暂时读不到告警状态")}</div>;
    case "ok":
      return (
        <div className="flex items-center gap-1.5 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ok)]">
          <IconCircleCheck size={15} className="shrink-0" />
          {tr("系统运行正常")}
        </div>
      );
    case "issues":
      return (
        <div className="flex flex-col gap-1.5 text-[length:var(--u5-fs-sm)]">
          {view.issues.map((issue) => (
            <div key={issue.key} className="flex items-start justify-between gap-2">
              <span className={`flex min-w-0 items-start gap-1.5 ${issue.severity === "critical" ? "text-[var(--u5-bad)]" : "text-[var(--u5-warn)]"}`}>
                <IconTriangleAlert size={14} className="mt-0.5 shrink-0" />
                <span className="min-w-0 break-words">{issueLabel(issue)}</span>
              </span>
              {issueAge(issue.forS) && (
                <span className="u5-mono shrink-0 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]" title={tr("已持续")}>
                  {issueAge(issue.forS)}
                </span>
              )}
            </div>
          ))}
          {view.stale && <div className={muted}>{tr("告警状态可能不是最新")}</div>}
        </div>
      );
  }
}
