import { useState, type ReactNode } from "react";
import { tr, trServer } from "../../i18n";
import { Button, ToggleSwitch } from "../../components/ui/Primitives";
import { ConsoleSlider } from "../../components/v5/ConsolePrimitives";
import { CapabilityNotice } from "../../components/CapabilityNotice";
import { capOf, defaultReasonMessage, reasonKind, refreshCapabilities, useCapabilities } from "../../engine/capabilities";
import {
  PolicyError, WEEK_ORDER, clearPolicy, clock, dayName, gb, liftPolicy, policyStore, quotaText, sameMac, savePolicy,
  scheduleText, speed, toneClass, usePolicyData, verifyStockPassword,
  type PolicyRequest, type Schedule,
} from "./api";
import "./policy.css";

const SPEED_STOPS = [0, 1, 2, 5, 10, 20, 30, 50, 100, 200, 500];
const SPEED_PRESETS = [0, 2, 10, 50, 100];
const QUOTA_STOPS = [0, 0.5, 1, 2, 3, 5, 8, 10, 15, 20, 30, 50];
const WORKDAYS = 0b0111110;
const WEEKEND = 0b1000001;
const EVERYDAY = 0x7f;
const NEW_SCHEDULE: Schedule = { enabled: false, days: WORKDAYS, start: "22:30", end: "07:00" };

interface Draft {
  up: number;
  down: number;
  schedule: Schedule;
  quota: number;
}
type Flags = { enable_qos?: boolean; confirm_self?: boolean; takeover?: boolean };
type Ask =
  | { kind: "retry"; text: string; flags: Flags; confirm: string }
  | { kind: "clear"; text: string }
  | { kind: "keep-rate"; text: string };

const sameSchedule = (a: Schedule, b: Schedule) =>
  a.enabled === b.enabled && (!a.enabled || (a.days === b.days && a.start === b.start && a.end === b.end));

/**
 * The four rows of device control: upload and download limits (stock
 * firmware), offline schedule and daily quota (this panel). Shared by the
 * policy page and the device detail card.
 */
