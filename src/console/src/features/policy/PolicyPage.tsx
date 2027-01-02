import { tr } from "../../i18n";
import { OutlineSeg } from "../../components/v5/ConsolePrimitives";
import type { V5Module } from "../../components/v5/ConsoleShell";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { isTabSupported, useCapabilities } from "../../engine/capabilities";
import { FirewallPage } from "../firewall/FirewallPage";
import { PolicyTable } from "./PolicyTable";
import "./policy.css";

const ALL_TABS = [
  { id: "rules", label: tr("策略总表") },
  { id: "firewall", label: tr("防火墙") },
];

export default function PolicyPage({ tab, mac, onSelectTab, select, open }: {
  tab: string;
  mac: string;
  onSelectTab: (tab: string) => void;
  select: (mod: V5Module, tab?: string, builtin?: string) => void;
  open: (clientId: string) => void;
}) {
  const compact = useCompactLayout();
  const caps = useCapabilities();
  const visibleTabs = ALL_TABS.filter((t) => isTabSupported(caps, "policy", t.id));
  const nav = compact && visibleTabs.length > 1
    ? <OutlineSeg className="dp-nav" ariaLabel={tr("安全防护")} value={tab} onChange={onSelectTab} options={visibleTabs} />
    : null;
  if (tab === "firewall") return <FirewallPage nav={nav} />;
  return <PolicyTable compact={compact} nav={nav} select={select} open={open} initialMac={mac} />;
}
