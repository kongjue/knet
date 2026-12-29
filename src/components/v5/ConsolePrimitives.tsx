/** Thin barrel re-exporting all V5 UI primitives so existing callers remain unchanged. */
export {
  Seg,
  CapsuleSeg,
  OutlineSeg,
  type SegOption,
  type SegProps,
} from "./primitives/SegControl";

export {
  ProbeVendorLogo,
  rateSpanLabel,
  DualAreaChart,
  InlineSparkline,
  SignalBars,
  WifiSignalRuler,
} from "./primitives/Charts";

export {
  CenteredModal,
  ModalHeader,
  ConfirmDialog,
} from "./primitives/ModalPrimitives";

export { KNetMark } from "./KNetMark";

export {
  ConsoleSlider,
  ConsoleCheckbox,
  ConsoleSelect,
  MobileGlassHeader,
} from "./primitives/FormPrimitives";

export { fmtMbps, fmtCompactRate, fmtGb, fmtUptimeZh } from "../../lib/format";