export function PolicyEditor({ mac, name, footer }: { mac: string; name: string; footer?: ReactNode }) {
  const caps = useCapabilities();
  const rateCap = capOf(caps, "device_rate");
  const scheduleCap = capOf(caps, "device_schedule");
  const quotaCap = capOf(caps, "device_quota");
  const rateSupported = rateCap.state !== "unsupported";
  const scheduleSupported = scheduleCap.state !== "unsupported";
  const quotaSupported = quotaCap.state !== "unsupported";
  const { status, ratesBusy } = usePolicyData();
  const dev = status?.devices.find((d) => sameMac(d.mac, mac));
  const rates = status?.rates;
  const rateKnown = rates?.state === "ok";
  // The base only learns the stock limits when asked, so opening the row must read them.
  const rateNotRead = rateCap.state === "disabled" && rateCap.reason === "not_checked";
  const rateCapKind = rateCap.state === "disabled" ? reasonKind(rateCap.reason) : null;
  const needsStockPass =
    rates?.state === "no_password" ||
    rates?.state === "bad_password" ||
    (!rateKnown && rateCapKind === "password");
  const isWrongPass = rates?.state === "bad_password" || rateCap.reason === "wrong_password";
  const rule = rates?.rules.find((r) => sameMac(r.mac, mac));
  const saved: Draft = {
    up: rule?.up_mbps ?? 0,
    down: rule?.down_mbps ?? 0,
    schedule: dev?.schedule ?? NEW_SCHEDULE,
    quota: dev?.quota_gb ?? 0,
  };
  const [edits, setEdits] = useState<Partial<Draft> | null>(null);
  const draft: Draft = { ...saved, ...edits };
  const rateDirty = !!edits && ("up" in edits || "down" in edits) && (draft.up !== saved.up || draft.down !== saved.down);
  const schedDirty = !!edits && "schedule" in edits && !sameSchedule(draft.schedule, saved.schedule);
  const quotaDirty = !!edits && "quota" in edits && draft.quota !== saved.quota;
  const dirty = rateDirty || schedDirty || quotaDirty;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [password, setPassword] = useState("");
  const [passError, setPassError] = useState("");

  const isProtected = !!status?.protected.some((m) => sameMac(m, mac));
  const self = sameMac(status?.operator_mac, mac);
  const locked = busy || isProtected || !status;
  const edit = (patch: Partial<Draft>) => {
    if (locked) return;
    setEdits((old) => ({ ...old, ...patch }));
    setNote(null);
    setAsk(null);
  };
  const reset = () => {
    setEdits(null);
    setAsk(null);
    setNote(null);
  };

  const fail = (err: unknown) => setNote({ tone: "bad", text: err instanceof Error ? err.message : tr("操作失败") });

  const save = async (flags: Flags = {}) => {
    if (busy || !dirty) return;
    if (rateDirty && rule?.source === "stock" && !flags.takeover) {
      setAsk({
        kind: "retry",
        flags: { ...flags, takeover: true },
        confirm: tr("保存"),
        text: tr("这台设备的限速是在原厂页面里设置的。保存后改由本面板管理，以后清除策略时会一起删除。"),
      });
      return;
    }
    const req: PolicyRequest = {};
    if (rateDirty) req.rate = { up_mbps: draft.up, down_mbps: draft.down };
    if (schedDirty) req.schedule = draft.schedule;
    if (quotaDirty) req.quota_gb = draft.quota;
    if (flags.enable_qos) req.enable_qos = true;
    if (flags.confirm_self) req.confirm_self = true;
    setBusy(true);
    setAsk(null);
    setNote(null);
    try {
      await savePolicy(mac, req);
      setEdits(null);
      setNote({ tone: "ok", text: rateDirty ? tr("已保存，并已从原厂读回核对") : tr("已保存") });
    } catch (err) {
      if (err instanceof PolicyError && err.code === "qos_off") {
        setAsk({ kind: "retry", text: err.message, flags: { ...flags, takeover: true, enable_qos: true }, confirm: tr("打开并保存") });
      } else if (err instanceof PolicyError && err.code === "self_block") {
        setAsk({ kind: "retry", text: err.message, flags: { ...flags, takeover: true, confirm_self: true }, confirm: tr("仍要保存") });
      } else {
        if (err instanceof PolicyError && (err.code === "no_password" || err.code === "bad_password")) void policyStore.refresh();
        fail(err);
      }
    } finally {
      setBusy(false);
    }
  };

  const clear = async (keepRate = false) => {
    setBusy(true);
    setAsk(null);
    setNote(null);
    try {
      await clearPolicy(mac, keepRate);
      setEdits(null);
      setNote({ tone: "ok", text: tr("已清除") });
    } catch (err) {
      if (!keepRate && err instanceof PolicyError && ["no_password", "bad_password", "stock_failed", "stock_unverified", "unsupported"].includes(err.code)) {
        setAsk({ kind: "keep-rate", text: tr("限速没删掉：{0} 要先只清除定时断网和流量配额吗？", err.message) });
      } else fail(err);
    } finally {
      setBusy(false);
    }
  };

  const lift = async () => {
    setBusy(true);
    setNote(null);
    try {
      await liftPolicy(mac);
      const until = policyStore.get().status?.devices.find((d) => sameMac(d.mac, mac))?.override_until;
      setNote({ tone: "ok", text: tr("已放行，{0} 后恢复限制", clock(until)) });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setBusy(true);
    setPassError("");
    try {
      await verifyStockPassword(password);
      setPassword("");
      await Promise.all([policyStore.loadRates(true), refreshCapabilities()]);
    } catch (err) {
      setPassError(err instanceof Error ? err.message : tr("验证失败"));
    } finally {
      setBusy(false);
    }
  };

  const openRate = (open: boolean) => {
    if (open && rates?.state === "unknown" && !ratesBusy && (rateCap.state === "available" || rateNotRead)) void policyStore.loadRates();
  };
  const rateValue = (v: number) => {
    if (rateDirty || rateKnown) return speed(v);
    if (ratesBusy) return tr("读取中…");
    if (needsStockPass) return isWrongPass ? tr("原厂密码已失效") : tr("需要原厂密码");
    if (rateCap.state === "disabled" && !rateNotRead) {
      if (rateCapKind === "preparing") return tr("正在准备");
      if (rateCapKind === "error") return tr("读取失败");
      return rateCap.message || tr("未就绪");
    }
    switch (rates?.state) {
      case "no_password":
        return tr("需要原厂密码");
      case "bad_password":
        return tr("原厂密码已失效");
      case "unsupported":
        return tr("不支持");
      case "error":
        return tr("读取失败");
      default:
        return tr("点开查看");
    }
  };

  const ratePane = (key: "up" | "down", label: string) => {
    let body: ReactNode;
    if (rateKnown || rateDirty) {
      body = (
        <>
          <ConsoleSlider ariaLabel={label} min={0} max={500} stops={SPEED_STOPS} value={draft[key]} formatLabel={speed}
            disabled={locked} onChange={(v) => edit({ [key]: v })} />
          <div className="dp-presets">
            {SPEED_PRESETS.map((v) => (
              <button type="button" key={v} disabled={locked} aria-pressed={draft[key] === v} onClick={() => edit({ [key]: v })}>
                {v ? `${v}M` : tr("不限")}
              </button>
            ))}
          </div>
          <p className="dp-note">
            {tr("由路由器原厂限速执行，保存时会登录一次原厂管理页面。")}
            {rates?.qos_enabled === false ? " " + tr("原厂 QoS 总开关现在是关的，保存时会先问你是否打开。") : ""}
          </p>
        </>
      );
    } else if (ratesBusy) {
      body = <p className="dp-note">{tr("正在登录原厂页面读取限速…")}</p>;
    } else if (needsStockPass) {
      body = (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void verify(); }}>
          <p className="dp-alert">
            {isWrongPass
              ? (rateCap.message || tr("保存的原厂管理密码已经失效，请重新输入。"))
              : (rateCap.message || tr("限速要通过路由器原厂管理页面设置，请先输入原厂管理密码。"))}
          </p>
          <div className="dp-pass">
            <input className="u5-input" type="password" autoComplete="off" aria-label={tr("原厂管理密码")} placeholder={tr("原厂管理页面的登录密码")}
              value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
            <Button variant="primary" type="submit" disabled={busy || !password}>{tr("验证")}</Button>
          </div>
          {passError && <p className="dp-alert" role="alert">{passError}</p>}
          <p className="dp-note">{tr("密码只保存在路由器上，不会显示出来，也不会打开 AI 的权限。")}</p>
        </form>
      );
    } else if (rateCap.state === "disabled" && !rateNotRead) {
      body = (
        <CapabilityNotice
          entry={rateCap}
          onRetry={() => void Promise.all([refreshCapabilities(), policyStore.loadRates(true)])}
        />
      );
    } else if (rates?.state === "unsupported") {
      body = <p className="dp-note">{rates.message || tr("这台路由器不支持原厂限速")}</p>;
    } else if (rates?.state === "error") {
      body = (
        <div className="flex flex-wrap items-center gap-2">
          <p className="dp-alert flex-1">{rates.message}</p>
          <Button onClick={() => void policyStore.loadRates(true)}>{tr("重试")}</Button>
        </div>
      );
    } else {
      body = <p className="dp-note">{tr("正在读取…")}</p>;
    }
    return (
      <details open={needsStockPass && key === "up" ? true : undefined} onToggle={(e) => openRate(e.currentTarget.open)}>
        <summary>
          <span>{label}</span>
          {rule?.source === "stock" && !rateDirty && <span className={`u5-badge dp-badge-muted ${toneClass.muted}`}>{tr("原厂页面设置")}</span>}
          {rateDirty && draft[key] !== saved[key] && <span className="dp-dirty" aria-label={tr("未保存")} />}
          <span>{rateValue(draft[key])}</span>
        </summary>
        <div className="dp-body">{body}</div>
      </details>
    );
  };

  const s = draft.schedule;
  const crosses = s.start > s.end;
  const usage = status?.usage[mac.toLowerCase()] ?? dev?.usage;
  const restricts = !!dev?.schedule?.enabled || !!dev?.quota_gb;
  const panelRate = rule?.source === "panel";
  const clearable = !!dev && (!!dev.schedule || !!dev.quota_gb || panelRate || !!dev.override_until);

  const clearText = () => {
    const parts: string[] = [];
    if (dev?.schedule?.enabled) parts.push(tr("定时断网（{0}）", scheduleText(dev.schedule)));
    if (dev?.quota_gb) parts.push(tr("每日 {0} GB 流量配额", dev.quota_gb));
    if (panelRate && rule) parts.push(tr("本面板设置的限速（↑ {0} / ↓ {1}）", speed(rule.up_mbps), speed(rule.down_mbps)));
    if (dev?.override_until) parts.push(tr("正在进行的放行"));
    if (!parts.length) parts.push(tr("已关闭的定时设置"));
    const keep = [rule?.source === "stock" && tr("原厂页面设置的限速"), (dev?.paused || dev?.pause_until) && tr("设备页的暂停上网")].filter(Boolean);
    return tr("将删除 {0} 的：{1}。", name, parts.join(tr("、"))) + (keep.length ? tr("{0}不受影响。", keep.join(tr("、"))) : "");
  };

  return (
    <div className="dp-editor">
      {isProtected && <p className="dp-note py-2">{tr("路由器和子路由不能设置管控，否则整个家里的网络都会受影响。")}</p>}
      {status && !status.clock_ok && (
        <p className="dp-alert py-2">{tr("路由器时间还没校准，定时断网和流量配额暂不执行，限速不受影响。")}</p>
      )}
      {dev?.random_mac && (
        <p className="dp-note py-2">{tr("这台设备开了私有地址（随机 MAC）。它换了地址后，这里的限制会失效。")}</p>
      )}
      {self && <p className="dp-note py-2">{tr("这是你正在用的设备。会让它马上断网的设置，保存前会再确认一次。")}</p>}

      {rateSupported && ratePane("up", tr("上传限速"))}
      {rateSupported && ratePane("down", tr("下载限速"))}

      {scheduleSupported && (
      <details>
        <summary>
          <span>{tr("定时断网")}</span>
          {schedDirty && <span className="dp-dirty" aria-label={tr("未保存")} />}
          <span>{scheduleCap.state === "disabled" ? defaultReasonMessage(scheduleCap) || tr("未就绪") : scheduleText(s)}</span>
        </summary>
        <div className="dp-body">
          {scheduleCap.state === "disabled" ? (
            <CapabilityNotice entry={scheduleCap} />
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <span>{tr("启用定时断网")}</span>
                <ToggleSwitch checked={s.enabled} disabled={locked} ariaLabel={tr("启用定时断网")} onChange={() => edit({ schedule: { ...s, enabled: !s.enabled } })} />
              </div>
              <div className="dp-days" role="group" aria-label={tr("断网的日子")}>
                {WEEK_ORDER.map((d) => (
                  <button type="button" key={d} disabled={locked || !s.enabled} aria-pressed={!!(s.days & (1 << d))}
                    onClick={() => edit({ schedule: { ...s, days: s.days ^ (1 << d) } })}>
                    {dayName(d)}
                  </button>
                ))}
              </div>
              <div className="dp-presets">
                {([[WORKDAYS, tr("工作日")], [WEEKEND, tr("周末")], [EVERYDAY, tr("每天")]] as const).map(([days, label]) => (
                  <button type="button" key={days} disabled={locked || !s.enabled} aria-pressed={s.days === days} onClick={() => edit({ schedule: { ...s, days } })}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="dp-times">
                <span>{tr("从")}</span>
                <input className="u5-input" type="time" aria-label={tr("断网开始时间")} value={s.start} disabled={locked || !s.enabled}
                  onChange={(e) => e.target.value && edit({ schedule: { ...s, start: e.target.value } })} />
                <span>{tr("到")}</span>
                <input className="u5-input" type="time" aria-label={tr("恢复上网时间")} value={s.end} disabled={locked || !s.enabled}
                  onChange={(e) => e.target.value && edit({ schedule: { ...s, end: e.target.value } })} />
                {crosses && <span>{tr("（次日）")}</span>}
              </div>
              {s.enabled && s.days === 0 && <p className="dp-alert">{tr("请至少选一天")}</p>}
              {s.enabled && s.start === s.end && <p className="dp-alert">{tr("开始和结束时间不能相同")}</p>}
              <p className="dp-note">
                {tr("按路由器时间（{0}）执行，选的是开始那天；跨过午夜会一直断到次日结束时间。已经建立的连接可能要过一会儿才断开。", status?.time_zone || "UTC+8")}
              </p>
            </>
          )}
        </div>
      </details>
      )}

      {quotaSupported && (
      <details>
        <summary>
          <span>{tr("每日流量配额")}</span>
          {quotaDirty && <span className="dp-dirty" aria-label={tr("未保存")} />}
          <span>{quotaCap.state === "disabled" ? defaultReasonMessage(quotaCap) || tr("未就绪") : quotaText(draft.quota)}</span>
        </summary>
        <div className="dp-body">
          {quotaCap.state === "disabled" ? (
            <CapabilityNotice entry={quotaCap} />
          ) : (
            <>
              <ConsoleSlider ariaLabel={tr("每日流量配额")} min={0} max={50} stops={QUOTA_STOPS} value={draft.quota} formatLabel={quotaText}
                disabled={locked} onChange={(v) => edit({ quota: v })} />
              <p className="dp-note">
                {tr("用完后断网到次日 0 点。")}
                {usage?.known
                  ? tr("今日已用约 {0} GB。", gb(usage.bytes)) + (usage.lossy ? tr("路由器重启前最后一段时间的用量可能没记上。") : "")
                  : usage
                    ? tr("今天开始统计得晚，只记到约 {0} GB，今日不按配额断网。", gb(usage.bytes))
                    : tr("今日用量还不知道，在知道之前不会按配额断网。")}
              </p>
              {status?.usage_note && <p className="dp-note">{trServer(status.usage_note)}</p>}
            </>
          )}
        </div>
      </details>
      )}

      {note && <p role="status" className={`${note.tone === "ok" ? "dp-note dp-ok" : "dp-alert"} py-2`}>{note.text}</p>}

      {ask && (
        <div className={`dp-confirm ${ask.kind === "clear" ? "dp-danger" : ""}`} role="alert">
          <span>{ask.text}</span>
          <div className="dp-actions">
            <Button variant="ghost" disabled={busy} onClick={() => setAsk(null)}>{tr("取消")}</Button>
            {ask.kind === "retry" && <Button variant="primary" disabled={busy} onClick={() => void save(ask.flags)}>{ask.confirm}</Button>}
            {ask.kind === "clear" && <Button variant="danger-solid" disabled={busy} onClick={() => void clear()}>{tr("确认清除")}</Button>}
            {ask.kind === "keep-rate" && <Button variant="danger-solid" disabled={busy} onClick={() => void clear(true)}>{tr("只清除定时和配额")}</Button>}
          </div>
        </div>
      )}

      <div className="dp-actions">
        {footer}
        {dirty ? (
          <>
            <Button disabled={busy} onClick={reset}>{tr("取消")}</Button>
            <Button variant="primary" disabled={busy || (s.enabled && (s.days === 0 || s.start === s.end))} onClick={() => void save()}>
              {busy ? tr("处理中") : tr("保存策略")}
            </Button>
          </>
        ) : (
          <>
            {restricts && (
              <Button disabled={busy || dev?.state === "paused" || !!dev?.override_until} title={dev?.state === "paused" ? tr("放行不会解除设备页的暂停上网") : undefined}
                onClick={() => void lift()}>
                {dev?.override_until ? tr("放行到 {0}", clock(dev.override_until)) : tr("放行 30 分钟")}
              </Button>
            )}
            {clearable && (
              <Button variant="danger" disabled={busy} onClick={() => { setNote(null); setAsk({ kind: "clear", text: clearText() }); }}>{tr("清除策略")}</Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
