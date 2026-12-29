import { memo, useState, type ReactNode } from "react";
import { localeTag, tr } from "../../i18n";
import { fmtBytes, fmtCount } from "../../lib/format";
import { world } from "./trafficMap";
import { safe } from "./api";

// Words in node names that tell the exit region. Region codes and flag emoji are tried too.
const hints: Record<string, string> = {
  HK: "香港|港|hong ?kong",
  MO: "澳门|maca[ou]",
  TW: "台湾|台北|taiwan|taipei",
  JP: "日本|东京|大阪|japan|tokyo|osaka",
  SG: "新加坡|狮城|singapore",
  US: "美国|硅谷|洛杉矶|圣何塞|西雅图|纽约|芝加哥|达拉斯|united states|america|\\busa\\b|los angeles|san jose|silicon|seattle|new york|chicago|dallas",
  KR: "韩国|首尔|korea|seoul",
  GB: "英国|伦敦|united kingdom|britain|london|\\buk\\b",
  DE: "德国|法兰克福|germany|frankfurt",
  FR: "法国|巴黎|france|paris",
  NL: "荷兰|阿姆斯特丹|netherlands|amsterdam",
  CA: "加拿大|多伦多|canada|toronto",
  AU: "澳大利亚|澳洲|悉尼|australia|sydney",
  IN: "印度|孟买|india|mumbai",
  RU: "俄罗斯|莫斯科|russia|moscow",
  MY: "马来西亚|吉隆坡|malaysia",
  TH: "泰国|曼谷|thailand|bangkok",
  VN: "越南|vietnam",
  PH: "菲律宾|philippines|manila",
  ID: "印尼|印度尼西亚|indonesia|jakarta",
  TR: "土耳其|turkey|türkiye|istanbul",
  AR: "阿根廷|argentina",
  BR: "巴西|brazil",
  AE: "阿联酋|迪拜|emirates|dubai",
  CN: "中国|大陆|china",
};
const FLAG = /([\u{1F1E6}-\u{1F1FF}]{2})/u;
const patterns = Object.entries(hints).map(
  ([code, words]) => [code, new RegExp(words + "|(?:^|[^a-z])" + code + "(?![a-z])", "i")] as const,
);

/** Region code guessed from the node name, "" when it says nothing. */
export function regionOf(name: string): string {
  const flag = FLAG.exec(name)?.[1];
  if (flag) return String.fromCharCode(...Array.from(flag, (c) => c.codePointAt(0)! - 0x1f1e6 + 65));
  // HK first: "香港" must not be read as "港" of another place, and "美国" must win over "中国".
  return patterns.find(([, re]) => re.test(name))?.[0] ?? "";
}

const shortNames: Record<string, string> = { HK: tr("香港"), MO: tr("澳门"), TW: tr("台湾") };
let displayNames: Intl.DisplayNames | undefined;
export function regionLabel(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  displayNames ??= new Intl.DisplayNames(localeTag(), { type: "region" });
  return shortNames[code] ?? displayNames.of(code) ?? code;
}

