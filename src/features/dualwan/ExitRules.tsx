import { useState } from "react";
import { localeTag, tr } from "../../i18n/index.ts";
import { Button, ToggleSwitch } from "../../components/ui/Primitives";
import { CapsuleSeg, CenteredModal, ConfirmDialog, ModalHeader } from "../../components/v5/ConsolePrimitives";
import { fmtBytesShort, zte } from "../../engine/zteApi.ts";
import { lanPortsOf, useCapabilities } from "../../engine/capabilities.ts";
import { Banner, SettingRow, Stat, useAction } from "../zte/ui";
import {
  MODE_HINT, MODE_LABEL, ROUTE_NAME, autoRoute, choiceOf, linkText, recoveryText, withChoice,
  type Choice, type DualWanConfig, type Mode,
} from "./dualwanModel";
import type { DualWan } from "./useDualWan";

/** The line shown for one device in the list. IPv4 and IPv6 are only told apart when they differ. */
export function ExitTag({ dw, mac }: { dw: DualWan; mac: string }) {
  const [v4, v6] = [dw.exitOf(mac, 0), dw.exitOf(mac, 1)];
  const name = (r: string) => ROUTE_NAME[r] ?? "—";
  const tone = (r: string) =>
    r === "wan2" ? "text-[var(--u5-blue)]" : r === "block" ? "text-[var(--u5-bad)]" : r === "paused" ? "text-[var(--u5-warn)]" : "text-[var(--u5-ink-2)]";
  if (v4 === v6) return <span className={`u5-mono text-[length:var(--u5-fs-sm)] ${tone(v4)}`}>{name(v4)}</span>;
  return (
    <span className="u5-mono flex flex-col text-[length:var(--u5-fs-xs)] leading-[1.35]">
      <span className={tone(v4)}>v4 {name(v4)}</span>
      <span className={tone(v6)}>v6 {name(v6)}</span>
    </span>
  );
}

/** Everything the devices page has to say about the exit rules: faults, a running trial, unsaved edits. */
export function ExitNotices({ dw }: { dw: DualWan }) {
  const s = dw.state;
  return (
    <>
      {dw.error && <Banner tone={s ? "warn" : "bad"}>{s ? tr("宽带出口刷新失败，显示的是上次读到的状态：") : tr("读取宽带出口失败：")}{dw.error}</Banner>}
      {s && !s.sync.ok && <Banner tone="bad">{tr("宽带出口规则异常：")}{s.sync.error || s.sync.manager.Error || tr("未同步")}</Banner>}
      {dw.notice}
      {dw.pending > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--u5-r-panel)] bg-[var(--u5-blue-soft)] px-4 py-3" role="status">
          <span className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-blue)]">
            {tr("正在试用新的出口规则，{0} 秒后自动恢复。请先确认上网正常。", dw.trialLeft)}
          </span>
          <span className="flex gap-2">
            <Button disabled={!!dw.busy} onClick={() => void dw.finishTrial(false)}>{tr("恢复原样")}</Button>
            <Button variant="primary" disabled={!!dw.busy} onClick={() => void dw.finishTrial(true)}>{tr("保留")}</Button>
          </span>
        </div>
      )}
      {dw.dirty && (
        <div className="sticky top-2 z-30 flex flex-wrap items-center justify-between gap-3 rounded-[var(--u5-r-panel)] border border-[var(--u5-blue)] bg-[var(--u5-surface)] px-4 py-3 shadow-[0_10px_28px_rgba(15,23,42,0.12)]">
          <span className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">
            {dw.pauseUntil ? tr("副宽带已暂停，恢复后才能应用修改") : tr("出口规则有未应用的修改。先试用 90 秒，不确认会自动恢复。")}
          </span>
          <span className="flex gap-2">
            <Button disabled={!!dw.busy} onClick={dw.discard}>{tr("撤销")}</Button>
            <Button variant="primary" disabled={!!dw.busy || dw.pauseUntil > 0} onClick={() => void dw.tryDraft()}>
              {dw.busy === "save" ? tr("正在应用…") : tr("应用并试用")}
            </Button>
          </span>
        </div>
      )}
    </>
  );
}

