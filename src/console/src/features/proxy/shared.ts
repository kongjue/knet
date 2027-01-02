import type { Metrics, Status } from "./api";

export interface NetworkScope {
  dns_scope: "off" | "lan" | "devices";
  redirect_scope: "off" | "lan" | "devices";
  devices?: string[]; // MAC addresses
}
/** What ProxyPage polls once and hands to every tab. */
export interface ProxyTabProps {
  status: Status;
  metrics: Metrics | null;
  statusError?: string;
  metricsError?: string;
  scope: NetworkScope;
  refresh: () => Promise<unknown>; // status, metrics and scope
  onSelectTab: (tab: string) => void;
  onSelectClient: (id: string) => void; // ClientDevice.id
}
