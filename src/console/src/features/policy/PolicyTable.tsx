import { useEffect, useMemo, useState, type ReactNode } from "react";
import { tr } from "../../i18n";
import { zte } from "../../engine/zteApi";
import { capOf, isAnySupported, isSupported, useCapabilities } from "../../engine/capabilities";
import { Button } from "../../components/ui/Primitives";
import { IconChevronRight, IconPlus, IconSearch } from "../../components/v5/KubaiIcons";
import { CapsuleSeg, CenteredModal, ModalHeader } from "../../components/v5/ConsolePrimitives";
import type { V5Module } from "../../components/v5/ConsoleShell";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { Banner, Empty, ZtePage } from "../zte/ui";
import { clock, gb, policyStore, sameMac, scheduleText, speed, toneClass, usePolicy } from "./api";
import { PolicyEditor } from "./PolicyEditor";
import "./policy.css";

type Fields = Record<string, string | undefined>;
interface Firewall {
  ipv6_allow: Array<{ row: number; fields: Fields }> | null;
  forwards: { rules: Array<{ row: number; fields: Fields }> | null } | null;
}
interface SuffixRule { id: string; name: string; suffix: string; ports: number[]; proto: string; enabled: boolean }
interface RawDevice {
  mac: string;
  adblock_bypass?: boolean;
  adblock_bypass_until?: number;
  internal?: boolean;
  is_mesh_node?: boolean;
}

type Kind = "rate" | "schedule" | "quota" | "pause" | "forward" | "ipv6" | "dns";
const KIND_LABEL: Record<Kind, string> = {
  rate: tr("限速"),
  schedule: tr("定时断网"),
  quota: tr("流量配额"),
  pause: tr("暂停上网"),
  forward: tr("端口转发"),
  ipv6: tr("IPv6 放行"),
  dns: tr("DNS 例外"),
};
type Tone = keyof typeof toneClass;
interface Row {
  id: string;
  kind: Kind;
  name: string;
  target: string;
  action: string;
  status: string;
  tone: Tone;
  go: () => void;
}

const pickClients = (s: TelemetryState) => ({ clients: s.snap.clients });

