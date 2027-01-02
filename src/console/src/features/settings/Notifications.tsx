import { useState } from "react";
import { localeTag, tr } from "../../i18n";
import { zte } from "../../engine/zteApi";
import { capOf, useCapabilities } from "../../engine/capabilities";
import { CapabilityNotice } from "../../components/CapabilityNotice";
import { telemetryStore } from "../../store/telemetryStore";
import { Button, ToggleSwitch } from "../../components/ui/Primitives";
import { Banner, Empty, Section, SettingRow, useAction, useRouterData } from "../zte/ui";

type Channel = { id: string; enabled: boolean; target?: string; chat_id?: string; topic?: string; group?: string };
type Delivery = {
  time: string; event: string; channel: string; ok: boolean; message?: string;
  devices?: { mac: string; name: string }[];
};
type Preferences = {
  preferences?: Record<string, boolean>; channels?: Channel[]; cooldown_minutes: number;
  quiet_hours?: { enabled: boolean; start: string; end: string }; hourly_limit?: number; history?: Delivery[];
};
type Navigation = { onOpenClient: (id: string) => void; onOpenTimeline: (mac: string) => void };

const events: Record<string, [string, string]> = {
  wan: [tr("宽带断开或恢复"), tr("断开满 1 分钟提醒，恢复时告诉你断了多久。")],
  mesh: [tr("子路由离线或恢复"), tr("离线满 3 分钟提醒，重新连上也会通知。")],
  new_device: [tr("陌生设备首次接入"), tr("只提醒第一次出现的设备，手机使用私有地址时也可能触发。")],
  wan_ip: [tr("公网地址变化"), tr("宽带的公网 IPv4 地址变化时提醒。")],
  high_temp: [tr("路由器持续高温"), tr("芯片温度达到 85°C 并持续 10 分钟时提醒。")],
  core_crash: [tr("服务异常退出"), tr("网络服务意外停止时提醒。")],
  pcdn_ratio: [tr("异常上传"), tr("开启上传监测后，上传量异常时提醒。")],
  plugin_low_space: [tr("插件空间不足"), tr("插件可用空间过低时提醒。")],
  safe_mode: [tr("安全模式"), tr("路由器进入安全模式时提醒。")],
};
const fields: Record<string, string[]> = {
  pushplus: ["token", "topic"], serverchan: ["token"], wecom: ["url"], bark: ["token", "url", "group"],
  telegram: ["token", "chat_id"], webhook: ["url"],
};
const channelNames: Record<string, string> = {
  pushplus: "PushPlus", serverchan: tr("Server 酱"), wecom: tr("企业微信"), bark: "Bark", telegram: "Telegram", webhook: "Webhook",
};
const labels: Record<string, string> = { token: tr("密钥"), topic: tr("群组编码（选填）"), url: tr("服务地址"), group: tr("分组（选填）"), chat_id: tr("会话 ID") };
const guide: Record<string, string> = {
  bark: tr("在 iPhone 上安装 Bark，填入设备密钥或推送地址。"),
  pushplus: tr("用微信登录 PushPlus，复制个人令牌填入密钥栏。"),
  wecom: tr("在企业微信群添加机器人，复制它的 Webhook 地址。"),
};

