import { useState } from "react";
import { tr } from "../../i18n";
import { useMetrics, usePortHistory, type PortMetrics } from "../../hooks/useMetrics";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { fmtBytesShort, zte } from "../../engine/zteApi";
import {
  deviceInfo,
  formatPortsSpec,
  isSr1010Chassis,
  isSupported,
  portNameByRole,
  useCapabilities,
} from "../../engine/capabilities";
import { useRouterData } from "../../features/zte/ui";
import { Radio } from "../../features/hardware/Radio";
import { DeviceIcon } from "../DeviceIcon";
import { GenericChassis } from "../GenericChassis";
import { SR1010Chassis, type Perspective } from "../SR1010Chassis";
import "../sr1010.css";
import { DualAreaChart, InlineSparkline, fmtCompactRate, fmtUptimeZh } from "./ConsolePrimitives";
import "../../features/hardware/hardware.css";

/** A short history repeats each sample over several bars, so the chart is full from the start. */
const fillBars = <T,>(list: T[]) => list.flatMap((v) => Array<T>(Math.ceil(96 / list.length)).fill(v));

const select = ({ snap }: TelemetryState) => ({
  router: snap.router,
  ports: snap.ports,
  clients: snap.clients,
  zte: snap.zte,
});
interface Info {
  firmware?: string;
  hardware?: { cpu_name?: string; cpu_cores?: number; ram_mb?: number; flash_mb?: number };
}
const time = (at: string) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
function rates(wan: boolean, p: Pick<PortMetrics, "rx_bps" | "tx_bps">) {
  return { up: (wan ? p.tx_bps : p.rx_bps) / 1e6, down: (wan ? p.rx_bps : p.tx_bps) / 1e6 };
}
function Meter({ label, value, percent, tone = "var(--rate-up)" }: { label: string; value: string; percent?: number; tone?: string }) {
  return (
    <div>
      <div className="hw-between">
        <span>{label}</span>
        <b>{value}</b>
      </div>
      {percent != null && (
        <div className="mt-1 h-1.5 overflow-hidden rounded bg-[var(--u5-hairline)]">
          <div className="h-full rounded" style={{ width: Math.min(100, percent) + "%", background: percent >= 90 ? "var(--u5-bad)" : percent >= 80 ? "var(--u5-warn)" : tone }} />
        </div>
      )}
    </div>
  );
}

/** A day of readings on a scale of at least 20 degrees, so a change of one degree stays small. */
function TempChart({ temps }: { temps: { at: string; c: number }[] }) {
  const values = temps.map((t) => t.c);
  const low = Math.min(...values), high = Math.max(...values);
  const step = high - low > 30 ? 20 : 10;
  const from = Math.floor((low - 5) / step) * step;
  const to = Math.max(from + 2 * step, Math.ceil((high + 5) / step) * step);
  const y = (c: number) => 100 - ((c - from) / (to - from)) * 100;
  const x = (i: number) => (600 * i) / (values.length - 1);
  // Readings are whole degrees; averaging neighbours turns the stairs into a curve.
  const smooth = values.map((_, i) => {
    const near = values.slice(Math.max(0, i - 3), i + 4);
    return i === values.length - 1 ? values[i] : near.reduce((n, v) => n + v, 0) / near.length;
  });
  const points = smooth.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const ticks = [to, (to + from) / 2, from];
  const now = values[values.length - 1];
  return (
    <div className="u5-mono grid grid-cols-[32px_1fr] text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
      <div className="relative h-24">
        {ticks.map((t) => (
          <span key={t} className="absolute right-2 -translate-y-1/2" style={{ top: y(t) + "%" }}>{t}°</span>
        ))}
      </div>
      <div className="relative h-24">
        <svg viewBox="0 0 600 100" preserveAspectRatio="none" className="block h-full w-full overflow-visible" role="img" aria-label={tr("处理器温度")}>
          <defs>
            <linearGradient id="hwTempFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--rate-up)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--rate-up)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {ticks.map((t, i) => (
            <line key={t} x1="0" x2="600" y1={y(t)} y2={y(t)} stroke={i === 2 ? "var(--u5-border)" : "var(--u5-hairline)"} strokeDasharray={i === 2 ? undefined : "3 4"} vectorEffect="non-scaling-stroke" />
          ))}
          <polygon points={`0,100 ${points} 600,100`} fill="url(#hwTempFill)" />
          <polyline points={points} fill="none" stroke="var(--rate-up)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="absolute right-0 h-2 w-2 -translate-y-1/2 translate-x-1/2 rounded-full bg-[var(--rate-up)] ring-2 ring-[var(--u5-surface)]" style={{ top: y(now) + "%" }} />
        <b className="absolute right-1.5 -translate-y-full rounded bg-[var(--u5-surface)]/90 px-1 leading-tight !text-[var(--rate-up)]" style={{ top: `calc(${y(now)}% - 4px)` }}>{now}°C</b>
      </div>
      <span />
      <div className="hw-between mt-1.5">
        <span>{time(temps[0].at)}</span>
        <span>{time(temps[Math.floor(temps.length / 2)].at)}</span>
        <span>{tr("现在")}</span>
      </div>
    </div>
  );
}

