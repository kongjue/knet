import { tr } from "../../../i18n/index.ts";
import { zte } from "../../../engine/zteApi.ts";
import { activeProxyProvider, refreshCapabilities, useCapabilities } from "../../../engine/capabilities";
import { ModalHeader } from "../../../components/v5/ConsolePrimitives";
import { ToggleSwitch } from "../../../components/ui/Primitives";
import { IconChevronRight } from "../../../components/v5/KubaiIcons";
import type { V5Module } from "../../../components/v5/ConsoleShell";
import { Banner } from "../../zte/ui";
import { PROXY_PLUGIN_ID } from "../../proxy/api";
import { isUnsupported, valueOf } from "./api";
import { AIPanel } from "./AIPanel";
import { HAPanel } from "./HAPanel";
import { DoctorPanel, LinkPanel, ProxyPanel, SecurityPanel, VendorsPanel } from "./InfoPanels";
import { IPv6Panel } from "./IPv6Panel";
import { Badge, BuiltinLogo } from "./parts";
import type { BuiltinRow, PluginAction, PluginBrief } from "./rows";
import { SideStorePanel } from "./SideStorePanel";
import type { Builtins } from "./useBuiltins";
import { WolPanel } from "./WolPanel";

/** Writes one row switch, then shows what the router reads back. */
export async function flip(b: Builtins, row: BuiltinRow, next: boolean) {
  if (!row.toggle) return;
  try {
    await zte(row.toggle.path, "PATCH", row.toggle.body(next));
  } finally {
    if (row.id === "sidestore") await b.sidestore.refresh();
    if (row.id === "ai") await Promise.all([b.ai.refresh(), refreshCapabilities()]);
  }
}