function Recent({ history, onOpenClient, onOpenTimeline }: Navigation & { history: Delivery[] }) {
  const [more, setMore] = useState(false);
  const show = (mac: string) => {
    const client = telemetryStore.getSnapshot().clients.find((c) => c.mac.toLowerCase() === mac.toLowerCase());
    if (client) onOpenClient(client.id);
    else onOpenTimeline(mac);
  };
  return <Section flatFrom="md" title={tr("最近提醒")}>
    {!history.length && <Empty>{tr("暂无提醒记录")}</Empty>}
    <div className="flex flex-col">
      {history.slice(more ? 0 : -5).reverse().map((item, index) => (
        <div key={index} className="flex items-start justify-between gap-3 border-t border-[var(--u5-hairline)] py-3 first:border-t-0">
          <div className="min-w-0 text-[length:var(--u5-fs-base)] text-[var(--u5-ink)]">
            <div className="whitespace-pre-line [overflow-wrap:anywhere]">{item.message || events[item.event]?.[0] || (item.event === "test" ? tr("测试通知") : tr("系统通知"))}</div>
            <div className="mt-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
              {channelNames[item.channel]} · {new Date(item.time).toLocaleString(localeTag(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
            </div>
            {item.devices?.map((d) => <button type="button" className="mr-4 py-1 text-left break-all text-[var(--u5-blue)] hover:underline" key={d.mac} onClick={() => show(d.mac)}>{tr("查看设备 · {0}", d.name)}</button>)}
          </div>
          <span className={`shrink-0 text-[length:var(--u5-fs-sm)] ${item.ok ? "text-[var(--u5-ok)]" : "text-[var(--u5-bad)]"}`}>{item.ok ? tr("已发送") : tr("发送失败")}</span>
        </div>
      ))}
    </div>
    {history.length > 5 && <Button className="self-start" onClick={() => setMore(!more)}>{more ? tr("收起") : tr("查看全部")}</Button>}
  </Section>;
}

export function Notifications(nav: Navigation) {
  const caps = useCapabilities();
  const alertCap = capOf(caps, "home_alerts");
  const { data, refresh, put, error } = useRouterData(() => zte<Preferences>("notifications"), 60_000);
  const { run, busy, notice } = useAction();
  const [editing, setEditing] = useState("");
  const [area, setArea] = useState("");
  const patch = (body: unknown, section = "channels") => {
    setArea(section);
    return run("save", async () => put(await zte<Preferences>("notifications", "PATCH", body)), tr("通知设置已保存"));
  };
  if (!data) {
    return (
      <>
        <CapabilityNotice entry={alertCap} ignoreReasons={["not_enabled"]} onRetry={() => void refresh()} />
        {error ? <Banner tone="bad">{error}</Banner> : <Empty>{tr("正在读取…")}</Empty>}
      </>
    );
  }
  const channels = data.channels ?? [];
  const enabled = channels.filter((c) => c.enabled).length;
  const quiet = data.quiet_hours;
  const channel = channels.find((c) => c.id === editing);
  const prefs = data.preferences ?? {};
  return <>
    <CapabilityNotice entry={alertCap} ignoreReasons={["not_enabled"]} onRetry={() => void refresh()} />
    {error && <Banner tone="warn">{error}</Banner>}
    <Section flatFrom="md" title={tr("推送渠道")} meta={channels.length ? tr("已开启 {0} / {1}", enabled, channels.length) : undefined}
      note={tr("推送会经过第三方服务。设备信息只发名称和类型，不发 MAC 或公网 IP。")}>
      {!enabled && !!channels.length && <div className="rounded-[var(--u5-r-sm)] bg-[var(--u5-subtle)] px-4 py-3 text-[length:var(--u5-fs-sm)] leading-relaxed text-[var(--u5-ink-2)]">
        <p className="mb-1 font-medium text-[var(--u5-ink)]">{tr("先选一种渠道，启用后就能在手机上收提醒。")}</p>
        {Object.entries(guide).map(([id, text]) => <div key={id} className="flex items-baseline gap-2 py-0.5">
          <button type="button" className="w-20 shrink-0 text-left font-medium text-[var(--u5-blue)] hover:underline" onClick={() => setEditing(id)}>{channelNames[id]}</button>
          <span>{text}</span>
        </div>)}
      </div>}
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-2">
        {channels.map((c) => <div key={c.id} className="flex items-center justify-between gap-2 border-b border-[var(--u5-hairline)] py-2.5">
          <div className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">
            {channelNames[c.id]} {c.enabled && <span className="ml-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ok)]">{tr("已开启")}</span>}
          </div>
          <div className="flex shrink-0 gap-2">
            {c.enabled && <Button disabled={!!busy} onClick={() => {
              setArea("channels");
              void run("test", async () => {
                try { await zte("notifications/test", "POST", { channel: c.id }); }
                finally { await refresh(); }
              }, tr("已发送测试通知"));
            }}>{tr("发送测试")}</Button>}
            <Button aria-label={tr("配置 {0}", channelNames[c.id])} aria-expanded={editing === c.id} disabled={!!busy} onClick={() => setEditing(editing === c.id ? "" : c.id)}>{editing === c.id ? tr("收起") : tr("配置")}</Button>
          </div>
        </div>)}
      </div>
      {!channels.length && <Empty>{tr("暂无推送渠道")}</Empty>}
      {channel && fields[editing] && <form key={editing} className="flex flex-col gap-3 rounded-[var(--u5-r-sm)] bg-[var(--u5-subtle)] p-3.5" onSubmit={(e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        const on = values.has("enabled");
        const valuesSet = (k: string) => String(values.get(k) ?? "").trim();
        if (on && !channel.target && !valuesSet("token") && !valuesSet("url")) {
          setArea("channels");
          void run("check", async () => { throw new Error(tr("请先填写密钥或服务地址。")); }, "");
          return;
        }
        void patch({ channels: { [editing]: { ...Object.fromEntries(values), enabled: on } } }).then((ok) => { if (ok) setEditing(""); });
      }}>
        <label className="inline-flex cursor-pointer items-center gap-2 text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">
          <input className="h-4 w-4 accent-[var(--u5-blue)]" type="checkbox" name="enabled" defaultChecked={channel.enabled || !channel.target} />
          {tr("启用 {0}", channelNames[editing])}
        </label>
        {guide[editing] && <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{guide[editing]}</p>}
        {fields[editing].map((key) => {
          const secret = key === "token" || key === "url";
          return <label key={key} className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
            <span>{labels[key]}</span>
            <input className="u5-input" name={key} type={secret ? "password" : "text"} autoComplete="off"
              placeholder={secret && channel.target ? tr("留空保留原值") : ""}
              defaultValue={secret ? "" : channel[key as "topic" | "group" | "chat_id"]} />
          </label>;
        })}
        <Button className="self-start" variant="primary" type="submit" disabled={!!busy}>{tr("保存")}</Button>
      </form>}
      {area === "channels" && notice}
    </Section>

    <Section flatFrom="md" title={tr("什么时候提醒我")}>
      <div className="flex flex-col">
        {Object.entries(events).filter(([id]) => id in prefs).map(([id, [label, note]]) => (
          <SettingRow key={id} label={label} note={note}>
            <ToggleSwitch ariaLabel={label} checked={prefs[id]} disabled={!!busy}
              onChange={() => void patch({ preferences: { [id]: !prefs[id] } }, "events")} />
          </SettingRow>
        ))}
      </div>
      {area === "events" && notice}
    </Section>

    <Section flatFrom="md" title={tr("提醒时间与频率")}>
      {quiet && <SettingRow label={tr("免打扰")} note={tr("仅宽带恢复和子路由提醒会延后，时段结束后合并发送。")}>
        <ToggleSwitch ariaLabel={tr("免打扰")} checked={quiet.enabled} disabled={!!busy}
          onChange={() => void patch({ quiet_hours: { ...quiet, enabled: !quiet.enabled } }, "schedule")} />
      </SettingRow>}
      <form className="flex flex-col gap-4 text-[length:var(--u5-fs-base)] text-[var(--u5-ink)]" onSubmit={(e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        void patch({
          ...(quiet?.enabled && { quiet_hours: { enabled: true, start: values.get("start"), end: values.get("end") } }),
          ...(data.hourly_limit && { hourly_limit: Number(values.get("limit")) }),
          cooldown_minutes: Number(values.get("minutes")),
        }, "schedule");
      }}>
        {quiet?.enabled && <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{tr("免打扰时段（北京时间）")}</span>
          <div className="flex items-center gap-2">
            <input className="u5-input u5-mono !w-auto" type="time" name="start" aria-label={tr("开始时间")} key={`start-${quiet.start}`} required defaultValue={quiet.start} />
            <span>{tr("至")}</span>
            <input className="u5-input u5-mono !w-auto" type="time" name="end" aria-label={tr("结束时间")} key={`end-${quiet.end}`} required defaultValue={quiet.end} />
          </div>
        </div>}
        {data.hourly_limit != null && <label className="flex items-center justify-between gap-3">
          <span>{tr("每小时最多提醒几条")}<span className="mt-0.5 block text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("家庭网络提醒超出上限后，合并到下一条发送。")}</span></span>
          <input key={data.hourly_limit} className="u5-input u5-mono !w-24" name="limit" type="number" min={1} max={60} required defaultValue={data.hourly_limit} />
        </label>}
        <label className="flex items-center justify-between gap-3">
          {tr("同类系统通知间隔（分钟）")}
          <input key={data.cooldown_minutes} className="u5-input u5-mono !w-24" name="minutes" type="number" min={0} max={1440} required defaultValue={data.cooldown_minutes} />
        </label>
        <Button className="self-end" disabled={!!busy} type="submit">{tr("保存")}</Button>
      </form>
      {area === "schedule" && notice}
    </Section>
    <Recent history={data.history ?? []} {...nav} />
  </>;
}
