import { useState } from "react";
import { tr } from "../../../i18n/index.ts";
import { zte } from "../../../engine/zteApi.ts";
import { ConfirmDialog } from "../../../components/v5/ConsolePrimitives";
import { ToggleSwitch } from "../../../components/ui/Primitives";
import { IconPencil, IconPlus, IconTrash } from "../../../components/v5/KubaiIcons";
import { Banner, Empty, useAction } from "../../zte/ui";
import { valueOf, type IPv6Rule } from "./api";
import { Note, SubTitle } from "./parts";
import type { Builtins } from "./useBuiltins";
import { deviceName, useLanDevices } from "./WolPanel";

type Draft = Omit<IPv6Rule, "id" | "enabled">;
const PROTO: Record<IPv6Rule["proto"], string> = { tcp: "TCP", udp: "UDP", both: "TCP + UDP" };

/** The last 64 bits of a full IPv6 address as "::x:x:x:x", or "" for anything else. */
export function suffixOf(addr: string): string {
  const a = addr.split("%")[0].split("/")[0].trim().toLowerCase();
  if (!a.includes(":") || a.includes(".")) return "";
  const [head, tail = ""] = a.split("::");
  const h = head ? head.split(":") : [];
  const t = a.includes("::") ? (tail ? tail.split(":") : []) : [];
  if (!a.includes("::") && h.length !== 8) return "";
  const groups = [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return "";
  if (/^fe80$/.test(groups[0])) return "";
  const low = groups.slice(4).map((g) => g.replace(/^0+(?=.)/, ""));
  return low.every((g) => g === "0") ? "" : "::" + low.join(":");
}

const portsText = (r: { ports: number[]; proto: IPv6Rule["proto"] }) => `${r.ports.join(", ")} · ${PROTO[r.proto] ?? r.proto}`;

export function IPv6Panel({ b }: { b: Builtins }) {
  const rules = valueOf(b.ipv6.data)?.rules ?? [];
  const { busy, run, notice } = useAction();
  const [editing, setEditing] = useState<IPv6Rule | "new" | null>(null);
  /** A write that opens a port: waits for the second press. */
  const [opening, setOpening] = useState<{ text: string; go: () => Promise<unknown>; done: string } | null>(null);
  const [removing, setRemoving] = useState<IPv6Rule | null>(null);
  const after = async () => void (await b.ipv6.refresh());
  const write = (key: string, go: () => Promise<unknown>, done: string) =>
    run(key, async () => {
      try {
        await go();
      } finally {
        await after();
      }
    }, done);

  const save = (d: Draft) => {
    const old = editing !== "new" ? editing : null;
    const go = () => (old ? zte(`ipv6/${encodeURIComponent(old.id)}`, "PATCH", d) : zte("ipv6", "POST", { ...d, enabled: true }));
    const done = old ? tr("已保存“{0}”", d.name || d.suffix) : tr("已放行“{0}”", d.name || d.suffix);
    const close = () => setEditing(null);
    // A new rule is on at once, and an edit of a rule that is on changes what is open.
    if (!old || old.enabled) {
      setOpening({ text: tr("后缀 {0} 的设备，端口 {1}", d.suffix, portsText(d)), go: async () => { await go(); close(); }, done });
      return;
    }
    void write("save", async () => { await go(); close(); }, done);
  };

  return (
    <div className="flex flex-col gap-4">
      <Note>{tr("按设备 IPv6 地址的后半段（后缀）放行，宽带换了前缀也一直有效。放行后，外网任何人都能连到这台设备的这些端口，只放行确实需要从外面访问的服务。")}</Note>
      {notice}
      <SubTitle actions={editing === null && <button type="button" className="u5-btn u5-btn-secondary" onClick={() => setEditing("new")}><IconPlus size={12} />{tr("新增放行")}</button>}>
        {tr("放行规则")}
      </SubTitle>
      {editing !== null && (
        <RuleForm key={editing === "new" ? "new" : editing.id} initial={editing === "new" ? undefined : editing} busy={!!busy} onCancel={() => setEditing(null)} onSave={save} />
      )}
      {rules.length === 0 && editing === null && <Empty>{tr("没有放行任何端口")}</Empty>}
      <ul className="divide-y divide-[var(--u5-hairline)]">
        {rules.map((r) => (
          <li key={r.id} className="flex items-center gap-3 py-2.5">
            <ToggleSwitch checked={r.enabled} disabled={!!busy} ariaLabel={tr("放行 {0}", r.name || r.suffix)} onChange={() => {
              const go = () => zte(`ipv6/${encodeURIComponent(r.id)}`, "PATCH", { enabled: !r.enabled });
              if (r.enabled) void write(`toggle:${r.id}`, go, tr("已停用“{0}”", r.name || r.suffix));
              else setOpening({ text: tr("后缀 {0} 的设备，端口 {1}", r.suffix, portsText(r)), go, done: tr("已启用“{0}”", r.name || r.suffix) });
            }} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-[var(--u5-ink)]">{r.name || tr("未命名")}</div>
              <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{r.suffix} · {portsText(r)}</div>
            </div>
            <button type="button" className="u5-btn u5-btn-secondary u5-btn-icon" disabled={!!busy} aria-label={tr("编辑 {0}", r.name || r.suffix)} title={tr("编辑")} onClick={() => setEditing(r)}>
              <IconPencil size={13} />
            </button>
            <button type="button" className="u5-btn u5-btn-secondary u5-btn-icon" disabled={!!busy} aria-label={tr("删除 {0}", r.name || r.suffix)} title={tr("删除")} onClick={() => setRemoving(r)}>
              <IconTrash size={13} />
            </button>
          </li>
        ))}
      </ul>
      <ConfirmDialog open={!!opening} danger busy={busy === "open"} title={tr("确认对外网放行")} confirmLabel={tr("确认放行")}
        description={<>{tr("这会让外网能访问这台设备的这个端口：")}<br /><strong className="u5-mono text-[var(--u5-ink)]">{opening?.text}</strong></>}
        onCancel={() => setOpening(null)}
        onConfirm={() => {
          const o = opening;
          if (!o) return;
          void write("open", o.go, o.done).then(() => setOpening(null));
        }} />
      <ConfirmDialog open={!!removing} danger busy={busy === "remove"} title={tr("删除放行规则")} confirmLabel={tr("删除")}
        description={tr("删除“{0}”后，外网就不能再通过它访问这台设备。", removing?.name || removing?.suffix || "")}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const r = removing;
          if (!r) return;
          void write("remove", () => zte(`ipv6/${encodeURIComponent(r.id)}`, "DELETE"), tr("已删除“{0}”", r.name || r.suffix)).then(() => setRemoving(null));
        }} />
    </div>
  );
}

