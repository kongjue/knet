import { OverviewThroughputPanel, OverviewWanSection, type OverviewChartSeries, type OverviewWanSidebarProps } from "./OverviewWanSection";
import { OverviewClientsSection, type OverviewClientsSectionProps } from "./OverviewClientsSection";
import type { OverviewActivityMode } from "./OverviewData";

export type OverviewDesktopProps = Omit<OverviewWanSidebarProps, "onlineCount"> &
  OverviewClientsSectionProps & {
    chartSeries: OverviewChartSeries;
    activityMode: OverviewActivityMode;
    onActivityModeChange: (mode: OverviewActivityMode) => void;
    todayGb: number;
  };

export function OverviewDesktop(props: OverviewDesktopProps) {
  return (
    <div className="grid min-h-0 flex-1 overflow-hidden grid-cols-[308px_minmax(0,1fr)] xl:grid-cols-[328px_minmax(0,1fr)] bg-[var(--u5-canvas)]">
      <OverviewWanSection {...props} onlineCount={props.onlineClients.length} />
      <div className="u5-pane-scroll flex min-h-0 min-w-0 flex-col justify-start gap-7 bg-[var(--u5-canvas)] px-7 py-5">
        <OverviewThroughputPanel
          snap={props.snap}
          chartSeries={props.chartSeries}
          activityMode={props.activityMode}
          onActivityModeChange={props.onActivityModeChange}
          todayGb={props.todayGb}
        />
        <OverviewClientsSection {...props} />
      </div>
    </div>
  );
}
