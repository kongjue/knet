import { useEffect, useRef, useState } from "react";
import {
  IconActivity, IconArrowRight, IconChevronDown, IconCircleAlert, IconCircleCheck, IconCircleX,
  IconGlobe, IconLaptop, IconMinus, IconNetwork, IconServer, IconWifi,
} from "../../components/v5/KubaiIcons";
import type { V5Module } from "../../components/v5/ConsoleShell";
import { parseRouteFromUrl } from "../../hooks/useRouter";
import { tr } from "../../i18n";
import { CapabilityNotice } from "../../components/CapabilityNotice";
import { capOf, useCapabilities } from "../../engine/capabilities";
import { useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { Banner, ZtePage } from "../zte/ui";
import { diagnose, type Check, type Report, type Status } from "./api";

const clientsOf = (s: TelemetryState) => s.snap.clients;
const nodes = [
  { name: tr("设备##诊断"), icon: IconLaptop, ids: ["device"] },
  { name: tr("接入点"), icon: IconWifi, ids: ["ap", "ping"] },
  { name: tr("路由器"), icon: IconServer, ids: ["dns", "upstream", "filter"] },
  { name: tr("宽带"), icon: IconNetwork, ids: ["route", "line"] },
  { name: tr("网站"), icon: IconGlobe, ids: ["proxy", "node", "site"] },
];
const tones = {
  ok: { icon: IconCircleCheck, label: tr("正常"), color: "var(--u5-ok)" },
  warn: { icon: IconCircleAlert, label: tr("需留意"), color: "var(--u5-warn)" },
  bad: { icon: IconCircleX, label: tr("异常"), color: "var(--u5-bad)" },
  skip: { icon: IconMinus, label: tr("未测"), color: "var(--u5-ink-3)" },
  running: { icon: IconActivity, label: tr("检查中"), color: "var(--u5-blue)" },
};

function Path({ checks, active, done }: { checks: Check[]; active?: Check; done: boolean }) {
  return <ol className="grid grid-cols-5 py-6 md:py-9">
    {nodes.map(({ name, icon: Icon, ids }, i) => {
      const states = checks.filter(c => ids.includes(c.id)).map(c => c.status);
      const status = active && ids.includes(active.id) ? "running"
        : (["bad", "warn", "ok", "skip"] as Status[]).find(s => states.includes(s)) ?? (done ? "skip" : undefined);
      const tone = status && tones[status];
      const color = tone?.color ?? "var(--u5-ink-3)";
      return <li key={name} className="relative flex min-w-0 flex-col items-center text-center" style={{ color }}>
        {i > 0 && <span className="absolute right-[calc(50%+23px)] top-4 w-[calc(100%-46px)] border-t border-current opacity-40 md:right-[calc(50%+32px)] md:top-6 md:w-[calc(100%-64px)]" />}
        <span className={`flex size-8 items-center justify-center rounded-full md:size-12 ${status === "running" ? "motion-safe:animate-pulse" : ""}`}
          style={{ background: "color-mix(in srgb, currentColor 10%, transparent)" }}>
          <Icon size={22} className="max-md:size-[18px]" />
        </span>
        <span className="mt-2 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">{name}</span>
        {(done || active) && <span className="mt-1 text-[length:var(--u5-fs-xs)]">{tone?.label ?? tr("等待中")}</span>}
      </li>;
    })}
  </ol>;
}

function Details({ checks }: { checks: Check[] }) {
  return <details className="group border-t border-[var(--u5-hairline)] text-[length:var(--u5-fs-sm)]">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-3.5 text-[var(--u5-ink-2)]">
      {tr("检查明细（{0}）", checks.length)}
      <IconChevronDown size={15} className="group-open:rotate-180" />
    </summary>
    <ul className="divide-y divide-[var(--u5-hairline)] pb-2">
      {checks.map(({ id, status, summary, value }, i) => {
        const { icon: Icon, color, label } = tones[status];
        return <li key={id + i} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5">
          <span className="flex items-center gap-2"><span style={{ color }} aria-label={label}><Icon size={16} /></span>{tr(summary)}</span>
          {value && <span className="u5-mono ml-auto text-right text-[var(--u5-ink-2)] [overflow-wrap:anywhere]">{value}</span>}
        </li>;
      })}
    </ul>
  </details>;
}

interface Props {
  mac: string;
  select: (module: V5Module, tab?: string) => void;
  open: (id: string) => void;
  embedded?: boolean;
}

export default function DiagnosePage({ mac, select, open, embedded = false }: Props) {
  const caps = useCapabilities();
  const diagCap = capOf(caps, "diagnose");
  const clients = useTelemetrySlice(clientsOf);
  const options = clients.filter(c => c.mac).sort((a, b) => Number(b.online) - Number(a.online));
  const [device, setDevice] = useState(mac.toUpperCase());
  const [target, setTarget] = useState("");
  const [checks, setChecks] = useState<Check[]>([]);
  const [active, setActive] = useState<Check>();
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function reset() {
    setChecks([]);
    setReport(undefined);
    setError("");
  }
  function cancel() {
    request.current?.abort();
    request.current = null;
    setActive(undefined);
    reset();
  }
  async function start() {
    if (request.current) return;
    reset();
    const controller = new AbortController();
    request.current = controller;
    setActive({ id: "device", status: "running", summary: "正在检查设备" });
    const timer = window.setTimeout(() => controller.abort(), 32_000);
    try {
      const result = await diagnose(device, target.trim(), controller.signal, c => {
        if (controller.signal.aborted) return;
        if (c.status === "running") setActive(c);
        else setChecks(prev => [...prev, c]);
      });
      if (!controller.signal.aborted) {
        setChecks(result.checks);
        setReport(result);
      }
    } catch (err) {
      if (request.current === controller) {
        setError(controller.signal.aborted ? tr("检查超时，请稍后再试") :
          err instanceof Error && !(err instanceof TypeError || err instanceof SyntaxError) ? err.message : tr("检查中断，请重试"));
      }
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setActive(undefined);
      }
    }
  }

  const client = options.find(c => c.mac.toUpperCase() === report?.device?.toUpperCase());
  function follow(route: string) {
    const [path, search] = route.split("?");
    const to = parseRouteFromUrl(path, search ?? "", "");
    if (to?.module === "clients" && client) open(client.id);
    else if (to) select(to.module, to.tab);
  }

  const tone = report ? tones[report.overall] : tones.running;
  const StatusIcon = tone.icon;
  const hint = active ? tr("最多需要 30 秒，随时可以取消。") : tr("选一台设备，填入打不开的网址。留空会检查 www.baidu.com。");
  const content = (
    <div className={embedded ? "flex w-full flex-col gap-4 text-[length:var(--u5-fs-base)] text-[var(--u5-ink)]" : "mx-auto flex w-full max-w-[880px] flex-col gap-4 text-[length:var(--u5-fs-base)] text-[var(--u5-ink)] md:mt-5 md:gap-5"}>
      <CapabilityNotice entry={diagCap} />
      <section aria-live="polite" className="flex items-start gap-3 px-1 md:px-0">
        <span className={`mt-0.5 shrink-0 ${active ? "motion-safe:animate-pulse" : ""}`} style={{ color: tone.color }}><StatusIcon size={24} /></span>
        <div className="min-w-0">
          {embedded ? (
            <h3 className="text-[length:var(--u5-fs-md)] font-semibold tracking-tight">
              {report ? tr(report.verdict.title) : active ? tr(active.summary) : tr("网页打不开？")}
            </h3>
          ) : (
            <h1 className="text-[length:var(--u5-fs-lg)] font-semibold tracking-tight">
              {report ? tr(report.verdict.title) : active ? tr(active.summary) : tr("网页打不开？")}
            </h1>
          )}
          <p className="mt-1 leading-relaxed text-[var(--u5-ink-2)]">{report ? tr(report.verdict.detail) : hint}</p>
          {report && report.verdict.actions.length > 0 && <div className="mt-3 flex flex-wrap gap-2">
            {report.verdict.actions.map(a => <button key={a.route} className="u5-btn u5-btn-secondary" onClick={() => follow(a.route)}>
              {tr(a.label)}<IconArrowRight size={14} />
            </button>)}
          </div>}
        </div>
      </section>
      <div className="u5-m-card px-4 pt-4 md:border md:border-[var(--u5-hairline)] md:px-6 md:pt-6 md:shadow-none">
        <form onSubmit={ev => { ev.preventDefault(); void start(); }} className="grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto]">
          <label className="grid min-w-0 gap-1.5 font-medium">{tr("检查设备")}
            <select className="u5-input !h-10 truncate" value={device} disabled={!!active} onChange={ev => { reset(); setDevice(ev.target.value); }}>
              <option value="">{tr("本机")}</option>
              {device && !options.some(c => c.mac.toUpperCase() === device) && <option value={device}>{tr("所选设备")}</option>}
              {options.map(c => <option key={c.id} value={c.mac.toUpperCase()}>
                {c.alias || c.name || c.hostname || c.mac}{c.ip ? " · " + c.ip : ""}{!c.online ? " · " + tr("离线") : ""}
              </option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-1.5 font-medium">{tr("网址（可选）")}
            <input className="u5-input !h-10" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false}
              value={target} disabled={!!active} maxLength={2048} placeholder={tr("输入域名或粘贴网址")}
              onChange={ev => { reset(); setTarget(ev.target.value); }}
              onPaste={ev => {
                const text = ev.clipboardData.getData("text").trim();
                try {
                  const url = new URL(text.includes("://") ? text : "https://" + text);
                  ev.preventDefault();
                  reset();
                  setTarget(/^https?:$/.test(url.protocol) && !url.username && !url.password ? url.origin : "");
                  if (!/^https?:$/.test(url.protocol) || url.username || url.password) setError(tr("请输入不含账号密码的网页地址"));
                } catch { ev.preventDefault(); setError(tr("请输入有效网址")); }
              }} />
          </label>
          {active ? <button key="stop" type="button" onClick={cancel} className="u5-btn u5-btn-secondary !h-10 !px-6">{tr("取消检查")}</button>
            : <button key="start" type="submit" className="u5-btn u5-btn-primary !h-10 !px-6"><IconActivity size={17} />{report ? tr("重新检查") : tr("开始检查")}</button>}
        </form>
        {error && <div className="mt-3"><Banner tone="bad">{error}</Banner></div>}
        <Path checks={checks} active={active} done={!!report} />
        {report && <div className="mb-3 break-words text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          {client ? client.alias || client.name : report.device || tr("仅检查路由器")} · {report.host}
        </div>}
        {checks.length > 0 && <Details checks={checks} />}
      </div>
    </div>
  );
  return embedded ? content : <ZtePage title={tr("网络诊断")}>{content}</ZtePage>;
}
