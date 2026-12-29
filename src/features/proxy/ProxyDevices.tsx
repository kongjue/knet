import { useEffect, useMemo, useRef, useState } from "react";
import { tr } from "../../i18n";
import { errText, zte } from "../../engine/zteApi";
import { DeviceIcon } from "../../components/DeviceIcon";
import { IconCheck, IconPlus, IconSearch, IconTriangleAlert, IconX } from "../../components/v5/KubaiIcons";
import { CenteredModal, ConfirmDialog, ModalHeader } from "../../components/v5/ConsolePrimitives";
import { useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import type { ClientDevice } from "../../types/network";
import { bytes, proxyPluginId, type Stats } from "./api";
import type { NetworkScope } from "./shared";

const selectClients = (s: TelemetryState) => s.snap.clients;
const selectRouter = (s: TelemetryState) => s.snap.router;
const selectAps = (s: TelemetryState) => s.snap.apNodes;

const norm = (mac: string) => mac.trim().toLowerCase();
export const deviceName = (c: ClientDevice | undefined) => (c ? c.alias || c.name || c.hostname || c.ip : "");

interface Plan {
  kind: "add" | "remove" | "devices"; // devices: lan → only the picked ones
  macs: string[];
}

/** The devices whose traffic the plugin takes over: rpkg network_config of zteclash. */
export function ProxyDevices({
  scope,
  stats,
  refresh,
  onSelectClient,
  bare = false,
}: {
  bare?: boolean; // inside a panel that already names it
  scope: NetworkScope;
  stats: Stats | null;
  refresh: () => Promise<unknown>;
  onSelectClient: (id: string) => void;
}) {
  const clients = useTelemetrySlice(selectClients);
  const router = useTelemetrySlice(selectRouter);
  const aps = useTelemetrySlice(selectAps);
  const [picker, setPicker] = useState<"add" | "devices" | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const byMac = useMemo(() => new Map(clients.filter((c) => c.mac).map((c) => [norm(c.mac), c])), [clients]);
  const mode = scope.redirect_scope;
  const listed = useMemo(() => (mode === "devices" ? (scope.devices ?? []).map(norm) : []), [mode, scope.devices]);
  const traffic = useMemo(() => new Map((stats?.clients ?? []).map((c) => [c.ip, c])), [stats]);

  // Neither the router itself nor a sub-router can be taken over.
  const candidates = useMemo(() => {
    const apMacs = new Set(aps.map((a) => norm(a.mac ?? "")).filter(Boolean));
    const apIps = new Set(aps.map((a) => a.ip).filter(Boolean));
    return clients.filter(
      (c) =>
        c.mac &&
        !["gateway", "router-ap", "mesh-ap"].includes(c.kind) &&
        c.ip !== router.gatewayIp &&
        !apMacs.has(norm(c.mac)) &&
        !apIps.has(c.ip),
    );
  }, [clients, aps, router.gatewayIp]);

  const names = (macs: string[]) =>
    macs.map((m) => deviceName(byMac.get(m)) || m.toUpperCase()).join("、");

  async function save(p: Plan) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage(null);
    try {
      // Read the list again so a device someone else just added is kept.
      const pluginId = proxyPluginId();
      const latest = await zte<{ items: { id: string; network_config?: NetworkScope }[] | null }>("rpkg");
      const cur = latest.items?.find((i) => i.id === pluginId)?.network_config;
      const base = cur?.redirect_scope === "devices" ? (cur.devices ?? []).map(norm) : [];
      let next: string[];
      if (p.kind === "devices") next = p.macs;
      else if (p.kind === "add") next = [...new Set([...base, ...p.macs])];
      else next = base.filter((m) => !p.macs.includes(m));
      const network = next.length
        ? { dns_scope: "devices", redirect_scope: "devices", devices: next }
        : { dns_scope: "off", redirect_scope: "off", devices: [] };
      await zte(`rpkg/${encodeURIComponent(pluginId)}/config`, "PUT", { network });
      await refresh();
      if (!mountedRef.current) return;
      setMessage({
        ok: true,
        text: next.length ? tr("已保存，接管名单共 {0} 台设备", next.length) : tr("已保存，代理插件不再接管任何设备"),
      });
    } catch (err) {
      if (mountedRef.current) setMessage({ ok: false, text: tr("保存失败：{0}", errText(err)) });
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
        setPlan(null);
      }
    }
  }

  const planText = (p: Plan) => {
    const who = names(p.macs);
    if (p.kind === "remove") {
      const left = listed.filter((m) => !p.macs.includes(m)).length;
      return left
        ? tr("{0} 将恢复直接上网，不再经过代理。只影响这 {1} 台设备，名单还剩 {2} 台。", who, p.macs.length, left)
        : tr("{0} 将恢复直接上网。名单清空后，代理插件不再接管任何设备。", who);
    }
    if (p.kind === "devices")
      return tr("改为只接管 {0}，共 {1} 台设备。其他设备不再经过代理，恢复直接上网。", who, p.macs.length);
    return tr("{0} 访问的网站将按分流规则选择走代理或直连，只影响这 {1} 台设备。", who, p.macs.length);
  };

  const rows = listed.map((mac) => ({ mac, c: byMac.get(mac) }));
  const header = (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        {!bare && <span className="u5-sec-title">{tr("接管设备")}</span>}
        {mode === "devices" && !bare && (
          <span className="u5-badge u5-mono bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">{tr("{0} 台", listed.length)}</span>
        )}
      </div>
      {mode !== "lan" && (
        <button type="button" className="u5-btn u5-btn-secondary" disabled={busy} onClick={() => setPicker("add")}>
          <IconPlus size={13} />
          <span>{tr("添加设备")}</span>
        </button>
      )}
    </div>
  );

  return (
    <section className="flex min-w-0 flex-col gap-3">
      {header}
      {message && (
        <div
          role="status"
          className={`rounded-[var(--u5-r-ctrl)] px-3.5 py-2 text-[length:var(--u5-fs-sm)] font-medium ${
            message.ok ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]" : "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]"
          }`}
        >
          {message.text}
        </div>
      )}
      {mode === "lan" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--u5-r-panel)] border border-[var(--u5-warn)]/40 bg-[var(--u5-warn-soft)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5 text-[var(--u5-warn)]">
            <IconTriangleAlert size={16} className="shrink-0" />
            <div className="min-w-0">
              <div className="text-[length:var(--u5-fs-base)] font-semibold">{tr("全家都走代理")}</div>
              <div className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                {tr("局域网里的所有设备都经过代理插件。")}
              </div>
            </div>
          </div>
          <button type="button" className="u5-btn u5-btn-secondary" disabled={busy} onClick={() => setPicker("devices")}>
            {tr("改为按设备接管")}
          </button>
        </div>
      ) : (
        <div className="u5-m-card divide-y divide-[var(--u5-hairline)] overflow-hidden rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)]">
          {rows.length === 0 && (
            <div className="px-4 py-6 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
              {tr("没有设备经过代理插件。添加设备后，它们的网络请求才会按规则分流。")}
            </div>
          )}
          {rows.map(({ mac, c }) => {
            const t = c?.ip ? traffic.get(c.ip) : undefined;
            return (
              <div key={mac} className="flex min-w-0 items-center gap-3 px-4 py-2.5">
                <button
                  type="button"
                  disabled={!c}
                  onClick={() => c && onSelectClient(c.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default"
                >
                  <DeviceIcon kind={c?.kind} mac={mac} ip={c?.ip} name={deviceName(c)} size={26} dim={c ? !c.online : true} />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">
                        {deviceName(c) || tr("未知设备")}
                      </span>
                      {c && (
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${c.online ? "bg-[var(--u5-ok)]" : "bg-[var(--u5-ink-4,var(--u5-ink-3))]"}`}
                          title={c.online ? tr("在线") : tr("离线")}
                        />
                      )}
                    </div>
                    <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      {c?.ip && c.ip !== deviceName(c) ? c.ip : mac.toUpperCase()}
                    </div>
                  </div>
                </button>
                <div className="hidden shrink-0 flex-col items-end sm:flex">
                  <span className="u5-mono text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
                    {t ? bytes(t.up + t.down) : "—"}
                  </span>
                  <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("近 24h 经插件")}</span>
                </div>
                <span className="u5-mono shrink-0 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] sm:hidden">
                  {t ? bytes(t.up + t.down) : "—"}
                </span>
                <button
                  type="button"
                  className="u5-btn u5-btn-ghost u5-btn-icon shrink-0"
                  aria-label={tr("移出名单")}
                  title={tr("移出名单")}
                  disabled={busy}
                  onClick={() => setPlan({ kind: "remove", macs: [mac] })}
                >
                  <IconX size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <DevicePicker
        open={picker !== null}
        title={picker === "devices" ? tr("选择要接管的设备") : tr("添加设备")}
        candidates={candidates.filter((c) => picker === "devices" || !listed.includes(norm(c.mac)))}
        onCancel={() => setPicker(null)}
        onPick={(macs) => {
          setPlan({ kind: picker === "devices" ? "devices" : "add", macs });
          setPicker(null);
        }}
      />

      <ConfirmDialog
        open={plan !== null}
        busy={busy}
        danger={plan?.kind === "remove"}
        title={
          plan?.kind === "remove" ? tr("移出接管名单？") : plan?.kind === "devices" ? tr("改为按设备接管？") : tr("加入接管名单？")
        }
        confirmLabel={plan?.kind === "remove" ? tr("移出") : tr("保存")}
        onCancel={() => {
          if (!busy) setPlan(null);
        }}
        onConfirm={() => plan && void save(plan)}
      >
        {plan && (
          <div className="flex flex-col gap-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
            <p>{planText(plan)}</p>
            {plan.kind !== "remove" && (
              <p className="rounded-[var(--u5-r-sm)] bg-[var(--u5-subtle)] px-3 py-2">
                {tr("请关掉这些设备上自带的代理或 VPN 软件，再开关一次飞行模式或重新连接 Wi-Fi，新设置才会生效。")}
              </p>
            )}
          </div>
        )}
      </ConfirmDialog>
    </section>
  );
}

function DevicePicker({
  open,
  title,
  candidates,
  onCancel,
  onPick,
}: {
  open: boolean;
  title: string;
  candidates: ClientDevice[];
  onCancel: () => void;
  onPick: (macs: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const q = query.trim().toLowerCase();
  const shown = [...candidates]
    .filter((c) => !q || `${c.alias ?? ""} ${c.name} ${c.hostname} ${c.ip} ${c.mac} ${c.model}`.toLowerCase().includes(q))
    .sort(
      (a, b) =>
        Number(b.online) - Number(a.online) ||
        Number(deviceName(a) === a.ip) - Number(deviceName(b) === b.ip) ||
        deviceName(a).localeCompare(deviceName(b), "zh-CN"),
    );
  const close = () => {
    setQuery("");
    setPicked([]);
    onCancel();
  };
  return (
    <CenteredModal open={open} onClose={close} maxWidth={480} ariaLabel={title}>
      <ModalHeader title={title} onClose={close} />
      <div className="flex flex-col gap-3 px-5 pb-5">
        <div className="u5-search">
          <IconSearch size={13} className="shrink-0 text-[var(--u5-ink-3)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("搜索名称、IP 或 MAC")}
            aria-label={tr("搜索设备")}
          />
        </div>
        <div className="max-h-[min(52vh,420px)] overflow-y-auto rounded-[var(--u5-r-ctrl)] border border-[var(--u5-hairline)]">
          {shown.length === 0 && (
            <div className="px-4 py-6 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("没有可添加的设备")}</div>
          )}
          {shown.map((c) => {
            const mac = norm(c.mac);
            const on = picked.includes(mac);
            return (
              <button
                key={mac}
                type="button"
                aria-pressed={on}
                onClick={() => setPicked((p) => (on ? p.filter((m) => m !== mac) : [...p, mac]))}
                className={`flex w-full min-w-0 items-center gap-3 border-b border-[var(--u5-hairline)] px-3 py-2 text-left last:border-b-0 ${
                  on ? "bg-[var(--u5-selected)]" : "hover:bg-[var(--u5-hover)]"
                }`}
              >
                <DeviceIcon kind={c.kind} mac={c.mac} ip={c.ip} name={deviceName(c)} size={24} dim={!c.online} />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">{deviceName(c)}</span>
                    {c.online && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--u5-ok)]" />}
                  </div>
                  <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {c.ip && c.ip !== deviceName(c) ? c.ip : c.mac.toUpperCase()}
                  </div>
                </div>
                <span
                  className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border ${
                    on ? "border-[var(--u5-blue)] bg-[var(--u5-blue)] text-white" : "border-[var(--u5-border)]"
                  }`}
                >
                  {on && <IconCheck size={12} />}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="u5-btn u5-btn-secondary" onClick={close}>
            {tr("取消")}
          </button>
          <button
            type="button"
            className="u5-btn u5-btn-primary"
            disabled={!picked.length}
            onClick={() => {
              const macs = picked;
              setQuery("");
              setPicked([]);
              onPick(macs);
            }}
          >
            {picked.length ? tr("选择 {0} 台", picked.length) : tr("选择")}
          </button>
        </div>
      </div>
    </CenteredModal>
  );
}