export function HardwareV5({ activeTab = "ports" }: { activeTab?: string }) {
  return (
    <div
      className="hw-page mx-auto flex w-full max-w-[1440px] flex-col gap-4 px-4 py-4 lg:gap-6 lg:px-8 lg:py-6"
      role="tabpanel"
    >
      {activeTab === "radio" ? <Radio /> : <Ports />}
    </div>
  );
}

function Ports() {
  const { router, ports, clients, zte: sys } = useTelemetrySlice(select, shallowEqual);
  const caps = useCapabilities();
  const dev = deviceInfo(caps);
  const sr1010 = isSr1010Chassis(caps);
  const usbSupported = isSupported(caps, "usb_storage");
  const live = useMetrics(),
    past = usePortHistory();
  const { data } = useRouterData(() => zte<Info>("system/info"), 300000);
  const hw = data?.hardware;
  const defaultPort =
    portNameByRole(caps, "wan")?.toLowerCase() ??
    ports.find((p) => p.role === "WAN1")?.id.toLowerCase() ??
    ports[0]?.id.toLowerCase() ??
    "eth0";
  const [selected, setSelected] = useState("");
  const [openPort, setOpenPort] = useState("");
  const [view, setView] = useState<Perspective>("rear");
  const [manual, setManual] = useState(false);
  const temps = past?.temps ?? [];
  const degrees = temps.map((t) => t.c);
  const carriers: Record<string, string> = {
    mobile: tr("中国移动"),
    telecom: tr("中国电信"),
    unicom: tr("中国联通"),
    broadnet: tr("中国广电"),
  };
  const rows = ports.map((p) => {
    const id = p.id.toLowerCase(),
      wan = p.role === "WAN1" || p.role === "WAN2";
    const m = live?.ports.find((x) => x.name === id);
    const line = live?.lines.find((x) => x.id === p.role.toLowerCase());
    const devices = clients.filter((c) => c.online && router.hardwareIo?.lanPorts?.[c.mac.toLowerCase()] === id);
    const node = devices.find((c) => c.kind === "mesh-ap");
    // The machine the others run in or sit behind stands for the socket.
    const peer = node ?? devices.find((c) => devices.some((d) => d.hostId === c.id)) ?? devices[0];
    const connected = m?.link ?? p.status !== "down";
    const speed = m ? m.speed_mbps : p.speedMbps;
    const link = !connected ? tr("未连接") : speed ? (speed >= 1000 ? speed / 1000 + "G" : speed + "M") : tr("已连接");
    const name = wan
      ? line?.carrier
        ? (carriers[line.carrier] ?? line.carrier)
        : tr("宽带")
      : peer
        ? (peer.alias || peer.name) + (!node && devices.length > 1 ? tr(" 等 {0} 台", devices.length) : "")
        : "";
    const history = past?.ports.find((x) => x.name === id)?.history ?? [];
    const series = history.map((x) => rates(wan, x));
    const rate = m?.rates_valid && connected ? rates(wan, m) : null;
    const traffic = rate ? (
      <span className="u5-mono flex justify-end gap-2 whitespace-nowrap">
        <span className="text-[var(--rate-up)]">↑ {fmtCompactRate(rate.up)}</span>
        <span className="text-[var(--rate-down)]">↓ {fmtCompactRate(rate.down)}</span>
      </span>
    ) : (
      "—"
    );
    return {
      id,
      role: p.role,
      peer: wan ? undefined : peer,
      devices,
      name,
      lead: peer ? peer.alias || peer.name : "",
      link,
      traffic,
      errors: m?.errors ?? "—",
      down: series.map((x) => x.down),
      up: series.map((x) => x.up),
      times: history.map((x) => time(x.at)),
    };
  });
  const active = rows.find((x) => x.id === (selected || defaultPort)) ?? rows.find((x) => x.id === defaultPort) ?? rows[0];
  const since = past?.since && Date.now() - Date.parse(past.since) < 86400000 ? tr("自 {0} 起", time(past.since)) : "";
  const memory = sys?.memTotalMb && sys.memUsedMb != null ? (100 * sys.memUsedMb) / sys.memTotalMb : undefined;
  const flashUsed = sys?.flash?.total ? sys.flash.total - sys.flash.free : undefined;
  const portsSpec =
    formatPortsSpec(dev?.ports) || (sr1010 ? "5 × 2.5G" : ports.length ? tr("{0} 口", ports.length) : "");
  const modelName = dev?.model || router.model;
  const firmwareText = dev?.firmware || data?.firmware;
  const specs = [
    [tr("处理器"), [hw?.cpu_name, hw?.cpu_cores ? tr("{0} 核", hw.cpu_cores) : ""].filter(Boolean).join(" · ")],
    [tr("内存"), hw?.ram_mb && hw.ram_mb + " MB"],
    [tr("闪存"), hw?.flash_mb && hw.flash_mb + " MB"],
    [tr("网口"), portsSpec],
    ["USB", usbSupported ? (sr1010 ? "USB 3.0" : tr("支持")) : ""],
    [tr("固件"), firmwareText],
    [tr("内核"), router.kernelVersion],
  ];
  return (
    <>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-8">
        <section className="u5-m-card lg:col-span-5">
          <div>
            <h3>{modelName}</h3>
            {hw?.cpu_name} {firmwareText}
          </div>
          {sr1010 ? (
            <div className="u5-n150-stage relative flex h-[210px] w-full items-center justify-center overflow-hidden sm:h-[250px] lg:h-[260px] [&_.bk-drawing]:!my-0 [&_.bk-drawing]:shrink-0">
              <SR1010Chassis
                view={view}
                manual={manual}
                onCamera={(v, m) => {
                  setView(v);
                  setManual(m);
                }}
                select={(id) => {
                  if (rows.some((r) => r.id === id.toLowerCase())) setSelected(id.toLowerCase());
                }}
                ports={ports}
                online
              />
            </div>
          ) : (
            <div className="py-1">
              <GenericChassis
                model={modelName}
                devicePorts={dev?.ports}
                ports={ports}
                selected={active?.id}
                onSelect={(id) => {
                  if (rows.some((r) => r.id === id.toLowerCase())) setSelected(id.toLowerCase());
                }}
              />
            </div>
          )}
          {active && (
            <>
              <div className="hw-between border-t border-[var(--u5-hairline)] pt-3">
                <b className="truncate">
                  {active.id.toUpperCase()} {active.role} {active.name}
                </b>
                {active.traffic}
              </div>
              <div className="hw-between">
                <span>
                  {active.link} · {tr("错包")} {active.errors}
                </span>
                {since}
              </div>
              {active.times.length ? (
                <DualAreaChart
                  downSeries={fillBars(active.down)}
                  upSeries={fillBars(active.up)}
                  stretch
                  height={100}
                  timeLabels={fillBars(active.times)}
                  xLabels={[active.times[0], active.times[Math.floor((active.times.length - 1) / 2)], tr("现在")]}
                />
              ) : (
                <div className="py-5 text-center">{tr("暂无端口流量历史")}</div>
              )}
            </>
          )}
        </section>
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-7">
          <section className="u5-m-card">
            <div className="hw-between">
              <h3>{tr("物理网口链路详情")}</h3>
              {live && tr("{0}/{1} 口在线", live.ports.filter((x) => x.link).length, live.ports.length)}
            </div>
            <div>
              <div className="hw-row hw-head">
                {["端口", "角色与对端", "协商速率", "实时速率", "错包", "趋势"].map((x) => (
                  <span key={x}>{tr(x)}</span>
                ))}
              </div>
              {rows.map((r) => (
                <button
                  type="button"
                  key={r.id}
                  className="hw-row"
                  onClick={() => setSelected(r.id)}
                  aria-pressed={r === active}
                >
                  <b>{r.id.toUpperCase()}</b>
                  <span className="flex items-center gap-1.5 overflow-hidden">
                    <b>{r.role}</b>
                    {r.peer && (
                      <DeviceIcon name={r.peer.alias || r.peer.name} mac={r.peer.mac} ip={r.peer.ip} size={18} />
                    )}
                    <span className="truncate">{r.name}</span>
                  </span>
                  <b>{r.link}</b>
                  <span>{r.traffic}</span>
                  <span>
                    <span className="min-[1200px]:hidden">{tr("错包")} </span>
                    {r.errors}
                  </span>
                  <span>{r.times.length ? <InlineSparkline values={r.down} upValues={r.up} width={56} /> : "—"}</span>
                </button>
              ))}
            </div>
          </section>
          <section className="u5-m-card">
            <div className="hw-between">
              <h3>{tr("处理器温度")}</h3>
              {temps.length > 1 && <span>{tr("自 {0} 起", time(temps[0].at))}</span>}
            </div>
            <div className="grid grid-cols-4 divide-x divide-[var(--u5-hairline)] text-center">
              {[
                [tr("当前"), live?.temp_c],
                [tr("最低"), degrees.length ? Math.min(...degrees) : undefined],
                [tr("平均"), degrees.length ? Math.round(degrees.reduce((n, v) => n + v, 0) / degrees.length) : undefined],
                [tr("最高"), degrees.length ? Math.max(...degrees) : undefined],
              ].map(([label, value]) => (
                <div key={label}>
                  <div className="text-[length:var(--u5-fs-xs)]">{label}</div>
                  <strong className="u5-mono text-[length:var(--u5-fs-lg)]" style={{ color: typeof value !== "number" ? undefined : value < 85 ? "var(--u5-ok)" : value < 100 ? "var(--u5-warn)" : "var(--u5-bad)" }}>
                    {value != null ? value + "°C" : "—"}
                  </strong>
                </div>
              ))}
            </div>
            {temps.length > 1 ? <TempChart temps={live?.temp_c != null ? [...temps, { at: "", c: live.temp_c }] : temps} /> : <p className="py-3 text-center">{tr("每 5 分钟记录一次，稍后出现曲线")}</p>}
          </section>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2 lg:border-t lg:border-[var(--u5-hairline)] lg:pt-6">
        <section className="u5-m-card">
          <div className="hw-between">
            <h3>{tr("算力与内存")}</h3>
            {router.cpuLoadPct != null && tr("总负载 {0}%", router.cpuLoadPct.toFixed(1))}
          </div>
          <div className="grid grid-cols-2 gap-4">
            {live?.cores.map((v, i) => (
              <Meter key={i} label={"Core " + i} value={v.toFixed(1) + "%"} percent={v} />
            ))}
          </div>
          <div className="flex flex-col gap-3.5 border-t border-[var(--u5-hairline)] pt-3.5">
            {memory != null && (
              <Meter
                label={tr("系统内存")}
                value={sys?.memUsedMb + " / " + sys?.memTotalMb + " MB (" + Math.round(memory) + "%)"}
                percent={memory}
                tone="var(--u5-ok)"
              />
            )}
            {flashUsed != null && (
              <Meter
                label={tr("插件闪存")}
                value={fmtBytesShort(flashUsed) + " / " + fmtBytesShort(sys!.flash!.total) + " (" + Math.round((100 * flashUsed) / sys!.flash!.total) + "%)"}
                percent={(100 * flashUsed) / sys!.flash!.total}
                tone="var(--u5-ok)"
              />
            )}
          </div>
          <div className="grid grid-cols-3 gap-4 border-t border-[var(--u5-hairline)] pt-3.5">
            {[
              [tr("平均负载"), live?.load.length ? live.load.map((v) => v.toFixed(2)).join(" / ") : "—", tr("1 / 5 / 15 分钟")],
              [tr("连接数"), router.conntrackCount?.toLocaleString() ?? "—", ""],
              [tr("持续运行"), fmtUptimeZh(router.uptimeSec), ""],
            ].map(([label, value, note]) => (
              <div key={label} title={note || undefined} className="min-w-0">
                <div className="text-[length:var(--u5-fs-xs)]">{label}</div>
                <b className="u5-mono mt-0.5 block truncate">{value}</b>
              </div>
            ))}
          </div>
        </section>
        <section className="u5-m-card">
          <h3>{tr("平台规格")}</h3>
          <div className="grid gap-x-6 sm:grid-cols-2">
            {specs.map(([k, v]) =>
              v ? (
                <div key={k} className="hw-between border-b border-[var(--u5-hairline)] py-2">
                  {k}
                  <b>{v}</b>
                </div>
              ) : null,
            )}
          </div>
          <div className="flex flex-col gap-2 pt-1">
            <div className="hw-between"><span>{tr("网口设备分布")}</span></div>
            <div className="grid gap-2 sm:grid-cols-2">
              {rows.filter((r) => r.role !== "WAN1" && r.role !== "WAN2").map((r) => (
                <button
                  key={r.id}
                  type="button"
                  disabled={!r.devices.length}
                  aria-expanded={openPort === r.id}
                  onClick={() => setOpenPort(openPort === r.id ? "" : r.id)}
                  className={`flex min-h-11 min-w-0 items-center gap-2 rounded-[var(--u5-r-sm)] border px-2.5 py-2 text-left ${openPort === r.id ? "border-[var(--u5-blue)] bg-[var(--u5-selected)]" : "border-[var(--u5-hairline)] bg-[var(--u5-subtle)] enabled:hover:border-[var(--u5-border-strong)]"}`}
                >
                  <b className="shrink-0">{/^eth\d+$/i.test(r.id) ? r.id.replace(/^eth/i, "LAN") : r.id.toUpperCase()}</b>
                  <span className="min-w-0 flex-1 truncate">{r.lead || tr("空闲")}</span>
                  {!!r.devices.length && <span className="u5-mono shrink-0">{tr("{0} 台", r.devices.length)}</span>}
                </button>
              ))}
            </div>
            {rows.find((r) => r.id === openPort)?.devices.map((c) => (
              <div className="hw-between border-b border-[var(--u5-hairline)] py-1.5 last:border-b-0" key={c.id}>
                <DeviceIcon mac={c.mac} ip={c.ip} name={c.alias || c.name} size={20} />
                <b className="flex-1 truncate">{c.alias || c.name}</b>
                {c.kind === "container" && <span>{tr("容器##单个")}</span>}
                <span className="u5-mono">{c.ip}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
