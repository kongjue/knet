import { useState, type ReactNode } from "react";
import { tr } from "../../i18n/index.ts";
import { zte } from "../../engine/zteApi.ts";
import { capOf, useCapabilities } from "../../engine/capabilities";
import { CapabilityNotice } from "../../components/CapabilityNotice";
import { IconPlus as Plus } from "../../components/v5/KubaiIcons";
import { Button, ToggleSwitch } from "../../components/ui/Primitives";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { Banner, Empty, PageHead, Section, Tile, ZtePage, useAction, useRouterData } from "../zte/ui";
import { isUnsupported } from "../plugins/builtin/api";
import { SecurityPanel } from "../plugins/builtin/InfoPanels";
import { IPv6Panel } from "../plugins/builtin/IPv6Panel";
import { useIPv6Rules, useSecurityStatus } from "../plugins/builtin/useBuiltins";
import { PortForwardPanel, change, type Fields } from "./PortForwardPanel";

interface Row { row: number; fields: Fields }
interface Firewall {
  lines: Array<{ label: string; ipv4: string; public: boolean }> | null;
  level: Fields | null;
  dmz: Fields | null;
  ipv6_allow: Row[] | null;
  upnp: Row[] | null;
  forwards: { rules: Row[] | null; upnp_enabled: boolean } | null;
  errors?: Record<string, string>;
}

const LEVEL: Record<string, string> = { High: "高", Middle: "中", Low: "低" };
const load = () => zte<Firewall>("firewall");
const select = (s: TelemetryState) => ({ clients: s.snap.clients });
const on = (v?: string) => v === "1";

