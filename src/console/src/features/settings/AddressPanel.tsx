import { useState } from "react";
import { DeviceIcon } from "../../components/DeviceIcon";
import { Button } from "../../components/ui/Primitives";
import { ConsoleSelect } from "../../components/v5/ConsolePrimitives";
import { useDeferPageUpdate } from "../../engine/pageUpdate.ts";
import { zte } from "../../engine/zteApi.ts";
import { tr } from "../../i18n";
import { useTelemetrySlice } from "../../store/telemetryStore";
import { Banner, Empty, Section, useAction, useRouterData } from "../zte/ui";

interface Dhcp {
  pools: { start: string; end: string; lease_s?: number }[];
  leases: { mac: string; ip: string; name?: string; port?: string; expires?: number }[];
  statics: { mac: string; ip: string; name?: string; enabled: boolean }[];
  errors?: Record<string, string>;
}
type Kind = "static" | "dynamic" | "observed" | "conflict";
interface Row { mac: string; ip: string; name: string; kind: Kind; online: boolean; port?: string; expires?: number; alias?: string }

const PREVIEW = 12;
const ipOrder = (ip: string) => ip.split(".").reduce((n, part) => n * 256 + (Number(part) || 0), 0);
const time = (ms: number) => new Date(ms).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

/** Reads the table back through the panel before keeping the change; without that the router takes it back. */
async function change(body: Record<string, unknown>) {
  const res = await zte<{ transaction_id?: string }>("dhcp/static", "POST", body);
  await zte("dhcp");
  if (res.transaction_id) await zte("dhcp/confirm", "POST", { transaction_id: res.transaction_id });
}

