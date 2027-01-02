import { useEffect, useState } from "react";
import { localeTag, tr } from "../../i18n";
import { zte } from "../../engine/zteApi";
import { ConfirmDialog } from "../../components/v5/ConsolePrimitives";
import { ToggleSwitch } from "../../components/ui/Primitives";
import { useAction, useRouterData } from "../zte/ui";
import { post, proxyApiBase } from "./api";

/** GET rules/geo of plugins/zteclash/src/ruleset.rs. Times are Unix seconds, 0 for never. */
interface RuleSets {
  date: string;
  sets: Record<string, { count: number }>;
  source: "cloud" | "builtin";
  updated_at: number;
  checked_at: number;
  updating: boolean;
  error: string;
  auto: boolean;
}

export const shortTime = (sec: number) =>
  new Date(sec * 1000).toLocaleString(localeTag(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

const line = "text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]";

/** Which rule library is in use and how it is kept current. */
export function RuleSetsRow() {
  const { data, error, refresh, put } = useRouterData(() => zte<RuleSets>(proxyApiBase() + "rules/geo"), 60_000);
  const { busy, run, notice } = useAction();
  const [confirm, setConfirm] = useState(false);
  const updating = !!data?.updating;
  useEffect(() => {
    if (!updating) return;
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(timer);
  }, [updating, refresh]);

  const send = (key: string, path: string, body: unknown, done: string) =>
    run(key, async () => put(await post<RuleSets>("rules/geo/" + path, body)), done);

  if (!data) {
    return (
      <div className="flex items-center justify-between gap-3 px-4 py-3 text-[length:var(--u5-fs-sm)]">
        <span className="text-[var(--u5-ink-2)]">{tr("规则库")}</span>
        <span className="min-w-0 truncate text-[var(--u5-ink-3)]">{error || tr("读取中…")}</span>
      </div>
    );
  }
  const cloud = data.source === "cloud";
  const count = Object.values(data.sets).reduce((n, s) => n + s.count, 0);
  const version = cloud ? tr("云端 · {0}", shortTime(data.updated_at)) : tr("内置 · {0}", data.date.slice(0, 10));
  return (
    <div className="flex flex-col gap-2.5 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <span className="shrink-0 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{tr("规则库")}</span>
        <div className="min-w-0 text-right">
          <div className="u5-mono text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{version}</div>
          <div className={line}>
            MetaCubeX · {tr("{0} 条", count.toLocaleString("en-US"))}
          </div>
        </div>
      </div>
      <div className="flex min-h-7 items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink)]">{tr("每天自动更新")}</div>
          <div className={line}>{data.checked_at ? tr("上次检查 {0}", shortTime(data.checked_at)) : tr("还没有检查过")}</div>
        </div>
        <ToggleSwitch
          ariaLabel={tr("每天自动更新规则库")}
          checked={data.auto}
          disabled={!!busy || updating}
          onChange={() => void send("auto", "auto", { enabled: !data.auto }, data.auto ? tr("已关闭自动更新") : tr("已开启自动更新"))}
        />
      </div>
      {data.error && !updating && (
        <span role="alert" className="text-[length:var(--u5-fs-sm)] text-[var(--u5-warn)] [overflow-wrap:anywhere]">
          {tr("上次更新没有完成，继续使用现有规则：{0}", data.error)}
        </span>
      )}
      {notice}
      <div className="flex justify-end gap-2">
        {cloud && (
          <button type="button" className="u5-btn u5-btn-ghost" disabled={!!busy || updating} onClick={() => setConfirm(true)}>
            {tr("恢复内置")}
          </button>
        )}
        <button
          type="button"
          className="u5-btn u5-btn-secondary"
          disabled={!!busy || updating}
          onClick={() => void send("update", "update", {}, tr("已开始更新"))}
        >
          {updating ? tr("更新中…") : tr("立即更新")}
        </button>
      </div>
      <ConfirmDialog
        open={confirm}
        busy={busy === "reset"}
        title={tr("恢复内置规则库？")}
        confirmLabel={tr("恢复")}
        onCancel={() => busy !== "reset" && setConfirm(false)}
        onConfirm={() => void send("reset", "reset", {}, tr("已恢复内置规则")).finally(() => setConfirm(false))}
      >
        <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          {tr("会改用插件自带的规则，并关闭自动更新。你自己设置的分流不变。")}
        </p>
      </ConfirmDialog>
    </div>
  );
}