export function FirewallPage({ nav }: { nav?: ReactNode } = {}) {
  const caps = useCapabilities();
  const fwCap = capOf(caps, "firewall");
  const { clients } = useTelemetrySlice(select, shallowEqual);
  const { data, error, refresh, put } = useRouterData(load, 30_000);
  const ipv6 = useIPv6Rules();
  const security = useSecurityStatus();
  const action = useAction();
  const [adding, setAdding] = useState(false);
  const nameOf = (ip?: string, mac?: string) => {
    const c = clients.find((x) => (ip && x.ip === ip) || (mac && x.mac.toLowerCase() === mac.toLowerCase()));
    return c ? c.alias || c.name : ip || mac || "";
  };
  const suffixSection = !isUnsupported(ipv6.data) && (
    <Section title={tr("IPv6 后缀放行")}>
      {ipv6.error && !ipv6.data ? (
        <Banner tone="bad">{tr("读取失败：{0}", ipv6.error)}</Banner>
      ) : !ipv6.data ? (
        <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在读取…")}</p>
      ) : (
        <IPv6Panel b={{ ipv6 }} />
      )}
    </Section>
  );
  const securitySection = !isUnsupported(security.data) && (
    <Section title={tr("安全检查")}>
      {security.error && !security.data ? (
        <Banner tone="bad">{tr("读取失败：{0}", security.error)}</Banner>
      ) : !security.data ? (
        <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在读取…")}</p>
      ) : (
        <SecurityPanel b={{ security }} />
      )}
    </Section>
  );
  if (!data) {
    return (
      <ZtePage title={tr("安全防护")}>
        {nav}
        <PageHead title={tr("防火墙")} />
        <CapabilityNotice entry={fwCap} onRetry={() => void refresh()} />
        {error ? <Banner tone="bad">{error}</Banner> : <div className="py-16 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在读取防火墙…")}</div>}
        <div className="flex flex-col gap-4 lg:gap-5">
          {suffixSection}
          {securitySection}
        </div>
      </ZtePage>
    );
  }
  const { level, dmz } = data;
  const lines = data.lines ?? [];
  const behindNat = lines.length > 0 && lines.every((l) => l.public === false);
  const unread = Object.keys(data.errors ?? {}).length > 0;
  const rules = (data.forwards?.rules ?? []).map((r) => r.fields);
  const upnpOn = Boolean(data.forwards?.upnp_enabled);
  const switchTile = (f: Fields | null, key: string) =>
    f && f[key] != null ? { value: on(f[key]) ? tr("已开启") : tr("已关闭"), tone: on(f[key]) ? ("ok" as const) : ("warn" as const) } : { value: tr("未读到"), tone: "muted" as const };
  const levelTile = (enable?: string, lv?: string) =>
    level ? (on(enable) ? { value: tr("防护等级 {0}", tr(LEVEL[lv ?? ""] ?? lv ?? "")), tone: "ok" as const } : { value: tr("已关闭"), tone: "bad" as const }) : { value: tr("未读到"), tone: "muted" as const };
  const protoOf = (p?: string) => (p === "0" ? "TCP" : p === "1" ? "UDP" : "TCP+UDP");
  const verify = async () => {
    // Polling retains stale data on error. Confirmation needs a fresh read.
    const current = await load();
    if (!current.forwards || current.errors?.forwards) throw new Error(tr("未能核实转发规则，已取消确认，请稍后刷新"));
    put(current);
  };
  const toggleUpnp = () =>
    void action.run("upnp", () => change({ action: "set_upnp", upnp_enabled: !upnpOn }, verify), upnpOn ? tr("UPnP 已关闭") : tr("UPnP 已开启")).then(refresh);
  const tdName = "max-w-[260px] truncate font-medium text-[var(--u5-ink)]";
  const mono = "u5-mono text-[var(--u5-ink-2)]";
  const mRow = "flex items-center justify-between gap-3 py-3";
  const mSub = "u5-mono mt-0.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]";

  return (
    <ZtePage title={tr("安全防护")}>
      {nav}
      <PageHead
        title={tr("防火墙")}
        meta={tr("端口转发 {0} 条 · UPnP 映射 {1} 条", rules.length, data.upnp?.length ?? 0)}
      >
        {data.forwards && (
          <Button variant="primary" disabled={Boolean(action.busy)} onClick={() => setAdding(true)}>
            <Plus size={14} />
            <span>{tr("新增端口转发")}</span>
          </Button>
        )}
      </PageHead>
      <CapabilityNotice entry={fwCap} onRetry={() => void refresh()} />
      {error && <Banner tone="bad">{error}</Banner>}
      {unread && <Banner tone="warn">{tr("有一部分防火墙设置没有读到，对应位置会标明")}</Banner>}
      {behindNat && <Banner tone="warn">{tr("当前线路都没有公网 IPv4，外网可能无法通过端口转发或 UPnP 访问家里的设备。")}</Banner>}
      {!adding && action.notice}

      <div className="flex flex-col gap-4 lg:gap-5">
        <Section first title={tr("防护状态")} note={tr("防火墙等级和 DMZ 要在中兴原厂页面里修改")}>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
            <Tile label="IPv4" {...levelTile(level?.Ipv4Enable, level?.Ipv4Level)} />
            <Tile label="IPv6" {...levelTile(level?.Ipv6Enable, level?.Ipv6Level)} />
            <Tile label={tr("防攻击")} {...switchTile(level, "AntiDoSEnable")} />
            <Tile label={tr("防端口扫描")} {...switchTile(level, "AntiPortScan")} />
            <Tile
              label="DMZ"
              value={dmz ? (on(dmz.Enable) ? nameOf(dmz.InternalHost, dmz.InternalMacHost) : tr("已关闭")) : tr("未读到")}
              sub={dmz && on(dmz.Enable) ? tr("这台设备的所有端口都对外开放") : undefined}
              tone={dmz ? (on(dmz.Enable) ? "bad" : "muted") : "muted"}
            />
            <Tile
              label={tr("宽带地址")}
              value={behindNat ? tr("非公网 IPv4") : lines.some((l) => l.public) ? tr("公网 IPv4") : "—"}
              sub={lines.map((l) => l.ipv4).filter(Boolean).join(" / ") || undefined}
              tone={behindNat ? "warn" : undefined}
            />
          </div>
        </Section>

        {data.forwards ? (
          <PortForwardPanel rules={rules} clients={clients} refresh={refresh} verify={verify} action={action} open={adding} onOpenChange={setAdding} />
        ) : (
          <Section title={tr("端口转发")}>
            <Banner tone="bad">{data.errors?.forwards ?? tr("未读到")}</Banner>
          </Section>
        )}

        <Section
          title={tr("UPnP 自动转发")}
          meta={data.upnp ? tr("当前 {0} 条映射", data.upnp.length) : undefined}
          note={tr("允许设备和软件自己开端口，游戏机、下载和远程软件会用到")}
          actions={
            data.forwards ? (
              <ToggleSwitch checked={upnpOn} disabled={Boolean(action.busy)} ariaLabel={tr("UPnP 自动转发")} onChange={toggleUpnp} />
            ) : undefined
          }
        >
          {!data.upnp && <div className="border-t border-[var(--u5-hairline)]"><Empty>{tr("未读到")}</Empty></div>}
          {data.upnp?.length === 0 && <div className="border-t border-[var(--u5-hairline)]"><Empty>{tr("目前没有设备自己开端口")}</Empty></div>}
          {data.upnp && data.upnp.length > 0 && (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="u5-table table-fixed">
                  <colgroup>
                    <col style={{ width: "26%" }} />
                    <col />
                    <col style={{ width: "110px" }} />
                    <col style={{ width: "170px" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>{tr("设备")}</th>
                      <th>{tr("用途")}</th>
                      <th>{tr("协议")}</th>
                      <th className="text-right">{tr("外部端口 → 内网端口")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.upnp.map(({ row: no, fields: f }) => (
                      <tr key={f.ViewName || no}>
                        <td className={tdName}>{nameOf(f.InternalClient)}</td>
                        <td className={`${mono} truncate`} title={f.Description || f.Application}>{f.Description || f.Application || "—"}</td>
                        <td><span className="u5-badge bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">{protoOf(f.Protocol)}</span></td>
                        <td className={`${mono} whitespace-nowrap text-right`}>{f.ExternalPort} → {f.InternalPort}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="divide-y divide-[var(--u5-hairline)] border-t border-[var(--u5-hairline)] md:hidden">
                {data.upnp.map(({ row: no, fields: f }) => (
                  <div key={f.ViewName || no} className={mRow}>
                    <div className="min-w-0">
                      <div className="truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{nameOf(f.InternalClient)}</div>
                      {(f.Description || f.Application) && <div className={mSub}>{f.Description || f.Application}</div>}
                    </div>
                    <div className="u5-mono shrink-0 text-right text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                      <span className="mr-1 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{protoOf(f.Protocol)}</span>
                      {f.ExternalPort} → {f.InternalPort}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </Section>

        <Section
          title={tr("IPv6 对外放行（原厂）")}
          meta={data.ipv6_allow?.length ? tr("{0} 条", data.ipv6_allow.length) : undefined}
          note={tr("原厂 IPv6 放行规则在中兴原厂页面里添加或删除；推荐直接使用下方的“IPv6 后缀放行”。")}
        >
          {!data.ipv6_allow && <div className="border-t border-[var(--u5-hairline)]"><Empty>{tr("未读到")}</Empty></div>}
          {data.ipv6_allow?.length === 0 && <div className="border-t border-[var(--u5-hairline)]"><Empty>{tr("没有对外放行任何端口")}</Empty></div>}
          {data.ipv6_allow && data.ipv6_allow.length > 0 && (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="u5-table table-fixed">
                  <colgroup>
                    <col style={{ width: "26%" }} />
                    <col />
                    <col style={{ width: "160px" }} />
                    <col style={{ width: "110px" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>{tr("设备")}</th>
                      <th>{tr("地址")}</th>
                      <th>{tr("协议与端口")}</th>
                      <th className="text-right">{tr("状态")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.ipv6_allow.map(({ row: no, fields: f }) => (
                      <tr key={no}>
                        <td className={tdName}>{f.Name || nameOf("", f.Mac)}</td>
                        <td className={`${mono} truncate`} title={f.GuaAddr || f.Prefix}>{f.GuaAddr || f.Prefix || "—"}</td>
                        <td className={mono}>{f.Protocol} {f.PortScope}</td>
                        <td className="text-right">
                          <span className={`u5-badge ${on(f.Enable) ? "bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]" : "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]"}`}>
                            {on(f.Enable) ? tr("对外开放") : tr("已停用")}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="divide-y divide-[var(--u5-hairline)] border-t border-[var(--u5-hairline)] md:hidden">
                {data.ipv6_allow.map(({ row: no, fields: f }) => (
                  <div key={no} className={mRow}>
                    <div className="min-w-0">
                      <div className="truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{f.Name || nameOf("", f.Mac)}</div>
                      {(f.GuaAddr || f.Prefix) && <div className={mSub}>{f.GuaAddr || f.Prefix}</div>}
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="u5-mono text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">{f.Protocol} {f.PortScope}</div>
                      <div className="text-[length:var(--u5-fs-xs)]" style={{ color: on(f.Enable) ? "var(--u5-warn)" : "var(--u5-ink-3)" }}>{on(f.Enable) ? tr("对外开放") : tr("已停用")}</div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </Section>

        {suffixSection}
        {securitySection}
      </div>
    </ZtePage>
  );
}