export function BuiltinSection({ rows, compact, busy, onOpen, onToggle, empty }: {
  rows: BuiltinRow[];
  compact: boolean;
  busy: string;
  onOpen: (row: BuiltinRow) => void;
  onToggle: (row: BuiltinRow, next: boolean) => void;
  empty: string;
}) {
  const toggle = (r: BuiltinRow) =>
    r.toggle && (
      <ToggleSwitch checked={r.toggle.checked} disabled={!!busy} ariaLabel={tr("开关 {0}", r.name)} onChange={() => onToggle(r, !r.toggle!.checked)} />
    );
  if (compact) {
    return (
      <section className="u5-m-card divide-y divide-[var(--u5-border)]">
        {rows.map((r) => (
          <div key={r.id} className="flex w-full items-center gap-3 px-4 py-3">
            <button type="button" onClick={() => onOpen(r)} className="flex min-w-0 flex-1 items-center gap-3 text-left active:opacity-70">
              <BuiltinLogo Icon={r.Icon} color={r.color} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{r.name}</span>
                <span className="block truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{r.summary || r.desc}</span>
              </span>
              {!r.toggle && <Badge tone={r.tone}>{r.status}</Badge>}
            </button>
            {toggle(r)}
          </div>
        ))}
        {!rows.length && <p className="py-10 text-center text-[var(--u5-ink-3)]">{empty}</p>}
      </section>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="u5-table w-full table-fixed">
        <colgroup>
          {[36, 11, 37, 16].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}
        </colgroup>
        <thead>
          <tr>
            <th>{tr("名称")}</th>
            <th>{tr("状态")}</th>
            <th>{tr("概况")}</th>
            <th className="text-right">{tr("操作")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} onClick={() => onOpen(r)} className="cursor-pointer">
              <td>
                <div className="flex min-w-0 items-center gap-3">
                  <BuiltinLogo Icon={r.Icon} color={r.color} size={30} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-[var(--u5-ink)]">{r.name}</div>
                    <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]" title={r.desc}>{r.desc}</div>
                  </div>
                </div>
              </td>
              <td><Badge tone={r.tone}>{r.status}</Badge></td>
              <td className="truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]" title={r.summary}>{r.summary || "—"}</td>
              <td className="text-right">
                <div className="inline-flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                  {toggle(r)}
                  <button type="button" className="inline-flex h-7 min-w-7 items-center justify-center rounded-[var(--u5-r-xs)] px-1.5 text-[var(--u5-ink-2)] hover:bg-[var(--u5-hover)]" aria-label={tr("打开 {0}", r.name)} title={tr("详情")} onClick={() => onOpen(r)}>
                    <IconChevronRight size={14} />
                  </button>
                </div>
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={4} className="py-10 text-center text-[var(--u5-ink-3)]">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function BuiltinDetail({ row, b, plugins, busy, notice, onToggle, onClose, open, pluginBusy, pluginArmed, pluginNotice, onPluginAction, refreshPlugins, onOpenMarket }: {
  row: BuiltinRow;
  b: Builtins;
  plugins: PluginBrief[] | undefined;
  busy: string;
  notice: React.ReactNode;
  onToggle: (row: BuiltinRow, next: boolean) => void;
  onClose: () => void;
  open: (m: V5Module) => void;
  pluginBusy?: boolean;
  pluginArmed?: string;
  pluginNotice?: React.ReactNode;
  onPluginAction?: (p: PluginBrief, a: PluginAction) => void;
  refreshPlugins?: () => Promise<void>;
  onOpenMarket?: () => void;
}) {
  const caps = useCapabilities();
  const activeProxyId = activeProxyProvider(caps)?.id || PROXY_PLUGIN_ID;
  const src = ({ sidestore: b.sidestore, wol: b.wol, ipv6: b.ipv6, ha: b.ha, vendors: b.vendors, ai: b.ai, security: b.security, dns: b.adblock } as Record<string, { data: unknown; error: string }>)[row.id];
  const unsupported = src && (isUnsupported(src.data as never) || (row.id === "sidestore" && valueOf(b.sidestore.data)?.supported === false));
  const failed = src && !src.data && src.error;
  const proxyPlugin = row.id === "proxy" ? plugins?.find((p) => p.id === activeProxyId) : undefined;
  const go = (m: V5Module) => {
    onClose();
    open(m);
  };
  let body: React.ReactNode = null;
  if (unsupported) body = <Banner tone="warn">{tr("此设备不支持这项功能。")}</Banner>;
  else if (failed && row.id === "ai") body = <AIPanel b={b} />;
  else if (failed) body = <Banner tone="bad">{tr("读取失败：{0}", src.error)}</Banner>;
  else if (src && !src.data) body = <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在读取…")}</p>;
  else {
    switch (row.id) {
      case "sidestore": body = <SideStorePanel b={b} />; break;
      case "wol": body = <WolPanel b={b} />; break;
      case "ipv6": body = <IPv6Panel b={b} />; break;
      case "ha": body = <HAPanel b={b} />; break;
      case "vendors": body = <VendorsPanel b={b} open={go} />; break;
      case "security": body = <SecurityPanel b={b} />; break;
      case "doctor": body = <DoctorPanel b={b} />; break;
      case "ai": body = <AIPanel b={b} />; break;
      case "dns": {
        const d = valueOf(b.adblock.data);
        body = <LinkPanel text={tr("全家设备上网时，广告和恶意网站的域名会被拦下。名单、上游 DNS 和查询记录都在 DNS 页。")} label={row.page!.label} go={() => go("dns")}
          facts={[[tr("状态"), row.status], ...(d?.blocked_today != null ? [[tr("今天拦截"), tr("{0} 次", d.blocked_today)] as [string, string]] : [])]} />;
        break;
      }
      case "proxy":
        body = (
          <ProxyPanel
            plugin={proxyPlugin}
            loaded={Boolean(plugins)}
            go={() => go("proxy")}
            onOpenMarket={() => { onClose(); onOpenMarket?.(); }}
            refresh={refreshPlugins ?? (async () => {})}
          />
        );
        break;
    }
  }
  const headerActions = row.toggle ? (
    <div className="inline-flex items-center gap-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
      <span>{row.toggle.checked ? tr("已开启") : tr("已关闭")}</span>
      <ToggleSwitch checked={row.toggle.checked} disabled={!!busy} ariaLabel={tr("开关 {0}", row.name)} onChange={() => onToggle(row, !row.toggle!.checked)} />
    </div>
  ) : row.id === "proxy" && proxyPlugin && onPluginAction ? (
    <div className="flex flex-wrap items-center gap-1.5">
      {proxyPlugin.running && (
        <button type="button" disabled={pluginBusy} className="u5-btn u5-btn-secondary" onClick={() => onPluginAction(proxyPlugin, "restart")}>
          {pluginArmed === `${proxyPlugin.id}:restart` ? tr("确认重启") : tr("重启")}
        </button>
      )}
      <button
        type="button"
        disabled={pluginBusy}
        className={`u5-btn ${proxyPlugin.running ? "u5-btn-danger" : "u5-btn-primary"}`}
        onClick={() => onPluginAction(proxyPlugin, proxyPlugin.running ? "stop" : "start")}
      >
        {proxyPlugin.running ? (pluginArmed === `${proxyPlugin.id}:stop` ? tr("确认停止") : tr("停止")) : tr("启动")}
      </button>
    </div>
  ) : undefined;
  return (
    <>
      <ModalHeader
        icon={<BuiltinLogo Icon={row.Icon} color={row.color} size={34} />}
        title={row.name}
        subtitle={<span className="block whitespace-normal font-sans [overflow-wrap:anywhere]">{row.desc}</span>}
        badge={<Badge tone={row.tone}>{row.status}</Badge>}
        actions={headerActions}
        onClose={onClose}
      />
      <div className="flex max-h-[min(640px,72vh)] flex-col gap-4 overflow-y-auto px-5 pb-5 [scrollbar-gutter:stable]">
        {row.id === "proxy" ? (pluginNotice ?? notice) : notice}
        {body}
      </div>
    </>
  );
}
