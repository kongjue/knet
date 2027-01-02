import { tr } from "../i18n/index.ts";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { IconMap as MapIcon, IconUpload as Upload } from "./v5/KubaiIcons";
import { StatusPulseDot } from "./ui/Primitives";
import { fetchFloorplan, saveFloorplan } from "../engine/liveAdapter";
import { buildCalibratedBandField, type ApCoordsMap } from "../engine/rfCalibration";
import { ConfirmDialog } from "./v5/ConsolePrimitives";
import { TopologyTabs } from "./v5/TopologyV5";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../store/telemetryStore";
import {
  computeDefaultPinsForLayout,
  computeRoomCoverage,
  computeStageMetrics,
  parseFloorplanLayoutFile,
  resolveApPinsForLayout,
  type FloorplanLayoutConfig,
  type HeatBand,
} from "../features/topology/floorplan/floorplanCalc";
import { FloorplanControls } from "../features/topology/floorplan/FloorplanControls";
import { FloorplanCoverageMatrix, FloorplanLegend } from "../features/topology/floorplan/FloorplanLegend";
import { FloorplanSvgCanvas } from "../features/topology/floorplan/FloorplanSvgCanvas";

const select = (s: TelemetryState) => ({ apNodes: s.snap.apNodes, clients: s.snap.clients, ports: s.snap.ports });
const reason = (err: unknown) => (err instanceof Error && err.message ? err.message : tr("保存失败，请重试"));

function EmptyState({ loading, error, onImport }: { loading: boolean; error: string; onImport: () => void }) {
  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col items-center justify-center py-12">
      <section className="ui-panel flex w-full max-w-[440px] flex-col items-center px-6 py-10 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]">
          <MapIcon size={22} />
        </div>
        <h3 className="mt-4 text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
          {loading ? tr("正在加载户型图…") : tr("还没有户型图")}
        </h3>
        {!loading && (
          <>
            <p className="mt-1.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
              {tr("导入户型文件后，把两台子路由拖到实际位置，就能估算每个房间的信号。")}
            </p>
            <button type="button" onClick={onImport} className="u5-btn u5-btn-primary mt-5">
              <Upload size={14} />
              <span>{tr("导入户型文件 (JSON)")}</span>
            </button>
          </>
        )}
        {error && <p role="alert" className="mt-3 text-[length:var(--u5-fs-sm)] text-[var(--u5-bad)]">{error}</p>}
      </section>
    </div>
  );
}

/**
 * The gateway has no Wi-Fi and reports no signal strength for the sub-routers' devices,
 * so coverage here is worked out from distance and walls, and is labelled as an estimate.
 */