/** Every known address of the home network: reserved, leased, or only seen. */
export function AddressPanel() {
  const { data, error, refresh } = useRouterData(() => zte<Dhcp>("dhcp"), 30_000);
  const clients = useTelemetrySlice((s) => s.snap.clients);
  const { busy, run, notice } = useAction();
  const [filter, setFilter] = useState<"" | Kind>("");
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState("");
  const [ip, setIp] = useState("");
  useDeferPageUpdate(Boolean(busy) || Boolean(open));
  const kinds: Record<Kind, string> = { static: tr("固定 IP"), dynamic: tr("自动分配"), observed: tr("自行设置"), conflict: tr("冲突") };

  const rows = new Map<string, Row>();
  for (const l of data?.leases ?? []) rows.set(l.mac, { mac: l.mac, ip: l.ip, name: l.name ?? "", kind: "dynamic", online: false, port: l.port, expires: l.expires });
  for (const s of data?.statics ?? []) if (s.enabled) {
    const old = rows.get(s.mac);
    rows.set(s.mac, { mac: s.mac, ip: s.ip, name: s.name || old?.name || "", alias: s.name, kind: "static", online: false, port: old?.port });
  }
  for (const c of clients) {
    const mac = c.mac?.toLowerCase();
    if (!mac || !c.ip || !data) continue;
    const old = rows.get(mac);
    const name = c.alias || (c.name !== c.ip && c.name) || old?.name || "";
    rows.set(mac, old ? { ...old, name, online: c.online } : { mac, ip: c.ip, name, kind: "observed", online: c.online });
  }
  const owners = new Map<string, number>();
  for (const r of rows.values()) if (r.online || r.kind === "static") owners.set(r.ip, (owners.get(r.ip) ?? 0) + 1);
  for (const r of rows.values()) if ((owners.get(r.ip) ?? 0) > 1) r.kind = "conflict";
  const shown = [...rows.values()].filter((r) => !filter || r.kind === filter).sort((a, b) => ipOrder(a.ip) - ipOrder(b.ip));

  const save = (r: Row) => void run("save", () => change({ action: "upsert", mac: r.mac, ip: ip.trim(), name: (r.alias || r.name || r.mac).slice(0, 20) }), tr("已保存，设备下次连接时使用新地址"))
    .then((ok) => { if (ok) setOpen(""); return refresh(); });
  const release = (r: Row) => void run("save", () => change({ action: "delete", mac: r.mac }), tr("已改回自动分配"))
    .then((ok) => { if (ok) setOpen(""); return refresh(); });

  return (
    <Section
      flatFrom="md"
      title={tr("地址台账")}
      meta={data ? tr("{0} 条", shown.length) : undefined}
      note={data?.pools.map((p) => tr("地址池 {0} – {1}", p.start, p.end) + (p.lease_s ? " / " + tr("租期 {0} 小时", Math.round(p.lease_s / 3600)) : "")).join(" · ")}
      actions={<ConsoleSelect ariaLabel={tr("地址类别")} value={filter} onChange={(v) => setFilter(v as "" | Kind)}
        options={[{ value: "", label: tr("全部类别") }, ...(Object.keys(kinds) as Kind[]).map((k) => ({ value: k, label: kinds[k] }))]} />}
    >
      {(error || Object.keys(data?.errors ?? {}).length > 0) && <Banner tone="warn">{error || tr("部分地址数据暂时读不到")}</Banner>}
      {notice}
      <div className="divide-y divide-[var(--u5-hairline)] border-t border-[var(--u5-hairline)]">
        {(all ? shown : shown.slice(0, PREVIEW)).map((r) => (
          <div key={r.mac} className="py-2.5 text-[length:var(--u5-fs-sm)]">
            <button type="button" aria-expanded={open === r.mac} className="flex w-full items-center gap-3 text-left"
              onClick={() => { setOpen(open === r.mac ? "" : r.mac); setIp(r.ip); }}>
              <DeviceIcon mac={r.mac} ip={r.ip} name={r.name} size={24} dim={!r.online} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{r.name || tr("未命名设备")}</span>
                <span className="u5-mono flex flex-wrap gap-x-3 text-[var(--u5-ink-3)]"><span className="text-[var(--u5-ink-2)]">{r.ip}</span><span>{r.mac.toUpperCase()}</span></span>
              </span>
              <span className="shrink-0 text-right">
                <span className={`block font-medium ${r.kind === "conflict" ? "text-[var(--u5-bad)]" : r.kind === "static" ? "text-[var(--u5-blue)]" : "text-[var(--u5-ink-2)]"}`}>{kinds[r.kind]}</span>
                <span className="block text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                  {r.kind === "dynamic" && r.expires ? tr("{0} 到期", time(r.expires)) : r.online ? tr("在线") : tr("离线")}
                </span>
              </span>
            </button>
            {open === r.mac && (
              <form className="mt-2.5 flex flex-wrap items-center gap-2 md:pl-9" onSubmit={(e) => { e.preventDefault(); save(r); }}>
                <input aria-label={tr("固定 IP")} className="u5-input u5-mono !w-40" inputMode="decimal" value={ip} onChange={(e) => setIp(e.target.value)} />
                <Button type="submit" variant="primary" disabled={!!busy || !/^\d{1,3}(\.\d{1,3}){3}$/.test(ip.trim()) || (r.kind === "static" && ip.trim() === r.ip)}>{busy ? tr("正在应用…") : tr("设为固定 IP")}</Button>
                {r.alias !== undefined && <Button variant="danger" disabled={!!busy} onClick={() => release(r)}>{tr("改回自动分配")}</Button>}
              </form>
            )}
          </div>
        ))}
        {!shown.length && <Empty>{data ? tr("没有匹配的地址") : tr("正在读取…")}</Empty>}
      </div>
      {shown.length > PREVIEW && <button type="button" onClick={() => setAll(!all)} className="-mt-3 w-full border-t border-[var(--u5-hairline)] pt-3 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)]">
        {all ? tr("收起") : tr("查看全部 {0} 条", shown.length)}
      </button>}
    </Section>
  );
}
