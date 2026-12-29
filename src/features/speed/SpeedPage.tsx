import { useCallback, useEffect, useState } from "react";
import { IconGlobe as Globe } from "../../components/v5/KubaiIcons";
import { tr } from "../../i18n/index.ts";
import { Button } from "../../components/ui/Primitives";
import { CapabilityNotice } from "../../components/CapabilityNotice";
import { capOf, isSupported, useCapabilities } from "../../engine/capabilities";
import { CapsuleSeg, MobileGlassHeader, OutlineSeg } from "../../components/v5/ConsolePrimitives";
import { SpeedV5 } from "../../components/v5/SpeedV5";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { shallowEqual, telemetryStore, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";

const select = (s: TelemetryState) => ({ lines: (s.snap.zte?.wans ?? []).map((w) => `${w.id}\t${w.label}`).join("\n") });
const pause = (running: boolean) => telemetryStore.setPausedForSpeed(running);

/** One test per broadband line, run by the router, one from this browser to the router, and one through the proxy. */
export function SpeedPage({ onOpenProxy }: { onOpenProxy: () => void }) {
  const compact = useCompactLayout();
  const caps = useCapabilities();
  const speedCap = capOf(caps, "speedtest");
  const proxySupported = isSupported(caps, "proxy");
  const { lines } = useTelemetrySlice(select, shallowEqual);
  const [picked, setPicked] = useState("");
  const [running, setRunning] = useState(false);
  const wans = lines.split("\n").filter(Boolean);
  const options = [
    ...wans.map((l) => {
      const [id, label] = l.split("\t");
      return { id, label: wans.length === 1 ? tr("外网") : compact ? id.toUpperCase() : label };
    }),
    { id: "lan", label: tr("内网") },
    ...(proxySupported ? [{ id: "proxy", label: tr("代理") }] : []),
  ];
  const choice = options.some((o) => o.id === picked) ? picked : options[0].id;
  const wan = telemetryStore.getSnapshot().zte?.wans.find((w) => w.id === choice);
  const onRunning = useCallback((on: boolean) => {
    setRunning(on);
    pause(on);
  }, []);
  useEffect(() => () => pause(false), []);

  const picker = { value: choice, onChange: (id: string) => !running && setPicked(id), options, className: "u5-speed-modes" };
  const modePicker = compact ? <OutlineSeg<string> ariaLabel={tr("测速对象")} {...picker} /> : <CapsuleSeg<string> {...picker} />;
  if (speedCap.state === "disabled") {
    return (
      <div className="mx-auto flex w-full max-w-[768px] flex-col gap-4 px-4 py-3 md:gap-5 md:px-6 md:py-5">
        {compact && <MobileGlassHeader title={tr("网络测速")} />}
        <CapabilityNotice entry={speedCap} />
      </div>
    );
  }
  if (choice === "proxy") {
    return (
      <div className="mx-auto flex w-full max-w-[768px] flex-col gap-4 px-4 py-3 md:gap-5 md:px-6 md:py-5">
        {compact && <MobileGlassHeader title={tr("网络测速")} />}
        <div className={compact ? "w-full" : "flex justify-center"}>{modePicker}</div>
        <section className="u5-m-card flex min-h-[320px] flex-col items-center justify-center gap-3 p-6 text-center">
          <Globe size={30} variant="outline" className="text-[var(--u5-ink-3)]" />
          <h2 className="text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{tr("代理测速还没有接通")}</h2>
          <p className="max-w-sm text-[length:var(--u5-fs-base)] text-[var(--u5-ink-2)]">{tr("代理插件装好并选好节点后，才能测经过代理的网速。")}</p>
          <Button onClick={onOpenProxy}>{tr("去代理页")}</Button>
        </section>
      </div>
    );
  }
  return (
    <SpeedV5
      key={choice}
      mode={choice === "lan" ? "lan" : "wan"}
      wan={wan}
      onRunningChange={onRunning}
      modePicker={modePicker}
    />
  );
}
