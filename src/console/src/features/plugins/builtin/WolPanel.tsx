import { useEffect, useState } from "react";
import { tr } from "../../../i18n/index.ts";
import { zte } from "../../../engine/zteApi.ts";
import { ConfirmDialog } from "../../../components/v5/ConsolePrimitives";
import { IconPlus, IconPower, IconTrash } from "../../../components/v5/KubaiIcons";
import { Banner, Empty, useAction } from "../../zte/ui";
import { valueOf, type WolDevice } from "./api";
import { Note, SubTitle } from "./parts";
import type { Builtins } from "./useBuiltins";

export interface LanDevice {
  mac: string;
  ip?: string;
  hostname?: string;
  alias?: string;
  online?: boolean;
  is_mesh_node?: boolean;
  internal?: boolean;
  ipv6?: string[] | string;
}
export const deviceName = (d: LanDevice) => d.alias || d.hostname || d.ip || d.mac;

/** Devices on the network now, for the pickers; empty when they cannot be read. */
export function useLanDevices() {
  const [list, setList] = useState<LanDevice[]>([]);
  useEffect(() => {
    let alive = true;
    zte<{ devices: LanDevice[] | null }>("devices")
      .then((r) => alive && setList((r.devices ?? []).filter((d) => d.mac && !d.is_mesh_node && !d.internal)))
      .catch(() => {});
    return () => void (alive = false);
  }, []);
  return list;
}

export function WolPanel({ b }: { b: Builtins }) {
  const list = valueOf(b.wol.data)?.devices ?? [];
  const { busy, run, notice } = useAction();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<WolDevice | null>(null);
  const after = async () => void (await b.wol.refresh());

  return (
    <div className="flex flex-col gap-4">
      <Note>{tr("电脑要在 BIOS 和网卡设置里打开“网络唤醒”，并用网线连着家里网络。唤醒只是发一个开机信号，路由器不知道电脑最后有没有开机。")}</Note>
      {notice}
      <SubTitle actions={!adding && <button type="button" className="u5-btn u5-btn-secondary" onClick={() => setAdding(true)}><IconPlus size={12} />{tr("添加设备")}</button>}>
        {tr("设备")}
      </SubTitle>
      {adding && <WolForm busy={!!busy} onCancel={() => setAdding(false)} onSave={(d) => void run("add", async () => {
        try {
          await zte("wol", "POST", d);
          setAdding(false);
        } finally {
          await after();
        }
      }, tr("已添加 {0}", d.name || d.mac))} />}
      {list.length === 0 && !adding && <Empty>{tr("还没有添加设备")}</Empty>}
      <ul className="divide-y divide-[var(--u5-hairline)]">
        {list.map((d) => (
          <li key={d.id} className="flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-[var(--u5-ink)]">{d.name || d.mac}</div>
              <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                {d.mac.toUpperCase()}{d.broadcast ? ` · ${d.broadcast}` : ""}{d.port && d.port !== 9 ? ` · ${tr("端口 {0}", d.port)}` : ""}
              </div>
            </div>
            <button type="button" className="u5-btn u5-btn-primary" disabled={!!busy}
              onClick={() => void run(`wake:${d.id}`, () => zte(`wol/${encodeURIComponent(d.id)}/wake`, "POST", {}), tr("已向 {0} 发出开机信号", d.name || d.mac))}>
              <IconPower size={12} />{busy === `wake:${d.id}` ? tr("发送中…") : tr("唤醒")}
            </button>
            <button type="button" className="u5-btn u5-btn-secondary u5-btn-icon" disabled={!!busy} aria-label={tr("删除 {0}", d.name || d.mac)} title={tr("删除")} onClick={() => setRemoving(d)}>
              <IconTrash size={13} />
            </button>
          </li>
        ))}
      </ul>
      <ConfirmDialog open={!!removing} danger busy={busy === "remove"} title={tr("删除唤醒设备")}
        description={tr("从列表里删除“{0}”？电脑本身不受影响。", removing?.name || removing?.mac || "")} confirmLabel={tr("删除")}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const d = removing;
          if (!d) return;
          void run("remove", async () => {
            try {
              await zte(`wol/${encodeURIComponent(d.id)}`, "DELETE");
            } finally {
              setRemoving(null);
              await after();
            }
          }, tr("已删除 {0}", d.name || d.mac));
        }} />
    </div>
  );
}

