import { tr } from "../../../i18n/index.ts";
import type { ApRadioNode } from "../../../types/network";
import type { CalibratedSignalSample } from "../../../engine/rfCalibration";
import { formatCompactApLabel, resolveApLabelById, rssiGrade, type RoomDef } from "./floorplanCalc";

const SIGNAL_STOPS = [
  { label: tr("极佳"), range: "≥-55" },
  { label: tr("良好"), range: "-65" },
  { label: tr("偏弱"), range: "-72" },
  { label: tr("临界"), range: "<-72" },
] as const;

export function FloorplanLegend() {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[var(--u5-hairline)] bg-[var(--u5-surface)] px-3.5 py-2.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)] sm:px-4"
      aria-label={tr("户型图图例与信号强度色阶")}
    >
      <div className="flex shrink-0 items-center gap-3 whitespace-nowrap">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3.5 rounded-[1px] bg-[var(--u5-ink)]" />
          <span>{tr("承重墙")}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3.5 rounded-[1px] bg-[var(--u5-ink-3)]" />
          <span>{tr("隔墙")}</span>
        </span>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <span
          aria-hidden="true"
          className="h-2 w-20 shrink-0 rounded-full sm:w-28"
          style={{ background: "linear-gradient(90deg, var(--u5-ok) 0%, var(--u5-warn) 58%, var(--u5-bad) 100%)" }}
        />
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 whitespace-nowrap">
          {SIGNAL_STOPS.map((stop) => (
            <span key={stop.label} className="inline-flex items-baseline gap-1">
              <span className="font-medium text-[var(--u5-ink-2)]">{stop.label}</span>
              <span className="u5-mono text-[var(--u5-ink-3)]">{stop.range}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface RoomCoverageItem {
  room: RoomDef;
  s5: CalibratedSignalSample;
  s24: CalibratedSignalSample;
}

export function FloorplanCoverageMatrix({
  roomCoverage,
  apNodes,
}: {
  roomCoverage: RoomCoverageItem[];
  apNodes?: ApRadioNode[];
}) {
  return (
    <section className="ui-panel overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 ui-hairline-b">
        <h3 className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("房间信号估算")}</h3>
        <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("按距离和墙体估算")}</span>
      </div>

      <div className="divide-y divide-[var(--u5-hairline)] md:hidden">
        {roomCoverage.map(({ room, s5, s24 }) => {
          const apLabel = resolveApLabelById(s5.bestAp, apNodes);
          return (
            <div key={room.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[length:var(--u5-fs-sm)]">
              <div className="min-w-0">
                <div className="flex min-w-0 items-baseline gap-1.5">
                  <span className="truncate font-semibold text-[var(--u5-ink)]">{room.name}</span>
                  {room.area && <span className="shrink-0 u5-mono text-[var(--u5-ink-3)]">{room.area}</span>} 
                </div>
                <div className="mt-0.5 text-[var(--u5-ink-3)]">
                  {apLabel} /{" "}
                  {s5.loadWalls > 0 ? tr("承重×{0}", s5.loadWalls) : s5.partWalls > 0 ? tr("隔墙×{0}", s5.partWalls) : tr("直达")}
                </div>
              </div>
              <div className="shrink-0 text-right u5-mono">
                <div className={`font-semibold ${rssiGrade(s5.rssiDbm).cls}`}>5G {s5.rssiDbm} dBm</div>
                <div className={rssiGrade(s24.rssiDbm).cls}>2.4G {s24.rssiDbm} dBm</div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left text-[length:var(--u5-fs-sm)] lg:max-xl:table-fixed">
          <thead>
            <tr className="ui-hairline-b text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-3)]">
              <th className="whitespace-nowrap px-4 py-2 font-medium lg:max-xl:w-[27%] lg:max-xl:px-2">{tr("房间")}</th>
              <th className="whitespace-nowrap px-3 py-2 font-medium lg:max-xl:px-2">{tr("优选 AP / 穿墙")}</th>
              <th className="whitespace-nowrap px-3 py-2 text-right font-medium lg:max-xl:w-[68px] lg:max-xl:px-1.5">5GHz</th>
              <th className="whitespace-nowrap px-4 py-2 text-right font-medium lg:max-xl:w-[70px] lg:max-xl:px-2">2.4GHz</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--u5-hairline)]">
            {roomCoverage.map(({ room, s5, s24 }) => {
              const apLabel = resolveApLabelById(s5.bestAp, apNodes);
              const bestApNode = apNodes?.find((a) => a.id === s5.bestAp);
              const shortApLabel = bestApNode ? formatCompactApLabel(bestApNode) : apLabel;
              const wallNote = s5.loadWalls > 0 ? tr("承重×{0}", s5.loadWalls) : s5.partWalls > 0 ? tr("隔墙×{0}", s5.partWalls) : tr("直达");
              return (
                <tr key={room.id} className="hover:bg-[var(--u5-hover)]">
                  <td className="px-4 py-2 font-medium text-[var(--u5-ink)] lg:max-xl:px-2">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 lg:max-xl:flex-col lg:max-xl:items-start lg:max-xl:gap-y-0">
                      <div className="flex min-w-0 max-w-full items-center gap-1">
                        <span className="truncate">{room.name}</span> 
                      </div>
                      {room.area && (
                        <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)] lg:max-xl:text-[length:var(--u5-fs-xs)]">
                          {room.area}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] lg:max-xl:px-2">
                    <div className="min-w-0">
                      <span className="whitespace-nowrap lg:max-xl:hidden">{apLabel}</span>
                      <span
                        className="hidden truncate font-medium text-[var(--u5-ink-2)] lg:max-xl:block"
                        title={apLabel}
                      >
                        {shortApLabel}
                      </span>
                      <span className="ml-1.5 whitespace-nowrap font-code text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)] lg:max-xl:ml-0 lg:max-xl:mt-0.5 lg:max-xl:block lg:max-xl:truncate">
                        {wallNote}
                      </span>
                    </div>
                  </td>
                  <td className={`whitespace-nowrap px-3 py-2 text-right u5-mono font-semibold lg:max-xl:px-1.5 ${rssiGrade(s5.rssiDbm).cls}`}>
                    {s5.rssiDbm} dBm
                  </td>
                  <td className={`whitespace-nowrap px-4 py-2 text-right u5-mono lg:max-xl:px-2 ${rssiGrade(s24.rssiDbm).cls}`}>
                    {s24.rssiDbm} dBm
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
