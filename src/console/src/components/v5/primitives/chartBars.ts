interface DualChartBar {
  x: number;
  down: number;
  up: number;
  measured: boolean;
  labelIndex: number;
}

export function buildDualChartBars(allDown: number[], allUp: number[], measuredW: number, stretch: boolean, live: boolean, exact = false) {
  // Live: one fixed-width bar per sample, the newest at the right edge.
  const room = live ? Math.max(12, Math.floor((measuredW + 1) / 3)) : Infinity;
  const cut = exact ? 0 : Math.max(0, Math.max(allDown.length, allUp.length) - room);
  const safeDown = allDown.slice(cut);
  const safeUp = allUp.slice(cut);
  const seriesLen = Math.max(safeDown.length, safeUp.length);
  const fill = (stretch || (exact && seriesLen >= room)) && seriesLen > 0;
  // Bars need 3 px each; exact mode keeps 1:1 slots for fixed-window histories so holes stay aligned.
  const slotCount = exact && fill ? seriesLen : fill ? Math.min(seriesLen, Math.max(12, Math.floor(measuredW / 3))) : Math.max(12, Math.floor((measuredW + 1) / 3));
  const pitch = fill ? measuredW / slotCount : 3;
  const barW = exact && fill && pitch < 3
    ? (pitch < 1.8 ? Math.min(1, pitch) : Math.round(pitch * 0.65 * 10) / 10)
    : fill ? Math.max(2, Math.min(10, Math.floor(pitch * 0.68))) : 2;
  // When compressing a history, reserve the newest point so a prior peak can't mask it.
  const boundary = (i: number) => {
    if (seriesLen <= slotCount) return i + seriesLen - slotCount;
    return i === slotCount ? seriesLen : Math.floor(i * (seriesLen - 1) / (slotCount - 1));
  };
  const bars: DualChartBar[] = Array.from({ length: slotCount }, (_, i) => {
    const start = boundary(i);
    const end = boundary(i + 1);
    let down = -1;
    let up = -1;
    for (let k = Math.max(0, start); k < end; k++) {
      down = Math.max(down, safeDown[k] ?? -1);
      up = Math.max(up, safeUp[k] ?? -1);
    }
    return { labelIndex: cut + Math.floor((start + end) / 2), x: fill ? Math.round((i + 0.5) * pitch * 10) / 10 : i * pitch + 1, down, up, measured: down >= 0 || up >= 0 };
  });
  return { pitch, barW, slotCount, bars };
}