function WolForm({ busy, onSave, onCancel }: { busy: boolean; onSave: (d: Omit<WolDevice, "id">) => void; onCancel: () => void }) {
  const devices = useLanDevices();
  const [name, setName] = useState("");
  const [mac, setMac] = useState("");
  const [more, setMore] = useState(false);
  const [broadcast, setBroadcast] = useState("");
  const [port, setPort] = useState("");
  const [error, setError] = useState("");
  const pickable = devices.filter((d) => d.online).sort((a, b) => deviceName(a).localeCompare(deviceName(b)));
  return (
    <form className="flex flex-col gap-3 rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] p-3" onSubmit={(e) => {
      e.preventDefault();
      if (!/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(mac.trim())) return setError(tr("MAC 地址格式不对，例如 02:00:00:00:00:01"));
      const p = port.trim() ? Number(port) : undefined;
      if (p !== undefined && !(Number.isInteger(p) && p >= 1 && p <= 65535)) return setError(tr("端口要在 1 到 65535 之间"));
      setError("");
      onSave({ name: name.trim(), mac: mac.trim(), ...(broadcast.trim() ? { broadcast: broadcast.trim() } : {}), ...(p ? { port: p } : {}) });
    }}>
      {pickable.length > 0 && (
        <label className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <span>{tr("从在线设备里选")}</span>
          <select className="u5-input" aria-label={tr("从在线设备里选")} value="" onChange={(e) => {
            const d = pickable.find((x) => x.mac === e.target.value);
            if (d) {
              setMac(d.mac.toUpperCase());
              if (!name.trim()) setName(deviceName(d));
            }
          }}>
            <option value="">{tr("选择一台设备…")}</option>
            {pickable.map((d) => <option key={d.mac} value={d.mac}>{deviceName(d)}{d.ip ? ` · ${d.ip}` : ""}</option>)}
          </select>
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <span>{tr("名称")}</span>
          <input className="u5-input" aria-label={tr("唤醒设备名称")} value={name} maxLength={64} placeholder={tr("例如 书房电脑")} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <span>{tr("MAC 地址")}</span>
          <input className="u5-input u5-mono" aria-label={tr("唤醒设备 MAC")} value={mac} placeholder="02:00:00:00:00:01" onChange={(e) => setMac(e.target.value)} />
        </label>
      </div>
      {more ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
            <span>{tr("广播地址（可不填）")}</span>
            <input className="u5-input u5-mono" aria-label={tr("广播地址")} value={broadcast} placeholder="192.168.1.255" onChange={(e) => setBroadcast(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
            <span>{tr("端口（默认 9）")}</span>
            <input className="u5-input u5-mono" aria-label={tr("唤醒端口")} inputMode="numeric" value={port} placeholder="9" onChange={(e) => setPort(e.target.value)} />
          </label>
        </div>
      ) : (
        <button type="button" className="self-start text-[length:var(--u5-fs-sm)] text-[var(--u5-blue)]" onClick={() => setMore(true)}>{tr("更多设置")}</button>
      )}
      {error && <Banner tone="bad">{error}</Banner>}
      <div className="flex gap-2">
        <button type="submit" className="u5-btn u5-btn-primary" disabled={busy}>{tr("保存")}</button>
        <button type="button" className="u5-btn u5-btn-secondary" disabled={busy} onClick={onCancel}>{tr("取消")}</button>
      </div>
    </form>
  );
}