/** A node name with its region code in front, as the original console shows it. */
export function NodeName({ name, className = "" }: { name: string; className?: string }) {
  const code = /^(DIRECT|REJECT|PASS)/i.test(name) ? "" : regionOf(name);
  const text = safe(name).replace(/^\s*[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, "");
  return (
    <span className={`inline-flex min-w-0 items-baseline gap-1 ${className}`} title={safe(name)}>
      {code && <span className="px-code">{code}</span>}
      <span className="truncate">{text}</span>
    </span>
  );
}

export interface RegionRow {
  code: string; // "" for nodes whose names tell no region
  bytes: number;
  n: number;
}

// Placed in eastern China at whole-degree precision; nothing about the real address.
const home = [406, 150];
const land = Object.values(world)
  .map(([, , d]) => d)
  .join("");
const BaseMap = memo(function BaseMap() {
  return <path d={land} fill="var(--u5-hairline)" stroke="var(--u5-surface)" strokeWidth="1" />;
});

function routeCount(bytes: number, peak: number) {
  return bytes > 0 && peak > 0 ? Math.min(5, Math.ceil(5 * Math.sqrt(bytes / peak))) : 0;
}

function Route({ row, peak }: { row: RegionRow; peak: number }) {
  const [x, y] = world[row.code],
    [hx, hy] = home;
  const dx = x - hx,
    dy = y - hy,
    dist = Math.max(1, Math.hypot(dx, dy));
  const lift = Math.min(175, 36 + dist * 0.27);
  const count = routeCount(row.bytes, peak);
  return (
    <g>
      <title>{tr("{0} / 代理 {1}", regionLabel(row.code), fmtBytes(row.bytes))}</title>
      {Array.from({ length: count }, (_, i) => {
        const offset = lift + (i - (count - 1) / 2) * 12;
        const cx = (x + hx) / 2 + ((dx < 0 ? -dy : dy) / dist) * offset;
        const cy = (y + hy) / 2 - (Math.abs(dx) / dist) * offset;
        return (
          <path
            key={i}
            d={`M${hx} ${hy} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x} ${y}`}
            fill="none"
            stroke="var(--u5-blue)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
            opacity=".8"
          />
        );
      })}
      <circle cx={x} cy={y} r="6" stroke="var(--u5-surface)" strokeWidth="2.5" fill="var(--u5-blue)" />
    </g>
  );
}

/** Exit regions of the traffic that went through the plugin. Direct traffic gets a row, not a place. */
export function ExitRegions({
  rows,
  direct,
  total,
  headerAction,
  subHeader,
  busy = false,
}: {
  rows: RegionRow[]; // by bytes
  direct: RegionRow;
  total: number;
  headerAction?: ReactNode;
  subHeader?: ReactNode;
  busy?: boolean;
}) {
  const [hover, setHover] = useState("");
  const [selected, setSelected] = useState("");
  const [showAll, setShowAll] = useState(false);
  const placed = rows.filter((r) => r.code && world[r.code]);
  const peak = placed[0]?.bytes ?? 0;
  const table = [...rows, ...(direct.bytes || direct.n ? [{ ...direct, code: "DIRECT" }] : [])].sort(
    (a, b) => b.bytes - a.bytes,
  );
  const visible = showAll ? table : table.slice(0, 8);
  const active = hover || selected;
  const share = (b: number) => (total > 0 ? (b / total) * 100 : 0);
  return (
    <section className="@container min-w-0" aria-label={tr("出口地区")}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
            {tr("出口地区")}{" "}
            <span className="u5-mono text-[length:var(--u5-fs-sm)] font-normal text-[var(--u5-ink-3)]">{placed.length}</span>
          </h2>
          <div className="flex items-center gap-2.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)]">
            <span className="inline-flex items-center gap-1">
              <i className="h-0.5 w-3 rounded-full bg-[var(--u5-blue)]" />
              {tr("代理")}
            </span>
            <span className="text-[var(--u5-ink-3)]">{tr("按出口节点名称估算")}</span>
          </div>
        </div>
        {headerAction && <div className="flex shrink-0 items-center">{headerAction}</div>}
      </header>

      {subHeader && <div className="mt-2.5 flex flex-col gap-2.5">{subHeader}</div>}

      <div
        aria-busy={busy}
        className="u5-swap mt-2.5 grid min-w-0 grid-cols-1 items-center gap-x-6 gap-y-3 @[740px]:grid-cols-[minmax(0,1.22fr)_minmax(340px,1fr)]"
      >
        <svg
          className="mx-auto block w-full max-w-[740px] self-center overflow-hidden"
          viewBox="0 0 1000 402"
          role="img"
          aria-label={tr("从家庭网关到各出口地区，线越多流量越大")}
        >
          <BaseMap />
          {placed.map((r) => (
            <path
              key={r.code}
              d={world[r.code][2]}
              fill="var(--u5-blue)"
              opacity={active && r.code !== active ? 0.06 : 0.13 + 0.33 * Math.sqrt(r.bytes / (peak || 1))}
            />
          ))}
          {placed.map((r) => (
            <g key={r.code} opacity={active && active !== r.code ? 0.1 : 1}>
              <Route row={r} peak={peak} />
            </g>
          ))}
          <g transform={`translate(${home.join(" ")})`} fill="var(--u5-ink)">
            <title>{tr("家庭网关")}</title>
            <circle r="20" opacity=".12" />
            <circle r="12" stroke="var(--u5-surface)" strokeWidth="3" />
            <path d="M-6 0 0-6 6 0V5H2V1H-2V5H-6Z" fill="var(--u5-surface)" />
          </g>
        </svg>

        {visible.length ? (
          <div className="min-w-0 self-start">
            <table className="u5-mono w-full table-fixed text-right text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)] @[360px]:text-[length:var(--u5-fs-sm)]">
              <colgroup>
                <col className="w-[34%]" />
                <col className="w-[22%]" />
                <col className="w-[28%]" />
                <col className="w-[16%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-[var(--u5-hairline)] text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)] [&>th]:py-1.5 [&>th]:font-medium">
                  <th className="text-left">{tr("出口地区")}</th>
                  <th>{tr("流量")}</th>
                  <th>{tr("占比")}</th>
                  <th>{tr("连接")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--u5-hairline)]">
                {visible.map((r) => {
                  const isDirect = r.code === "DIRECT";
                  const key = r.code || "?";
                  const on = selected === key;
                  const pct = share(r.bytes);
                  const color = isDirect ? "var(--u5-ok)" : r.code ? "var(--u5-blue)" : "var(--u5-ink-3)";
                  return (
                    <tr
                      key={key}
                      className={`whitespace-nowrap transition-colors [&>*]:py-1.5 ${on ? "bg-[var(--u5-selected)]" : "hover:bg-[var(--u5-hover)]"}`}
                      onPointerEnter={(e) => e.pointerType === "mouse" && setHover(key)}
                      onPointerLeave={(e) => e.pointerType === "mouse" && setHover("")}
                    >
                      <th scope="row" className="text-left font-normal">
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => setSelected(on ? "" : key)}
                          className={`flex w-full items-center gap-1.5 text-left leading-[18px] ${on ? "text-[var(--u5-blue)]" : "text-[var(--u5-ink)]"}`}
                        >
                          {isDirect ? (
                            <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--u5-ok)]" aria-hidden="true" />
                          ) : r.code ? (
                            <span className="px-code">{r.code}</span>
                          ) : (
                            <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--u5-ink-3)]" aria-hidden="true" />
                          )}
                          <span className="truncate font-sans">
                            {isDirect ? tr("直连") : r.code ? regionLabel(r.code) : tr("未识别")}
                          </span>
                        </button>
                      </th>
                      <td style={{ color }}>{fmtBytes(r.bytes)}</td>
                      <td className="pl-2">
                        <div className="flex flex-col items-end gap-1">
                          <span className="text-[length:var(--u5-fs-xs)] leading-none text-[var(--u5-ink-2)]">
                            {pct <= 0 ? "0%" : pct >= 0.1 ? `${pct.toFixed(1)}%` : "<0.1%"}
                          </span>
                          <div className="h-[4px] w-full overflow-hidden rounded-full bg-[var(--u5-subtle)]">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${Math.min(100, pct)}%`, minWidth: r.bytes > 0 ? 2 : undefined, background: color }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="truncate text-[var(--u5-ink-2)]" title={r.n.toLocaleString()}>
                        {fmtCount(r.n)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-8 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("暂无经过插件的流量")}</div>
        )}
      </div>

      {table.length > 8 && (
        <div className="mt-2 flex items-center justify-end border-t border-[var(--u5-hairline)] pt-2">
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline"
          >
            {showAll ? tr("收起部分地区") : tr("展开全部 {0} 个地区", table.length)}
          </button>
        </div>
      )}
    </section>
  );
}
