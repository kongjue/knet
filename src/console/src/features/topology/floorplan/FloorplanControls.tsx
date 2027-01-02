import { tr } from "../../../i18n/index.ts";
import { IconRotateCcw, IconTrash, IconUpload } from "../../../components/v5/KubaiIcons";
import { CapsuleSeg } from "../../../components/v5/ConsolePrimitives";
import type { HeatBand } from "./floorplanCalc";

export function FloorplanControls({
  heatBand,
  onHeatBandChange,
  isMoved,
  onResetPins,
  onImportLayoutClick,
  onRemoveLayout,
}: {
  heatBand: HeatBand;
  onHeatBandChange: (band: HeatBand) => void;
  isMoved: boolean;
  onResetPins: () => void;
  onImportLayoutClick: () => void;
  onRemoveLayout: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <CapsuleSeg<HeatBand>
        className="[&>button]:!px-3"
        value={heatBand}
        onChange={onHeatBandChange}
        options={[
          { id: "5g", label: "5G" },
          { id: "2.4g", label: "2.4G" },
          { id: "off", label: tr("平面") },
        ]}
      />
      <div className="flex shrink-0 items-center gap-1.5">
        {isMoved && (
          <button type="button" onClick={onResetPins} title={tr("复位子路由位置")} aria-label={tr("复位子路由位置")} className="u5-btn u5-btn-secondary u5-btn-icon">
            <IconRotateCcw size={13} />
          </button>
        )}
        <button type="button" onClick={onImportLayoutClick} title={tr("换一张户型图")} aria-label={tr("换一张户型图")} className="u5-btn u5-btn-secondary u5-btn-icon">
          <IconUpload size={13} />
        </button>
        <button type="button" onClick={onRemoveLayout} title={tr("删除户型图")} aria-label={tr("删除户型图")} className="u5-btn u5-btn-danger u5-btn-icon">
          <IconTrash size={13} />
        </button>
      </div>
    </div>
  );
}