/** Global summary of every active restriction or port-open rule, with quick modal to add device controls. */
export function PolicyTable({ compact, nav, select, open, initialMac = "" }: {
  compact: boolean;
  nav: ReactNode;
  select: (mod: V5Module, tab?: string, builtin?: string) => void;
  open: (clientId: string) => void;
  initialMac?: string;
}) {
  const caps = useCapabilities();
  const firewallSupported = isSupported(caps, "firewall");
  const filterSupported = isSupported(caps, "device_filter");
  const alertsSupported = isSupported(caps, "home_alerts");
  const devicePolicySupported = isAnySupported(caps, ["device_rate", "device_schedule", "device_quota"]);
  const rateCap = capOf(caps, "device_rate");
  const { clients } = useTelemetrySlice(pickClients, shallowEqual);
  const { status, failed, ratesBusy } = usePolicy();
  const [fw, setFw] = useState<Firewall | null>(null);
  const [suffix, setSuffix] = useState<SuffixRule[]>([]);
  const [bypass, setBypass] = useState<Array<{ mac: string; until?: number }>>([]);
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [query, setQuery] = useState("");
  const [editorMac, setEditorMac] = useState<string | null>(initialMac ? initialMac.toUpperCase() : null);
  const controllableClients = useMemo(() => {
    const hidden = new Set((status?.protected ?? []).map((m) => m.toLowerCase()));
    return clients
      .filter((c) => c.mac && !hidden.has(c.mac.toLowerCase()))
      .sort((a, b) => Number(b.online) - Number(a.online) || (a.alias || a.name).localeCompare(b.alias || b.name, "zh-CN"));
  }, [clients, status?.protected]);
  useEffect(() => {
    const ctl = new AbortController();
    if (firewallSupported) {
      void zte<Firewall>("firewall", "GET", undefined, ctl.signal).then(setFw, () => {});
      void zte<{ rules: SuffixRule[] | null }>("ipv6", "GET", undefined, ctl.signal).then((r) => setSuffix(r.rules ?? []), () => {});
    }
    if (filterSupported) {
      void zte<{ devices: RawDevice[] | null }>("devices", "GET", undefined, ctl.signal)
        .then(
          (r) =>
            setBypass(
              (r.devices ?? [])
                .filter(
                  (d) =>
                    d.adblock_bypass &&
                    !d.internal &&
                    !d.is_mesh_node &&
                    (!d.adblock_bypass_until || d.adblock_bypass_until * 1000 > Date.now()),
                )
                .map((d) => ({ mac: d.mac, until: d.adblock_bypass_until })),
            ),
          () => {},
        );
    }
    return () => ctl.abort();
  }, [firewallSupported, filterSupported]);

  const rows = useMemo(() => {
    const client = (mac?: string, ip?: string) =>
      clients.find((c) => (mac && sameMac(c.mac, mac)) || (ip && c.ip === ip));
    const nameOf = (mac?: string, ip?: string) => {
      const c = client(mac, ip);
      return c ? c.alias || c.name : ip || mac || "";
    };
    const openClient = (mac?: string, ip?: string) => () => {
      const c = client(mac, ip);
      if (c) open(c.id);
      else if (mac) setEditorMac(mac.toUpperCase());
    };
    const out: Row[] = [];
    for (const d of status?.devices ?? []) {
      const name = nameOf(d.mac);
      const target = client(d.mac)?.ip || d.mac;
      if (d.rate) {
        out.push({
          id: `rate-${d.mac}`, kind: "rate", name: tr("{0} 限速", name), target,
          action: `↑ ${speed(d.rate.up_mbps)} / ↓ ${speed(d.rate.down_mbps)}`,
          status: d.rate.source === "stock" ? tr("原厂页面设置") : tr("生效中"), tone: d.rate.source === "stock" ? "muted" : "ok",
          go: openClient(d.mac),
        });
      }
      if (d.schedule?.enabled) {
        const on = d.state === "scheduled";
        out.push({
          id: `sched-${d.mac}`, kind: "schedule", name: tr("{0} 定时断网", name), target, action: scheduleText(d.schedule),
          status: !status?.clock_ok ? tr("时间未校准") : on ? tr("断网中") : d.state === "override" ? tr("放行中") : tr("已启用"),
          tone: !status?.clock_ok ? "warn" : on ? "warn" : "ok", go: openClient(d.mac),
        });
      }
      if (d.quota_gb) {
        const used = d.usage?.known ? tr("今日已用 {0} GB", gb(d.usage.bytes)) : tr("今日用量未知");
        out.push({
          id: `quota-${d.mac}`, kind: "quota", name: tr("{0} 流量配额", name), target,
          action: tr("每日 {0} GB，用完断网到次日 0 点", d.quota_gb),
          status: d.state === "quota" ? tr("已用完") : used, tone: d.state === "quota" ? "warn" : d.usage?.known ? "ok" : "muted",
          go: openClient(d.mac),
        });
      }
      if (d.paused || d.pause_until) {
        out.push({
          id: `pause-${d.mac}`, kind: "pause", name: tr("{0} 暂停上网", name), target,
          action: d.pause_until ? tr("暂停到 {0}", clock(d.pause_until)) : tr("一直暂停"),
          status: tr("已暂停"), tone: "bad", go: openClient(d.mac),
        });
      }
    }
    for (const { row, fields: f } of fw?.forwards?.rules ?? []) {
      const proto = f.Protocol === "0" || f.Protocol === "TCP" ? "TCP" : f.Protocol === "1" || f.Protocol === "UDP" ? "UDP" : "TCP+UDP";
      const ext = f.ExternPortEndRange && f.ExternPortEndRange !== "0" && f.ExternPortEndRange !== f.ExternPort ? `${f.ExternPort}-${f.ExternPortEndRange}` : f.ExternPort;
      const on = f.Enable === "1";
      out.push({
        id: `fwd-${row}`, kind: "forward", name: f.Alias || tr("转发到 {0}", nameOf(undefined, f.InternalClient)),
        target: `${nameOf(undefined, f.InternalClient)}:${f.InternalPort ?? ""}`,
        action: tr("外网 {0} {1} → {2}", proto, ext ?? "", f.InternalPort ?? ""), status: on ? tr("已启用") : tr("已停用"),
        tone: on ? "warn" : "muted", go: () => select("policy", "firewall"),
      });
    }
    for (const { row, fields: f } of fw?.ipv6_allow ?? []) {
      const on = f.Enable === "1";
      out.push({
        id: `v6-${row}`, kind: "ipv6", name: f.Name || nameOf(f.Mac) || tr("IPv6 放行"), target: f.GuaAddr || f.Prefix || "—",
        action: `${f.Protocol ?? ""} ${f.PortScope ?? ""}`.trim(), status: on ? tr("对外开放") : tr("已停用"),
        tone: on ? "warn" : "muted", go: () => select("policy", "firewall"),
      });
    }
    for (const r of suffix) {
      out.push({
        id: `v6s-${r.id}`, kind: "ipv6", name: r.name || tr("后缀放行"), target: r.suffix,
        action: `${r.proto.toUpperCase()} ${r.ports.join(", ")}`, status: r.enabled ? tr("对外开放") : tr("已停用"),
        tone: r.enabled ? "warn" : "muted", go: () => select("policy", "firewall"),
      });
    }
    for (const { mac, until } of bypass) {
      out.push({
        id: `dns-${mac}`, kind: "dns", name: tr("{0} 不过滤广告", nameOf(mac)), target: client(mac)?.ip || mac,
        action: until ? tr("{0} 自动恢复", clock(until)) : tr("一直关闭广告过滤"),
        status: until ? tr("临时关闭") : tr("生效中"), tone: "info", go: openClient(mac),
      });
    }
    return out;
  }, [status, fw, suffix, bypass, clients, open, select]);

  const kinds = (Object.keys(KIND_LABEL) as Kind[]).filter((k) => rows.some((r) => r.kind === k));
  const q = query.trim().toLowerCase();
  const shown = rows.filter((r) => (filter === "all" || r.kind === filter) && (!q || [r.name, r.target, r.action].some((v) => v.toLowerCase().includes(q))));
  const ratesHintWarn = status?.rates.state === "error" || status?.rates.state === "bad_password" || rateCap.reason === "wrong_password" || rateCap.reason === "error";
  const ratesHint = rateCap.state !== "unsupported" && status && status.rates.state !== "ok" && status.rates.state !== "unsupported" && (
    <div className="flex flex-wrap items-center gap-2.5 text-[length:var(--u5-fs-sm)]">
      <span className={ratesHintWarn ? "dp-alert" : "text-[var(--u5-ink-2)]"}>
        {status.rates.state === "unknown"
          ? (rateCap.state === "disabled" && rateCap.message ? rateCap.message : tr("限速保存在原厂页面里，读取后才会列出。"))
          : status.rates.message}
      </span>
      {(status.rates.state === "unknown" || status.rates.state === "error") && rateCap.state === "available" ? (
        <Button variant="secondary" disabled={ratesBusy} onClick={() => void policyStore.loadRates()}>
          {ratesBusy ? tr("读取中…") : tr("读取限速")}
        </Button>
      ) : null}
    </div>
  );
  const options = [{ id: "all" as const, label: tr("全部 {0}", rows.length) }, ...kinds.map((k) => ({ id: k, label: `${KIND_LABEL[k]} ${rows.filter((r) => r.kind === k).length}` }))];
  const badge = (r: Row) => <span className={`u5-badge whitespace-nowrap ${r.tone === "muted" ? "dp-badge-muted" : ""} ${toneClass[r.tone]}`}>{r.status}</span>;

  return (
    <ZtePage title={tr("安全防护")}>
      <div className="dp-policy-page flex flex-col gap-4 lg:gap-5">
        {nav}
        {failed && !status && <Banner tone="bad">{failed}</Banner>}
        <div className="flex flex-wrap items-center gap-2.5">
          <CapsuleSeg<Kind | "all"> ariaLabel={tr("策略类型筛选")} value={filter} onChange={setFilter} options={options}
            className={`dp-filter ${compact ? "w-full" : ""} [&>button]:whitespace-nowrap`} />
          <div className={`u5-search ${compact ? "w-full" : "w-60"}`}>
            <IconSearch size={14} />
            <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索策略、设备或地址")} aria-label={tr("搜索策略")} />
          </div>
          {devicePolicySupported && controllableClients.length > 0 && (
            <Button
              variant="primary"
              className={compact ? "w-full justify-center" : "ml-auto shrink-0"}
              onClick={() => setEditorMac(controllableClients[0].mac.toUpperCase())}
            >
              <IconPlus size={14} />
              <span>{tr("新增设备管控")}</span>
            </Button>
          )}
        </div>
        {ratesHint}
        {!shown.length ? (
          <Empty>{rows.length ? tr("没有匹配的策略") : status ? tr("还没有任何限制或放行规则") : tr("正在读取…")}</Empty>
        ) : compact ? (
          <section className="u5-m-card divide-y divide-[var(--u5-hairline)] overflow-hidden">
            {shown.map((r) => (
              <button key={r.id} type="button" onClick={r.go} className="flex min-h-[48px] w-full items-center gap-2 px-4 py-3 text-left active:bg-[var(--u5-hover)]">
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-2 text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{r.name}</span>
                    {badge(r)}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    <span className="shrink-0">{KIND_LABEL[r.kind]}</span>
                    <span className="u5-mono min-w-0 break-words text-[var(--u5-ink-2)]">{r.target} / {r.action}</span>
                  </div>
                </div>
                <IconChevronRight size={14} className="shrink-0 text-[var(--u5-ink-3)]" />
              </button>
            ))}
          </section>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <table className="u5-table">
              <thead>
                <tr>
                  <th>{tr("策略名称")}</th>
                  <th>{tr("类型")}</th>
                  <th>{tr("作用对象")}</th>
                  <th>{tr("执行动作")}</th>
                  <th className="text-right">{tr("状态")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} onClick={r.go} className="cursor-pointer hover:bg-[var(--u5-hover)]" tabIndex={0}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), r.go())}>
                    <td className="font-medium text-[var(--u5-ink)]">{r.name}</td>
                    <td className="whitespace-nowrap text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{KIND_LABEL[r.kind]}</td>
                    <td className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{r.target}</td>
                    <td className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{r.action}</td>
                    <td className="text-right">{badge(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {alertsSupported && (
          <div className="pt-1">
            <button
              type="button"
              className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] hover:text-[var(--u5-blue)]"
              onClick={() => select("settings", "notifications")}
            >
              {tr("新设备和私有地址提醒，去通知设置 →")}
            </button>
          </div>
        )}
      </div>
      <CenteredModal open={editorMac !== null} onClose={() => setEditorMac(null)} maxWidth={560}>
        {editorMac !== null && (() => {
          const picked = controllableClients.find((c) => sameMac(c.mac, editorMac)) ?? controllableClients[0];
          const pickedMac = picked?.mac ?? editorMac;
          const pickedName = picked ? picked.alias || picked.name : editorMac;
          return (
            <>
              <ModalHeader
                title={tr("设备管控")}
                subtitle={tr("设置单台设备的上下行限速、定时断网与每日流量配额")}
                onClose={() => setEditorMac(null)}
              />
              <div className="flex max-h-[min(640px,72vh)] flex-col gap-4 overflow-y-auto px-5 pb-5">
                {controllableClients.length > 0 && (
                  <label className="flex flex-col gap-1.5 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">
                    <span>{tr("选择终端")}</span>
                    <select
                      aria-label={tr("选择管控终端")}
                      className="u5-input"
                      value={pickedMac.toUpperCase()}
                      onChange={(e) => setEditorMac(e.target.value)}
                    >
                      {controllableClients.map((c) => (
                        <option key={c.mac} value={c.mac.toUpperCase()}>
                          {c.alias || c.name}{c.ip ? ` · ${c.ip}` : ""}{c.online ? "" : ` · ${tr("离线")}`}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <PolicyEditor key={pickedMac} mac={pickedMac} name={pickedName} />
              </div>
            </>
          );
        })()}
      </CenteredModal>
    </ZtePage>
  );
}
