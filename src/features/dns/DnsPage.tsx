import { OutlineSeg } from "../../components/v5/ConsolePrimitives";
import { CapabilityNotice } from "../../components/CapabilityNotice";
import { capOf, isTabSupported, useCapabilities } from "../../engine/capabilities";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { tr } from "../../i18n";
import { Banner, ZtePage } from "../zte/ui";
import { useRead, type Status } from "./api";
import { Reading, type OpenClient } from "./shared";
import { FilterTab, LogTab } from "./Queries";
import { ListsTab } from "./Lists";
import { Resolver } from "./Resolver";
import "./dns.css";

const compactTabs = [
  { id: "filter", label: tr("总览") },
  { id: "lists", label: tr("规则") },
  { id: "resolver", label: tr("加密 DNS") },
  { id: "log", label: tr("记录") },
];

export function DnsPage({
  tab,
  select,
  open,
  devices,
  plugins,
}: {
  tab: string;
  select: (tab: string) => void;
  open: OpenClient;
  devices: () => void;
  plugins: () => void;
}) {
  const compact = useCompactLayout();
  const caps = useCapabilities();
  const visibleCompactTabs = compactTabs.filter((t) => isTabSupported(caps, "dns", t.id));
  const activeCap = tab === "resolver" ? capOf(caps, "dns_optimizer") : capOf(caps, "dns_filter");
  const status = useRead<Status>("status", 20_000);
  const data = status.data;
  const safeMode = !!(data?.safe_mode || data?.recovery?.safe_mode);
  return (
    <ZtePage title={tr("DNS 与过滤")}>
      {compact && visibleCompactTabs.length > 1 && (
        <OutlineSeg
          ariaLabel={tr("DNS 与过滤")}
          value={tab}
          onChange={select}
          options={visibleCompactTabs}
          className="dns-tabs"
        />
      )}
      <div className="dns-page">
        <CapabilityNotice entry={activeCap} ignoreReasons={["not_enabled"]} />
        <Reading source={status} />
        {safeMode && <Banner tone="warn">{tr("安全模式下本地 DNS 已暂停，退出安全模式后再更改设置。")}</Banner>}
        {data &&
          (tab === "resolver" ? (
            <Resolver safeMode={safeMode} />
          ) : tab === "lists" ? (
            <ListsTab filter={data.adblock} refresh={status.refresh} safeMode={safeMode} />
          ) : tab === "log" ? (
            <LogTab open={open} safeMode={safeMode} />
          ) : (
            <FilterTab
              filter={data.adblock}
              refresh={status.refresh}
              safeMode={safeMode}
              open={open}
              select={select}
              devices={devices}
              plugins={plugins}
            />
          ))}
      </div>
    </ZtePage>
  );
}
