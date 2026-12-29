import { useEffect, useMemo, useState, type FormEvent } from "react";
import { tr } from "../../i18n/index.ts";
import { DeviceIcon } from "../../components/DeviceIcon";
import { IconPlus as Plus, IconTrash as Trash2 } from "../../components/v5/KubaiIcons";
import { CapsuleSeg, CenteredModal, ModalHeader, ConsoleSelect } from "../../components/v5/ConsolePrimitives";
import { Button, ToggleSwitch } from "../../components/ui/Primitives";
import { useDeferPageUpdate } from "../../engine/pageUpdate.ts";
import { zte } from "../../engine/zteApi.ts";
import type { ClientDevice } from "../../types/network";
import { Empty, Section, type useAction } from "../zte/ui";

export type Fields = Record<string, string>;
type Action = ReturnType<typeof useAction>;

const PROTOS = [{ id: "TCP", label: "TCP" }, { id: "UDP", label: "UDP" }, { id: "BOTH", label: "TCP+UDP" }] as const;
type Proto = (typeof PROTOS)[number]["id"];
const EMPTY = { name: "", proto: "TCP" as Proto, external: "", ip: "", internal: "" };

/** "8443" or "10000-10010" */
function range(text: string): [number, number] | null {
  const m = /^(\d{1,5})(?:\s*-\s*(\d{1,5}))?$/.exec(text.trim());
  if (!m) return null;
  const from = Number(m[1]);
  const to = Number(m[2] ?? m[1]);
  return from >= 1 && to <= 65535 && from <= to ? [from, to] : null;
}
const span = (from?: string, to?: string) => (to && to !== "0" && to !== from ? `${from}-${to}` : from ?? "");
const protoLabel = (p?: string) => (p === "BOTH" ? "TCP+UDP" : p ?? "");

/**
 * Applies a change, reads the firewall back through the panel and only then
 * keeps it. If the panel can no longer be reached, the router takes it back.
 */
export async function change(body: Record<string, unknown>, reread: () => Promise<void>): Promise<void> {
  const res = await zte<{ transaction_id?: string }>("firewall/port-forward", "POST", body);
  await reread();
  if (res.transaction_id) await zte("firewall/confirm", "POST", { transaction_id: res.transaction_id });
}

