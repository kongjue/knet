import { PRODUCT_NAME } from "../../config/product";

const STEM_PATH = "M4.5 4.25A2.25 2.25 0 0 1 9 4.25V19.75A2.25 2.25 0 0 1 4.5 19.75Z";
const UPPER_PATH = "M10.6 7.82L15.76 2.66A2.25 2.25 0 1 1 18.94 5.84L10.6 14.18Z";
const LOWER_PATH = "M14.11 12.93L19.34 18.16A2.25 2.25 0 1 1 16.16 21.34L10.93 16.11Z";

/**
 * KNet Console brand mark (inline SVG).
 * Uses light/dark color palettes automatically via `.dark` class (or explicit `dark` prop),
 * with a `mono` variant inheriting `currentColor`.
 */
export function KNetMark({
  size = 24,
  variant = "color",
  dark,
  decorative = false,
  className = "",
}: {
  size?: number;
  variant?: "color" | "mono";
  dark?: boolean;
  decorative?: boolean;
  className?: string;
}) {
  const a11y = decorative
    ? { "aria-hidden": true as const }
    : { role: "img" as const, "aria-label": PRODUCT_NAME };

  if (variant === "mono") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
        className={`shrink-0 ${className}`.trim()}
        {...a11y}
      >
        <path d={STEM_PATH} />
        <path d={UPPER_PATH} />
        <path d={LOWER_PATH} />
      </svg>
    );
  }

  const explicit = typeof dark === "boolean";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`shrink-0 ${className}`.trim()}
      {...a11y}
    >
      <path
        d={STEM_PATH}
        fill={explicit ? (dark ? "#F1F5F9" : "#0F172A") : undefined}
        className={explicit ? undefined : "fill-[#0F172A] dark:fill-[#F1F5F9]"}
      />
      <path
        d={UPPER_PATH}
        fill={explicit ? (dark ? "#3B95FF" : "#006FFF") : undefined}
        className={explicit ? undefined : "fill-[#006FFF] dark:fill-[#3B95FF]"}
      />
      <path
        d={LOWER_PATH}
        fill={explicit ? (dark ? "#22D3EE" : "#0BB4D3") : undefined}
        className={explicit ? undefined : "fill-[#0BB4D3] dark:fill-[#22D3EE]"}
      />
    </svg>
  );
}