/** Exit choice of one device, used on its detail page. */
export function DeviceExit({ dw, mac }: { dw: DualWan; mac: string }) {
  const { state, draft } = dw;
  if (!state || !draft) return <p className="py-3 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">{dw.error ? tr("暂时读不到宽带出口") : tr("正在读取宽带出口…")}</p>;
  const key = mac.toLowerCase();
  const device = dw.deviceOf(key);
  return (
    <>
      {(["IPv4", "IPv6"] as const).map((family, n) => {
        const i = n as 0 | 1;
        const value = choiceOf(draft, key, i);
        const auto = device ? autoRoute(state, draft, dw.dirty, device, i) || (dw.dirty ? "" : dw.exitOf(key, i)) : "";
        return (
          <SettingRow key={family} label={tr("{0} 出口", family)} note={tr("当前：{0}", ROUTE_NAME[dw.exitOf(key, i)] ?? tr("规则未指定"))}>
            <select
              aria-label={tr("{0} 出口", family)}
              className="u5-input !w-[168px]"
              disabled={dw.locked}
              value={value}
              onChange={(e) => dw.edit(withChoice(draft, key, i, e.target.value as Choice, Boolean(device && !device.is_custom_mac)))}
            >
              <option value="auto">{auto ? tr("自动（{0}）", ROUTE_NAME[auto] ?? auto) : tr("自动")}</option>
              <option value="wan1">{tr("固定走 WAN1")}</option>
              <option value="wan2">{tr("固定走 WAN2")}</option>
              <option value="block">{tr("禁止上外网")}</option>
            </select>
          </SettingRow>
        );
      })}
      {device?.stock_bound_wan2 && <p className="pb-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("原厂页面已把这台设备绑定到 WAN2。")}</p>}
    </>
  );
}

type Tab = "rules" | "diag";

/** Line state, the default rule and the stock IPv6 repair, opened from the devices page. */
export function ExitRulesDialog({ dw, open, onClose }: { dw: DualWan; open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("rules");
  const [confirmPause, setConfirmPause] = useState(false);
  const { state, draft } = dw;
  const hw = state?.sync.manager.Hardware;
  const recovery = state && recoveryText(state);
  const canPause = dw.pauseUntil > 0 || Boolean(state?.sync.ok && state.sync.manager.Recovery === "dual" && !dw.dirty);
  return (
    <>
      <CenteredModal open={open && !confirmPause} onClose={onClose} maxWidth={680}>
        <ModalHeader
          title={tr("宽带出口规则")}
          subtitle={!hw?.Known ? tr("读不到原厂 WAN2 设置") : hw.Enabled ? tr("WAN2 接在 LAN{0}，原厂模式：{1}", hw.Port || "?", hw.Mode || tr("未知")) : tr("原厂 WAN2 总开关已关闭")}
          onClose={onClose}
        />
        <div className="flex max-h-[74vh] flex-col gap-4 overflow-y-auto px-5 pb-5">
          {!state || !draft ? (
            <p className="py-10 text-center text-[var(--u5-ink-3)]">{dw.error || tr("正在读取…")}</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {["WAN1 IPv4", "WAN1 IPv6", "WAN2 IPv4", "WAN2 IPv6"].map((label, i) => {
                  const q = state.sync.manager.Links?.[[0, 2, 1, 3][i]];
                  return <Stat key={label} label={label} value={linkText(q)} tone={q?.Ready ? "ok" : "bad"} sub={q?.Samples ? tr("丢包 {0}/{1}", q.Lost, q.Samples) : undefined} />;
                })}
              </div>
              {recovery && <Banner tone="warn">{recovery}</Banner>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CapsuleSeg value={tab} onChange={setTab} ariaLabel={tr("出口规则页面")} options={[{ id: "rules", label: tr("规则") }, { id: "diag", label: tr("诊断") }]} />
                <span className="flex gap-2">
                  <Button disabled={!!dw.busy || !canPause || dw.pending > 0} onClick={() => (dw.pauseUntil ? void dw.pause(false) : setConfirmPause(true))}>
                    {dw.pauseUntil ? tr("恢复副宽带（剩 {0} 秒）", dw.pauseLeft) : tr("暂停副宽带")}
                  </Button>
                  <Button disabled={dw.locked} onClick={() => void dw.sync()}>{tr("重新同步")}</Button>
                </span>
              </div>
              {tab === "rules" ? <RuleSettings dw={dw} draft={draft} /> : <Diagnostics dw={dw} />}
              {dw.dirty && (
                <div className="flex items-center justify-end gap-2 border-t border-[var(--u5-hairline)] pt-3">
                  <Button onClick={dw.discard}>{tr("撤销")}</Button>
                  <Button variant="primary" disabled={!!dw.busy || dw.pauseUntil > 0} onClick={() => void dw.tryDraft().then(onClose)}>{tr("应用并试用 90 秒")}</Button>
                </div>
              )}
            </>
          )}
        </div>
      </CenteredModal>
      <ConfirmDialog
        open={confirmPause}
        title={tr("暂停副宽带 10 分钟？")}
        description={tr("走 WAN2 的设备可能会掉线。10 分钟后自动恢复，也可以随时手动恢复。")}
        confirmLabel={tr("暂停")}
        danger
        onCancel={() => setConfirmPause(false)}
        onConfirm={() => {
          setConfirmPause(false);
          void dw.pause(true);
        }}
      />
    </>
  );
}

function RuleSettings({ dw, draft }: { dw: DualWan; draft: DualWanConfig }) {
  const caps = useCapabilities();
  const m = draft.manager;
  const sync = dw.state!.sync;
  const uplink = sync.manager.Hardware.Port;
  const capLanNums = lanPortsOf(caps)
    .map((p) => Number(/(\d+)$/.exec(p.name)?.[1] ?? NaN))
    .filter((n) => Number.isInteger(n) && n > 0);
  const selectablePorts = capLanNums.length
    ? [...new Set(uplink ? [...capLanNums, uplink] : capLanNums)].sort((a, b) => a - b)
    : [1, 2, 3, 4];
  const set = (patch: Partial<DualWanConfig["manager"]>) => {
    const next = { ...m, ...patch };
    if (next.mode === "stock") next.failover = false;
    dw.edit({ ...draft, manager: next });
  };
  return (
    <div>
      <SettingRow label={tr("修复原厂 IPv6 分流错误")} note={tr("原厂固件会给 IPv6 流量打上错误标记。当前残留 {0} 条，累计清理 {1} 条", sync.v6_bug_rule_count ?? 0, sync.total_bug_cleaned ?? 0)}>
        <ToggleSwitch ariaLabel={tr("修复原厂 IPv6 分流错误")} checked={draft.clean_v6_bug} disabled={dw.locked}
          onChange={() => dw.edit({ ...draft, clean_v6_bug: !draft.clean_v6_bug })} />
      </SettingRow>
      <SettingRow label={tr("IPv6 跟随原厂绑定")} note={m.mode === "stock" ? tr("原厂绑定到 WAN2 的设备，IPv6 也走 WAN2") : tr("仅在“跟随原厂设置”时生效")}>
        <ToggleSwitch ariaLabel={tr("IPv6 跟随原厂绑定")} checked={draft.follow_stock_bind} disabled={dw.locked || m.mode !== "stock"}
          onChange={() => dw.edit({ ...draft, follow_stock_bind: !draft.follow_stock_bind })} />
      </SettingRow>
      <SettingRow label={tr("默认规则")} note={MODE_HINT[m.mode]}>
        <select aria-label={tr("默认规则")} className="u5-input !w-[148px]" disabled={dw.locked} value={m.mode} onChange={(e) => set({ mode: e.target.value as Mode })}>
          {(Object.keys(MODE_LABEL) as Mode[]).map((id) => <option key={id} value={id}>{MODE_LABEL[id]}</option>)}
        </select>
      </SettingRow>
      {m.mode === "port" && (
        <SettingRow label={tr("走 WAN2 的网口")} note={uplink ? tr("LAN{0} 已接副宽带，不能选", uplink) : undefined}>
          <span className="flex gap-1.5">
            {selectablePorts.map((n) => {
              const on = m.ports.includes(n);
              return (
                <Button key={n} variant={on ? "primary" : "secondary"} aria-pressed={on} disabled={dw.locked || (n === uplink && !on)}
                  onClick={() => set({ ports: on ? m.ports.filter((x) => x !== n) : [...m.ports, n].sort() })}>
                  {n}
                </Button>
              );
            })}
          </span>
        </SettingRow>
      )}
      {m.mode === "balance" && (
        <SettingRow label={tr("分给 WAN2 的设备：{0}%", m.ratio)}>
          <input type="range" min={0} max={100} step={5} value={m.ratio} disabled={dw.locked} aria-label={tr("WAN2 设备比例")} className="w-[160px]"
            onChange={(e) => set({ ratio: Number(e.target.value) })} />
        </SettingRow>
      )}
      <SettingRow label={tr("故障切换")} note={m.mode === "stock" ? tr("跟随原厂设置时不可用") : tr("一条宽带断开时，设备改走另一条")}>
        <ToggleSwitch ariaLabel={tr("故障切换")} checked={m.failover} disabled={dw.locked || m.mode === "stock"} onChange={() => set({ failover: !m.failover })} />
      </SettingRow>
      <SettingRow label={tr("线路探测")} note={tr("定期测试两条宽带的延迟和丢包，会产生少量流量")}>
        <ToggleSwitch ariaLabel={tr("线路探测")} checked={m.probe} disabled={dw.locked} onChange={() => set({ probe: !m.probe })} />
      </SettingRow>
    </div>
  );
}

function Diagnostics({ dw }: { dw: DualWan }) {
  const [text, setText] = useState("");
  const { busy, run, notice } = useAction();
  const s = dw.state!;
  const marked = (s.devices ?? []).reduce((n, d) => n + (d.mangle_counter?.bytes ?? 0), 0);
  const rows = [
    [tr("WAN1 / WAN2 接口"), `${s.sync.wan?.wan1_iface || "—"} / ${s.sync.wan?.wan2_iface || "—"}`],
    [tr("WAN2 IPv6 地址"), s.sync.wan?.wan2_ipv6_addr || tr("无公网地址")],
    [tr("已标记走 WAN2 的 IPv6 流量"), fmtBytesShort(marked)],
    [tr("上次同步"), s.sync.last_sync_at ? new Date(s.sync.last_sync_at).toLocaleTimeString(localeTag(), { hour12: false }) : "—"],
  ];
  return (
    <div className="flex flex-col gap-3">
      <dl className="divide-y divide-[var(--u5-hairline)]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-6 py-2.5 text-[length:var(--u5-fs-base)]">
            <dt className="shrink-0 text-[var(--u5-ink-2)]">{k}</dt>
            <dd className="u5-mono text-right text-[var(--u5-ink)] [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("页面显示的出口来自路由器上的规则，不代表实际测过每台设备。")}</p>
      {notice}
      <div className="flex gap-2">
        <Button variant="primary" disabled={!!busy}
          onClick={() => void run("diag", async () => setText((await zte<{ text: string }>("dualwan/diagnostics")).text), tr("诊断报告已生成"))}>
          {busy === "diag" ? tr("正在收集…") : tr("生成诊断报告")}
        </Button>
        {text && (
          <Button disabled={!!busy}
            onClick={() => void run("copy", () => navigator.clipboard?.writeText(text) ?? Promise.reject(new Error(tr("浏览器不允许复制，请手动选中"))), tr("已复制"))}>
            {tr("复制")}
          </Button>
        )}
      </div>
      {text && <pre className="u5-mono max-h-[320px] overflow-auto rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)] p-3 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]">{text}</pre>}
    </div>
  );
}