export function PortForwardPanel({ rules, clients, refresh, verify, action, open, onOpenChange }: {
  rules: Fields[];
  clients: ClientDevice[];
  refresh: () => Promise<void>;
  verify: () => Promise<void>;
  action: Action;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { busy, run } = action;
  const [draft, setDraft] = useState(EMPTY);
  const [formError, setFormError] = useState("");
  const [armed, setArmed] = useState("");
  useDeferPageUpdate(Boolean(busy) || open || Boolean(armed));
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(""), 5000);
    return () => window.clearTimeout(t);
  }, [armed]);

  const devices = useMemo(
    () => clients.filter((c) => c.ip && c.mac).sort((a, b) => Number(b.online) - Number(a.online) || (a.alias || a.name).localeCompare(b.alias || b.name)),
    [clients],
  );
  const nameOf = (ip?: string) => {
    const c = ip ? clients.find((x) => x.ip === ip) : undefined;
    return c ? c.alias || c.name : "";
  };
  const set = <K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const ext = range(draft.external);
  const int = draft.internal.trim() ? range(draft.internal) : ext;
  const valid = Boolean(draft.name.trim() && draft.ip.trim() && ext && int && ext[1] - ext[0] === int[1] - int[0]);

  const close = () => {
    if (busy === "create") return;
    setFormError("");
    onOpenChange(false);
  };
  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!ext || !int) return;
    setFormError("");
    if (rules.some((r) => r.Alias?.trim().toLowerCase() === draft.name.trim().toLowerCase())) {
      setFormError(tr("已有同名规则，请换一个名称"));
      return;
    }
    const ok = await run("create", () => change({
      action: "upsert", name: draft.name.trim(), protocol: draft.proto, internal_ip: draft.ip.trim(), enabled: true,
      external_port: ext[0], external_end_port: ext[1], internal_port: int[0], internal_end_port: int[1],
    }, verify), tr("端口转发已保存"));
    await refresh();
    if (ok) {
      setDraft(EMPTY);
      onOpenChange(false);
    }
  };
  const toggle = (r: Fields) => void run(`t:${r.Alias}`, () => change({
    action: "upsert", name: r.Alias, protocol: r.Protocol, internal_ip: r.InternalClient, enabled: r.Enable !== "1",
    external_port: Number(r.ExternPort), external_end_port: Number(r.ExternPortEndRange) || 0,
    internal_port: Number(r.InternalPort), internal_end_port: Number(r.InternalPortEndRange) || 0,
  }, verify), r.Enable === "1" ? tr("规则已停用") : tr("规则已启用")).then(refresh);
  const remove = (r: Fields) => {
    if (armed !== r.Alias) return setArmed(r.Alias);
    setArmed("");
    void run(`d:${r.Alias}`, () => change({ action: "delete", name: r.Alias }, verify), tr("规则已删除")).then(refresh);
  };
  const label = "mb-1.5 block text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]";
  const stateBadge = (r: Fields) => (
    <span className={`u5-badge ${r.Enable === "1" ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]" : "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]"}`}>
      {r.Enable === "1" ? tr("已生效") : tr("已停用")}
    </span>
  );
  const controls = (r: Fields) => (
    <div className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={Boolean(busy)}
        aria-label={tr("删除 {0}", r.Alias)}
        title={armed === r.Alias ? tr("再点一次删除") : tr("删除规则")}
        onClick={() => remove(r)}
        className={
          armed === r.Alias
            ? "u5-btn u5-btn-danger-solid !h-7 !px-2.5"
            : "inline-flex h-7 w-7 items-center justify-center rounded-[var(--u5-r-xs)] text-[var(--u5-ink-3)] hover:bg-[var(--u5-bad-soft)] hover:text-[var(--u5-bad)] disabled:opacity-50"
        }
      >
        <Trash2 size={13} />
        {armed === r.Alias && <span>{tr("确认删除")}</span>}
      </button>
      <ToggleSwitch checked={r.Enable === "1"} disabled={Boolean(busy)} ariaLabel={tr("启用 {0}", r.Alias)} onChange={() => toggle(r)} />
    </div>
  );

  return (
    <>
      <Section
        title={tr("端口转发")}
        meta={rules.length ? tr("{0} 条", rules.length) : undefined}
        note={tr("把外网端口指到家里的一台设备。路由器自身的管理端口不能转发。")}
        actions={
          <Button className="md:hidden" disabled={Boolean(busy)} onClick={() => onOpenChange(true)}>
            <Plus size={13} />
            <span>{tr("新增")}</span>
          </Button>
        }
      >
        {rules.length === 0 ? (
          <div className="border-t border-[var(--u5-hairline)]">
            <Empty>{tr("还没有手动添加的端口转发")}</Empty>
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="u5-table">
                <thead>
                  <tr>
                    <th>{tr("规则名称")}</th>
                    <th>{tr("协议")}</th>
                    <th>{tr("外部端口")}</th>
                    <th>{tr("转到")}</th>
                    <th>{tr("状态")}</th>
                    <th className="text-right">{tr("开关")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.ViewName || r.Alias}>
                      <td className="max-w-[240px] truncate font-medium text-[var(--u5-ink)]">{r.Alias}</td>
                      <td><span className="u5-badge bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">{protoLabel(r.Protocol)}</span></td>
                      <td className="u5-mono text-[var(--u5-ink-2)]">{span(r.ExternPort, r.ExternPortEndRange)}</td>
                      <td className="u5-mono text-[var(--u5-ink-2)]">
                        {nameOf(r.InternalClient) && <span className="mr-1.5 font-sans font-medium text-[var(--u5-ink)]">{nameOf(r.InternalClient)}</span>}
                        {r.InternalClient}:{span(r.InternalPort, r.InternalPortEndRange)}
                      </td>
                      <td>{stateBadge(r)}</td>
                      <td className="text-right">{controls(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="divide-y divide-[var(--u5-hairline)] border-t border-[var(--u5-hairline)] md:hidden">
              {rules.map((r) => (
                <div key={r.ViewName || r.Alias} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{r.Alias}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {stateBadge(r)}
                      <span className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                        {protoLabel(r.Protocol)} {span(r.ExternPort, r.ExternPortEndRange)} → {r.InternalClient}:{span(r.InternalPort, r.InternalPortEndRange)}
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0">{controls(r)}</div>
                </div>
              ))}
            </div>
          </>
        )}
      </Section>

      <CenteredModal open={open} onClose={close} maxWidth={520} ariaLabel={tr("新增端口转发")}>
        <ModalHeader title={tr("新增端口转发")} subtitle={tr("保存后路由器会马上应用")} onClose={close} />
        <form onSubmit={(e) => void create(e)} className="flex flex-col gap-4 px-5 pb-5">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="pf-name" className={label}>{tr("规则名称")}</label>
              <input id="pf-name" maxLength={32} value={draft.name} onChange={(e) => set("name", e.target.value)} placeholder={tr("例如 NAS")} className="u5-input" />
            </div>
            <div className="sm:col-span-2">
              <span className={label}>{tr("协议")}</span>
              <CapsuleSeg<Proto> value={draft.proto} onChange={(p) => set("proto", p)} options={PROTOS} className="w-full [&_button]:flex-1" />
            </div>
            <div>
              <label htmlFor="pf-ext" className={label}>{tr("外部端口")}</label>
              <input id="pf-ext" inputMode="numeric" value={draft.external} onChange={(e) => set("external", e.target.value)} placeholder={tr("8443 或 10000-10010")} className="u5-input u5-mono" />
            </div>
            <div>
              <label htmlFor="pf-int" className={label}>{tr("内网端口")}</label>
              <input id="pf-int" inputMode="numeric" value={draft.internal} onChange={(e) => set("internal", e.target.value)} placeholder={tr("留空则与外部相同")} className="u5-input u5-mono" />
            </div>
            <div className="sm:col-span-2">
              <span className={label}>{tr("转到哪台设备")}</span>
              <ConsoleSelect
                ariaLabel={tr("选择局域网设备")} className="w-full"
                value={devices.some((c) => c.ip === draft.ip) ? draft.ip : ""}
                onChange={(ip) => ip && set("ip", ip)}
                options={[{ value: "", label: tr("从设备列表选择") }, ...devices.map((c) => ({ value: c.ip, label: `${c.alias || c.name} (${c.ip})`, icon: <DeviceIcon kind={c.kind} size={20} dim={!c.online} /> }))]}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="pf-ip" className={label}>{tr("或直接填写设备 IP")}</label>
              <input id="pf-ip" value={draft.ip} onChange={(e) => set("ip", e.target.value)} placeholder="192.168.1.x" className="u5-input u5-mono" />
            </div>
          </div>
          {formError && (
            <div role="alert" className="rounded-[var(--u5-r-sm)] bg-[var(--u5-bad-soft)] px-3 py-2 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-bad)]">
              {formError}
            </div>
          )}
          {action.notice}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button onClick={close} disabled={busy === "create"}>{tr("取消")}</Button>
            <Button type="submit" variant="primary" disabled={!valid || Boolean(busy)}>{busy === "create" ? tr("正在应用…") : tr("保存并应用")}</Button>
          </div>
        </form>
      </CenteredModal>
    </>
  );
}