export function HomeFloorplan({ onSelectTab }: { onSelectTab: (tab: string) => void }) {
  const tabs = <div className="mb-3 flex md:hidden"><TopologyTabs value="floorplan" onSelectTab={onSelectTab} /></div>;
  const { apNodes, clients, ports } = useTelemetrySlice(select, shallowEqual);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [layout, setLayout] = useState<FloorplanLayoutConfig | null>(null);
  const [pins, setPins] = useState<ApCoordsMap>({});
  const [loading, setLoading] = useState(true);
  // Without the stored plan in hand, a save could overwrite it.
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [heatBand, setHeatBand] = useState<HeatBand>("5g");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchFloorplan()
      .then((doc) => {
        if (!active) return;
        setLayout(doc.layout);
        setPins(doc.pins);
        setLoaded(true);
      })
      .catch((err: unknown) => active && setError(reason(err)))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const metrics = useMemo(() => (layout ? computeStageMetrics(layout) : null), [layout]);
  const resolvedPins = useMemo(() => (layout ? resolveApPinsForLayout(apNodes, layout, pins) : {}), [apNodes, layout, pins]);
  // Telemetry makes new node objects every few seconds; the heat map only depends on these.
  const pinsKey = JSON.stringify(apNodes.filter((ap) => ap.online && resolvedPins[ap.id]).map((ap) => ({ id: ap.id, ...resolvedPins[ap.id], txBoost: 0 })));
  const fields = useMemo(() => {
    if (!layout) return null;
    const bounds = { widthMm: layout.widthMm, heightMm: layout.heightMm };
    const list = JSON.parse(pinsKey);
    return {
      f5: buildCalibratedBandField("5g", list, layout.walls, layout.rooms, [], undefined, undefined, bounds),
      f24: buildCalibratedBandField("2.4g", list, layout.walls, layout.rooms, [], undefined, undefined, bounds),
      any: list.length > 0,
    };
  }, [layout, pinsKey]);
  const coverage = useMemo(() => (layout && fields?.any ? computeRoomCoverage(layout.rooms, fields.f5, fields.f24) : []), [layout, fields]);

  const store = async (nextLayout: FloorplanLayoutConfig | null, nextPins: ApCoordsMap, done: string) => {
    if (!loaded) {
      setError(tr("还没有读到路由器里已保存的户型图，请刷新页面后再试"));
      return false;
    }
    try {
      await saveFloorplan({ layout: nextLayout, pins: nextPins });
      setError("");
      setNotice(done);
      return true;
    } catch (err) {
      setError(reason(err));
      return false;
    }
  };

  const importFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const res = await parseFloorplanLayoutFile(file);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (await store(res.layout, {}, tr("户型图已保存到路由器"))) {
      setLayout(res.layout);
      setPins({});
    }
  };

  const remove = async () => {
    setConfirmRemove(false);
    if (await store(null, {}, "")) {
      setLayout(null);
      setPins({});
    }
  };

  const pick = () => fileInputRef.current?.click();
  const input = <input ref={fileInputRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => void importFile(e)} />;

  if (!layout || !metrics || !fields) {
    return (
      <div className="min-h-0 flex-1 px-4 pt-2 pb-4 md:overflow-y-auto md:p-[var(--u5-gutter)]">
        {input}
        {tabs}
        <EmptyState loading={loading} error={error} onImport={pick} />
      </div>
    );
  }

  const defaults = computeDefaultPinsForLayout(apNodes, layout);
  const moved = apNodes.some((ap) => {
    const a = resolvedPins[ap.id];
    const b = defaults[ap.id];
    return Boolean(a && b && (a.x !== b.x || a.y !== b.y));
  });

  return (
    <div className="min-h-0 flex-1 px-4 pt-2 pb-4 md:overflow-y-auto md:p-[var(--u5-gutter)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {input}
      {tabs}
      <ConfirmDialog
        open={confirmRemove}
        title={tr("删除户型图？")}
        description={tr("路由器里保存的户型图和子路由位置会一起删除。")}
        confirmLabel={tr("删除")}
        danger
        onCancel={() => setConfirmRemove(false)}
        onConfirm={() => void remove()}
      />
      <div className="mx-auto max-w-[1440px] space-y-3">
        <FloorplanControls
          heatBand={heatBand}
          onHeatBandChange={setHeatBand}
          isMoved={moved}
          onResetPins={() => void store(layout, {}, tr("位置已复位")).then((ok) => ok && setPins({}))}
          onImportLayoutClick={pick}
          onRemoveLayout={() => setConfirmRemove(true)}
        />
        {error && <div role="alert" className="ui-panel px-4 py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-bad)]">{error}</div>}
        <div className="grid gap-4 lg:grid-cols-12">
          <FloorplanSvgCanvas
            layout={layout}
            metrics={metrics}
            ports={ports}
            apNodes={apNodes}
            primaryApId={apNodes[0]?.id}
            pins={resolvedPins}
            heatBand={heatBand}
            field5g={fields.f5}
            field24g={fields.f24}
            savedNotice={notice}
            footer={<FloorplanLegend />}
            onPinsChange={setPins}
            onPinsCommit={(next) => void store(layout, next, tr("位置已保存"))}
          />
          <div className="space-y-4 lg:col-span-5">
            <FloorplanCoverageMatrix roomCoverage={coverage} apNodes={apNodes} />
            <section className="ui-panel overflow-hidden">
              <h3 className="px-4 py-3 text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)] ui-hairline-b">{tr("子路由")}</h3>
              <div className="divide-y divide-[var(--u5-hairline)]">
                {apNodes.map((ap) => (
                  <div key={ap.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[length:var(--u5-fs-sm)]">
                    <span className="flex min-w-0 items-center gap-2 text-[var(--u5-ink)]">
                      <StatusPulseDot tone={ap.online ? "green" : "muted"} size="xs" />
                      <span className="truncate">{ap.name}</span>
                    </span>
                    <span className="shrink-0 text-[var(--u5-ink-3)]">
                      {ap.online ? tr("{0} 台在线", clients.filter((c) => c.online && c.uplinkNodeId === ap.id).length) : tr("离线")}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