function RuleForm({ initial, busy, onSave, onCancel }: { initial?: IPv6Rule; busy: boolean; onSave: (d: Draft) => void; onCancel: () => void }) {
  const devices = useLanDevices();
  const [name, setName] = useState(initial?.name ?? "");
  const [suffix, setSuffix] = useState(initial?.suffix ?? "");
  const [ports, setPorts] = useState(initial?.ports.join(", ") ?? "");
  const [proto, setProto] = useState<IPv6Rule["proto"]>(initial?.proto ?? "tcp");
  const [error, setError] = useState("");
  const choices = devices.flatMap((d) => {
    const list = Array.isArray(d.ipv6) ? d.ipv6 : d.ipv6 ? [d.ipv6] : [];
    const s = [...new Set(list.map(suffixOf).filter(Boolean))];
    return s.map((x) => ({ key: `${d.mac}${x}`, label: `${deviceName(d)} · ${x}`, suffix: x, name: deviceName(d) }));
  });
  return (
    <form className="flex flex-col gap-3 rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] p-3" onSubmit={(e) => {
      e.preventDefault();
      const list = ports.split(/[\s,，、]+/).filter(Boolean).map(Number);
      if (!suffix.trim().startsWith("::") || !suffixOf("2001:db8::" + suffix.trim().slice(2).replace(/^:/, "")))
        return setError(tr("后缀格式不对，例如 ::16 或 ::1a2b:3c4d"));
      if (!list.length || list.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) return setError(tr("端口要在 1 到 65535 之间，多个用逗号隔开"));
      if (new Set(list).size > 15) return setError(tr("一条规则最多 15 个端口"));
      setError("");
      onSave({ name: name.trim(), suffix: suffix.trim(), ports: [...new Set(list)], proto });
    }}>
      {choices.length > 0 && (
        <label className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <span>{tr("从设备里选")}</span>
          <select className="u5-input" aria-label={tr("从设备里选")} value="" onChange={(e) => {
            const c = choices.find((x) => x.key === e.target.value);
            if (c) {
              setSuffix(c.suffix);
              if (!name.trim()) setName(c.name);
            }
          }}>
            <option value="">{tr("选择一台有 IPv6 的设备…")}</option>
            {choices.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <span>{tr("名称")}</span>
          <input className="u5-input" aria-label={tr("放行规则名称")} value={name} maxLength={64} placeholder={tr("例如 NAS 网页")} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <span>{tr("设备后缀")}</span>
          <input className="u5-input u5-mono" aria-label={tr("设备后缀")} value={suffix} placeholder="::16" onChange={(e) => setSuffix(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <span>{tr("端口")}</span>
          <input className="u5-input u5-mono" aria-label={tr("放行端口")} value={ports} placeholder="8443, 5001" onChange={(e) => setPorts(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <span>{tr("协议")}</span>
          <select className="u5-input" aria-label={tr("协议")} value={proto} onChange={(e) => setProto(e.target.value as IPv6Rule["proto"])}>
            {(Object.keys(PROTO) as IPv6Rule["proto"][]).map((p) => <option key={p} value={p}>{PROTO[p]}</option>)}
          </select>
        </label>
      </div>
      {error && <Banner tone="bad">{error}</Banner>}
      <div className="flex gap-2">
        <button type="submit" className="u5-btn u5-btn-primary" disabled={busy}>{initial ? tr("保存") : tr("下一步")}</button>
        <button type="button" className="u5-btn u5-btn-secondary" disabled={busy} onClick={onCancel}>{tr("取消")}</button>
      </div>
    </form>
  );
}
