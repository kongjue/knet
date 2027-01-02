import { useCallback, useEffect, useMemo, useState } from "react";
import type { ClientDevice, NetworkSnapshot } from "../../types/network";
import { createLiveBaseSnapshot } from "../../engine/liveAdapter";
import { isSupported, useCapabilities } from "../../engine/capabilities";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import type { ClientView } from "../../hooks/useRouter";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { useControlStatus } from "../control/controlHooks";
import { icons, useDeviceInfo } from "../../features/clients/deviceInfo";
import { ClientDetail } from "../../features/clients/ClientDetail";
import { usePolicy } from "../../features/policy/api";
import { ClientListView } from "../../features/clients/ClientListView";
import { DeviceNamingModal } from "../../features/clients/naming/DeviceNamingModal";
import { isUnnamedDevice } from "../../features/clients/naming/namingRules";
import { choiceOf } from "../../features/dualwan/dualwanModel";
import { ExitNotices, ExitRulesDialog } from "../../features/dualwan/ExitRules";
import { useDualWan } from "../../features/dualwan/useDualWan";

interface ClientsV5Props {
  selectedClientId: string | null;
  clientView: ClientView;
  onSelectClientView: (view: ClientView) => void;
  onSelectClient: (id: string) => void;
  onCloseClient: () => void;
  onUpdateAlias: (id: string, alias: string) => Promise<boolean>;
  onOpenTimeline: () => void;
}

const BASE_SNAP = createLiveBaseSnapshot();
const selectClientsSlice = (s: TelemetryState) => ({ clients: s.snap.clients, apNodes: s.snap.apNodes, router: s.snap.router });

export function ClientsV5({ selectedClientId, clientView, onSelectClientView, onSelectClient, onCloseClient, onUpdateAlias, onOpenTimeline }: ClientsV5Props) {
  const slice = useTelemetrySlice(selectClientsSlice, shallowEqual);
  const compact = useCompactLayout();
  const caps = useCapabilities();
  const dualWanSupported = isSupported(caps, "dual_wan");
  const control = useControlStatus();
  const dw = useDualWan(dualWanSupported);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [namingOpen, setNamingOpen] = useState(false);

  const { info, updateIcon, refresh: refreshDeviceInfo } = useDeviceInfo();
  const snap = useMemo<NetworkSnapshot>(() => ({
    ...BASE_SNAP, ...slice,
    clients: slice.clients.map(c => {
      const device = info.get(c.mac.toLowerCase());
      return {
        ...c, info: device, kind: icons[device?.icon ?? ""]?.[1] ?? c.kind,
        historyRx: device?.down ?? c.historyRx, historyTx: device?.up ?? c.historyTx,
        rxMbps: device?.down?.at(-1) ?? c.rxMbps, txMbps: device?.up?.at(-1) ?? c.txMbps,
      };
    }),
  }), [slice, info]);
  const unnamedCount = useMemo(() => snap.clients.filter(isUnnamedDevice).length, [snap.clients]);
  const config = dw.state?.config;
  const { status: policy } = usePolicy();
  const controlled = useMemo(() => new Set(policy?.devices.map((d) => d.mac.toLowerCase())), [policy]);
  const managedClient = useCallback(
    (c: ClientDevice) => {
      const mac = c.mac.toLowerCase();
      return Boolean(c.internetPaused || controlled.has(mac) || (config && (choiceOf(config, mac, 0) !== "auto" || choiceOf(config, mac, 1) !== "auto")));
    },
    [config, controlled],
  );
  const active = selectedClientId ? snap.clients.find((c) => c.id === selectedClientId) : undefined;

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement | null)?.tagName ?? "")) return;
      if (!document.querySelector('[role="dialog"][aria-modal="true"]')) onCloseClient();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, onCloseClient]);

  if (active) {
    return <ClientDetail key={active.id} client={active} tab={clientView} onSelectTab={onSelectClientView} updateIcon={updateIcon} apNodes={snap.apNodes} dw={dw} onBack={onCloseClient} onUpdateAlias={onUpdateAlias} />;
  }
  return (
    <>
      <ClientListView
        snap={snap}
        compact={compact}
        selectedClientId={selectedClientId}
        control={control}
        managedClient={managedClient}
        dw={dw}
        notices={dualWanSupported ? <ExitNotices dw={dw} /> : null}
        unnamedCount={unnamedCount}
        onOpenNaming={() => setNamingOpen(true)}
        onOpenExitRules={() => setRulesOpen(true)}
        onOpenTimeline={onOpenTimeline}
        onSelectClient={onSelectClient}
      />
      {dualWanSupported && <ExitRulesDialog dw={dw} open={rulesOpen} onClose={() => setRulesOpen(false)} />}
      <DeviceNamingModal
        open={namingOpen}
        clients={snap.clients}
        apNodes={snap.apNodes}
        compact={compact}
        updateIcon={updateIcon}
        refreshDeviceInfo={refreshDeviceInfo}
        onClose={() => setNamingOpen(false)}
      />
    </>
  );
}
