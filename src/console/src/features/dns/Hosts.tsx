import { useState } from "react";
import { Button, ToggleSwitch } from "../../components/ui/Primitives";
import { ConfirmDialog } from "../../components/v5/ConsolePrimitives";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { tr } from "../../i18n";
import { Banner, Empty, Section } from "../zte/ui";
import { clean } from "./api";
import { Dialog, Domain, Select, lines, muted, row, useClients } from "./shared";
import { validIP, type Host } from "./resolverModel";

export function Hosts({ hosts, change }: { hosts: Host[]; change: (next: Host[]) => void }) {
  const compact = useCompactLayout();
  const [edit, setEdit] = useState<number>();
  const [remove, setRemove] = useState<Host>();
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Host>({ domain: "", ip: "", enabled: true });
  const clients = useClients();
  function start(index: number) {
    setDraft(hosts[index] ?? { domain: "", ip: "", enabled: true });
    setEdit(index);
    setError("");
  }
  function submit() {
    const domain = clean(draft.domain);
    const ip = draft.ip.trim();
    if (
      domain.length > 253 ||
      validIP(domain) ||
      domain.split(".").some((s) => s.length > 63 || !/^[a-z0-9-]+$/.test(s) || s.startsWith("-") || s.endsWith("-"))
    ) {
      return setError(tr("请填写域名，例如 nas.lan，不能使用通配符或 IP。"));
    }
    if (!validIP(ip)) return setError(tr("请检查 IPv4 或 IPv6 地址。"));
    if (hosts.some((h, i) => i !== edit && clean(h.domain) === domain)) return setError(tr("域名已存在，请编辑已有记录。"));
    const next = hosts.slice();
    next[edit ?? hosts.length] = { domain, ip, note: draft.note?.trim(), enabled: draft.enabled };
    change(next);
    setEdit(undefined);
  }
  return (
    <Section
      title={tr("自定义域名解析")}
      meta={hosts.length + " / 256"}
      note={tr("使用本地 DNS 的设备会优先访问指定 IP。设备地址改变后，需要在这里同步修改。")}
      actions={
        <Button disabled={hosts.length >= 256} onClick={() => start(hosts.length)}>
          {tr("添加解析")}
        </Button>
      }
    >
      {hosts.length ? (
        <div className={lines}>
          {hosts.map((h, i) =>
            compact ? (
              <div key={h.domain} className="flex flex-col gap-2 py-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <Domain name={h.domain} />
                  </div>
                  <ToggleSwitch
                    ariaLabel={tr("启用 {0}", h.domain)}
                    checked={h.enabled}
                    onChange={() => change(hosts.map((v) => (v === h ? { ...v, enabled: !v.enabled } : v)))}
                  />
                </div>
                <div className={muted + " u5-mono truncate"}>
                  {h.ip}
                  {h.note && " · " + h.note}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <Button onClick={() => start(i)}>{tr("编辑")}</Button>
                  <Button variant="danger" onClick={() => setRemove(h)}>
                    {tr("删除")}
                  </Button>
                </div>
              </div>
            ) : (
              <div key={h.domain} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0 flex-1">
                  <Domain name={h.domain} />
                  <div className={muted + " u5-mono truncate"}>
                    {h.ip}
                    {h.note && " · " + h.note}
                  </div>
                </div>
                <div className={row + " shrink-0"}>
                  <ToggleSwitch
                    ariaLabel={tr("启用 {0}", h.domain)}
                    checked={h.enabled}
                    onChange={() => change(hosts.map((v) => (v === h ? { ...v, enabled: !v.enabled } : v)))}
                  />
                  <Button onClick={() => start(i)}>{tr("编辑")}</Button>
                  <Button variant="danger" onClick={() => setRemove(h)}>
                    {tr("删除")}
                  </Button>
                </div>
              </div>
            ),
          )}
        </div>
      ) : (
        <Empty>{tr("尚未设置自定义解析")}</Empty>
      )}
      {edit != null && (
        <Dialog title={hosts[edit] ? tr("编辑解析") : tr("添加解析")} close={() => setEdit(undefined)}>
          <Select
            label={tr("填入设备地址")}
            value=""
            className="!w-full"
            options={{
              "": tr("从设备填入 IP（可选）"),
              ...Object.fromEntries(
                [...clients].filter(([, d]) => d.ip).map(([mac, d]) => [mac, (d.alias || d.name) + " · " + d.ip]),
              ),
            }}
            change={(mac) => {
              const d = clients.get(mac);
              if (!d) return;
              const name = d.alias || d.name;
              const slug = name
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .slice(0, 63)
                .replace(/^-|-$/g, "");
              setDraft({
                ...draft,
                ip: d.ip,
                note: draft.note || name.slice(0, 64),
                domain: draft.domain || (slug ? slug + ".lan" : ""),
              });
            }}
          />
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">{tr("域名")}</span>
              <input
                required
                className="u5-input"
                maxLength={253}
                placeholder="nas.lan"
                value={draft.domain}
                onChange={(e) => setDraft({ ...draft, domain: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">{tr("IP 地址")}</span>
              <input required className="u5-input" value={draft.ip} onChange={(e) => setDraft({ ...draft, ip: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">{tr("备注")}</span>
              <input
                className="u5-input"
                maxLength={64}
                value={draft.note ?? ""}
                onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              />
            </label>
            {error && <Banner tone="bad">{error}</Banner>}
            <Button type="submit" variant="primary">
              {tr("写入草稿")}
            </Button>
          </form>
        </Dialog>
      )}
      <ConfirmDialog
        open={!!remove}
        danger
        title={tr("删除「{0}」？", remove?.domain)}
        description={tr("保存后，这个域名将重新使用普通 DNS 查询。")}
        onCancel={() => setRemove(undefined)}
        onConfirm={() => {
          change(hosts.filter((h) => h !== remove));
          setRemove(undefined);
        }}
      />
    </Section>
  );
}
