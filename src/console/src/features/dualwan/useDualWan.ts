import { useCallback, useEffect, useMemo, useState } from "react";
import { tr } from "../../i18n/index.ts";
import { zte } from "../../engine/zteApi.ts";
import { useAction, useRouterData } from "../zte/ui";
import { appliedRoute, cloneConfig, sameConfig, type DualWanConfig, type DualWanDevice, type DualWanState } from "./dualwanModel";

/**
 * Exit rules for the devices page: the router's state, one unsaved draft, and
 * the writes. A new configuration runs as a 90-second trial the router undoes
 * unless it is kept.
 */
export function useDualWan(enabled = true) {
  const { data, error, refresh, put } = useRouterData(
    () => (enabled ? zte<DualWanState>("dualwan/state") : Promise.resolve(null)),
    enabled ? 15_000 : 0,
  );
  // The router leaves out empty lists, as on a new installation.
  const state = useMemo(() => (data ? { ...data, config: cloneConfig(data.config) } : data), [data]);
  const [edited, setEdited] = useState<DualWanConfig | null>(null);
  const { busy, run, notice } = useAction();
  const [now, setNow] = useState(Date.now());

  const pending = state?.sync.manager.Pending ?? 0;
  const pauseUntil = state?.sync.manager.PauseUntil ?? 0;
  const dirty = Boolean(state && edited && !pending && !sameConfig(state.config, edited));
  const draft = useMemo(() => (dirty ? edited : state ? cloneConfig(state.config) : null), [dirty, edited, state]);

  useEffect(() => {
    if (!pending && !pauseUntil) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [pending, pauseUntil]);

  // The router ends a trial or a pause by itself; read the result once it has.
  const ended = (pending > 0 && now / 1000 > pending + 1) || (pauseUntil > 0 && now > pauseUntil + 1000);
  useEffect(() => {
    if (ended) void refresh();
  }, [ended, refresh]);

  const post = useCallback(
    (key: string, path: string, body: unknown, done: string) =>
      run(
        key,
        async () => {
          try {
            put(await zte<DualWanState>("dualwan/" + path, "POST", body));
          } catch (err) {
            void refresh();
            throw err;
          }
        },
        done,
      ),
    [run, put, refresh],
  );

  const byMac = useMemo(() => new Map((state?.devices ?? []).map((d) => [d.mac, d])), [state]);
  const deviceOf = useCallback((mac: string): DualWanDevice | undefined => byMac.get(mac.toLowerCase()), [byMac]);

  /** Where a device's traffic leaves now: "wan1", "wan2", "block", "paused", or "" when the rules do not say. */
  const exitOf = useCallback(
    (mac: string, family: 0 | 1): string => {
      const d = byMac.get(mac.toLowerCase());
      if (!state?.sync.ok || !d) return "";
      const now = appliedRoute(state, d, family);
      if (now) return now;
      const hw = state.sync.manager.Hardware;
      // Without a rule of its own a device follows the main line, unless the stock firmware balances.
      return hw.Known && (!hw.Enabled || hw.Mode === "设备绑定" || hw.Mode === "端口绑定") ? "wan1" : "";
    },
    [byMac, state],
  );

  return {
    state, error, draft, dirty, pending, pauseUntil, busy, notice, deviceOf, exitOf,
    locked: pending > 0 || !!busy,
    trialLeft: Math.max(0, Math.ceil(pending - now / 1000)),
    pauseLeft: Math.max(0, Math.ceil((pauseUntil - now) / 1000)),
    edit: setEdited,
    discard: () => setEdited(null),
    tryDraft: async () => {
      if (draft && (await post("save", "config", draft, tr("新规则已生效，请检查上网正常后点“保留”")))) setEdited(null);
    },
    finishTrial: (keep: boolean) => post("trial", "trial", { Keep: keep, Pending: pending }, keep ? tr("新规则已保存") : tr("已恢复原来的规则")),
    pause: (on: boolean) => post("pause", "pause", { Pause: on }, on ? tr("副宽带已暂停") : tr("副宽带已恢复")),
    sync: () => post("sync", "sync", undefined, tr("规则已重新同步")),
  };
}

export type DualWan = ReturnType<typeof useDualWan>;
