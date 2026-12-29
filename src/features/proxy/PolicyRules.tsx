import { useEffect, useRef, useState, type ReactNode } from "react";
import { tr } from "../../i18n";
import { errText, zte } from "../../engine/zteApi";
import { IconPlus, IconX } from "../../components/v5/KubaiIcons";
import { ConfirmDialog } from "../../components/v5/ConsolePrimitives";
import { bytes, post, proxyApiBase, safe, type Stats, type Status } from "./api";
import type { ProxyTabProps } from "./shared";
import { RuleSetsRow } from "./RuleSets";
import { NodeName, cleanPolicyGroupName, isDirectTarget, ruleLabel } from "./PolicyGroupIcon";

/** RuleConfig of plugins/zteclash/src/config.rs; rules/save takes the whole of it. */
export interface RulesConfig {
  preset: string;
  app_groups?: Record<string, string>;
  extra_proxy: string[];
  extra_direct: string[];
  [key: string]: unknown;
}

export const PRESETS: Record<string, [string, string]> = {
  community: [tr("仅代理列表"), tr("只代理内置列表中的域名，其余直连")],
  bypass_cn: [tr("绕过大陆"), tr("大陆域名直连，其余域名走代理")],
  global: [tr("关闭绕过"), tr("域名默认走代理，仍遵循自定义规则")],
  custom: [tr("自定义"), tr("按自定义规则分流，未命中时直连")],
};


/** The full GET status; the console view lacks these. */
export interface FullStatus {
  version?: string;
  default_group?: string;
  rules: RulesConfig;
}

/**
 * rules/save takes the whole RuleConfig. Read it fresh, apply only this change, save,
 * then read it back so the caller can check what the plugin kept.
 */
export async function saveRules(change: (latest: RulesConfig) => RulesConfig): Promise<FullStatus> {
  const apiBase = proxyApiBase();
  const latest = (await zte<FullStatus>(apiBase + "status")).rules;
  // Without the whole RuleConfig a save would wipe custom rules and providers.
  if (!latest || !Array.isArray(latest.custom_rules) || !Array.isArray(latest.providers))
    throw new Error(tr("插件没有返回完整规则，为免丢失其他规则，未保存"));
  await post("rules/save", change({ ...latest, app_groups: { ...(latest.app_groups ?? {}) } }));
  return zte<FullStatus>(apiBase + "status");
}

/* ---------- Rules ---------- */

interface CheckResult {
  rule: string;
  outbound?: string;
  chain?: string[];
  is_proxy?: boolean;
  dns?: { ips: string[]; fake: boolean; ms: number; error: string } | null;
}

export function RulesCard({ status, stats, devices, full }: { status: Status; stats: Stats | null; devices: number; full: FullData }) {
  const [target, setTarget] = useState("");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [checkError, setCheckError] = useState("");
  const checkSeq = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      checkSeq.current++;
    };
  }, []);
  const preset = PRESETS[status.rules.preset];

  async function check() {
    const raw = target.trim().replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "");
    if (!raw || checking) return;
    const m = raw.match(/^(\[[^\]]+\]|[^:]+):(\d+)$/);
    const host = (m ? m[1] : raw).replace(/^\[|\]$/g, "");
    const port = m ? Number(m[2]) : 443;
    const isIp = /^[\d.]+$/.test(host) || host.includes(":");
    const mine = ++checkSeq.current;
    setChecking(true);
    setResult(null);
    setCheckError("");
    try {
      const [rule, dns] = await Promise.all([
        post<CheckResult>("rules/check", { target: host, port }),
        isIp
          ? Promise.resolve(null)
          : post<{ upstream_ips?: string[]; will_fake_ip?: boolean; ms?: number; upstream_error?: string }>("diag/dns", {
              domain: host,
            }).catch(() => null),
      ]);
      if (!mountedRef.current || mine !== checkSeq.current) return;
      setResult({
        ...rule,
        dns: dns && { ips: dns.upstream_ips ?? [], fake: !!dns.will_fake_ip, ms: dns.ms ?? 0, error: dns.upstream_error ?? "" },
      });
    } catch (err) {
      if (!mountedRef.current || mine !== checkSeq.current) return;
      setCheckError(errText(err) || tr("检测失败"));
    } finally {
      if (mountedRef.current && mine === checkSeq.current) setChecking(false);
    }
  }

  const hits = (stats?.rules ?? []).slice(0, 8);
  const goesProxy = result && (result.is_proxy ?? !isDirectTarget(result.outbound ?? ""));
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <span className="u5-sec-title">{tr("规则")}</span>
      <div className="flex flex-col divide-y divide-[var(--u5-hairline)] overflow-hidden rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)]">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <span className="shrink-0 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{tr("分流预设")}</span>
          <div className="min-w-0 text-right">
            <div className="text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{preset?.[0] ?? status.rules.preset}</div>
            {preset && <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{preset[1]}</div>}
          </div>
        </div>

        <RuleSetsRow />

        <div className="flex flex-col gap-2.5 px-4 py-3">
          <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">{tr("这个域名会走哪里")}</span>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void check();
            }}
          >
            <input
              className="u5-input min-w-0 flex-1"
              value={target}
              onChange={(e) => {
                checkSeq.current++;
                setChecking(false);
                setTarget(e.target.value);
                setResult(null);
                setCheckError("");
              }}
              placeholder={tr("例如 github.com")}
              aria-label={tr("要检测的域名")}
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="u5-btn u5-btn-secondary shrink-0" disabled={!target.trim() || checking}>
              {checking ? tr("检测中…") : tr("检测")}
            </button>
          </form>
          {checkError && <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-bad)]">{checkError}</span>}
          {result && (
            <div className="u5-tile-soft flex flex-col gap-1.5 p-3 text-[length:var(--u5-fs-sm)]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--u5-ink-3)]">{tr("出口")}</span>
                <span
                  className={`u5-badge min-w-0 ${goesProxy ? "bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]" : "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]"}`}
                >
                  {result.outbound && !isDirectTarget(result.outbound) ? <NodeName name={result.outbound} /> : tr("直连")}
                </span>
              </div>
              <div className="flex items-start justify-between gap-2">
                <span className="shrink-0 text-[var(--u5-ink-3)]">{tr("命中规则")}</span>
                <span className="min-w-0 text-right [overflow-wrap:anywhere] text-[var(--u5-ink)]">{ruleLabel(result.rule || "MATCH")}</span>
              </div>
              {!!result.chain?.length && (
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-[var(--u5-ink-3)]">{tr("链路")}</span>
                  <span className="u5-mono min-w-0 text-right [overflow-wrap:anywhere] text-[var(--u5-ink-2)]">
                    {result.chain.map((s) => cleanPolicyGroupName(s)).join(" → ")}
                  </span>
                </div>
              )}
              {result.dns && (
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-[var(--u5-ink-3)]">{tr("解析")}</span>
                  <span className="u5-mono min-w-0 text-right [overflow-wrap:anywhere] text-[var(--u5-ink-2)]">
                    {result.dns.error
                      ? tr("失败")
                      : (result.dns.ips.slice(0, 3).join(", ") || tr("无结果")) + ` · ${result.dns.ms} ms`}
                    {result.dns.fake && ` · Fake-IP`}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        <ExtraDomains devices={devices} full={full} />

        <div className="flex flex-col gap-1 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">{tr("规则命中")}</span>
            <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("近 24h 经过代理插件的流量")}</span>
          </div>
          {!stats ? (
            <span className="py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">—</span>
          ) : hits.length === 0 ? (
            <span className="py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("暂无记录")}</span>
          ) : (
            <table className="u5-table w-full table-fixed">
              <tbody>
                {hits.map((r) => (
                  <tr key={r.name}>
                    <td className="truncate !pl-0 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink)]" title={safe(r.name)}>
                      {ruleLabel(r.name)}
                    </td>
                    <td className="u5-mono w-[72px] text-right text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      {tr("{0} 次", r.n.toLocaleString())}
                    </td>
                    <td className="u5-mono w-[80px] !pr-0 text-right text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
                      {bytes(r.up + r.down)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </section>
  );
}

/** extra_proxy / extra_direct. Saved through rules/save with the rest of the rules untouched. */
export interface FullData {
  data: FullStatus | null;
  error: string;
  put: (next: FullStatus) => void;
  retry?: () => void;
}

function ExtraDomains({ devices, full }: { devices: number; full: FullData }) {
  const saved = full.data?.rules;
  const [draft, setDraft] = useState<{ extra_proxy: string[]; extra_direct: string[] } | null>(null);
  const [input, setInput] = useState({ extra_proxy: "", extra_direct: "" });
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  if (!saved)
    return (
      <div className="px-4 py-3 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
        {full.error ? (
          <>
            {tr("读不到自定义域名：{0}", full.error)}{" "}
            {full.retry && (
              <button type="button" className="text-[var(--u5-blue)] underline" onClick={full.retry}>
                {tr("重试")}
              </button>
            )}
          </>
        ) : (
          tr("读取自定义域名…")
        )}
      </div>
    );

  const cur = draft ?? { extra_proxy: saved.extra_proxy ?? [], extra_direct: saved.extra_direct ?? [] };
  const dirty = (["extra_proxy", "extra_direct"] as const).some(
    (k) => cur[k].join("\n") !== (saved[k] ?? []).join("\n"),
  );
  const add = (k: "extra_proxy" | "extra_direct") => {
    const items = input[k]
      .split(/[\s,，]+/)
      .map((s) => s.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/\/.*$/, ""))
      .filter(Boolean);
    if (!items.length) return;
    setDraft((d) => {
      const baseDraft = d ?? { extra_proxy: saved.extra_proxy ?? [], extra_direct: saved.extra_direct ?? [] };
      return { ...baseDraft, [k]: [...new Set([...baseDraft[k], ...items])] };
    });
    setInput((i) => ({ ...i, [k]: "" }));
  };

  async function save() {
    if (busyRef.current || !draft || !saved) return;
    busyRef.current = true;
    setBusy(true);
    setMessage(null);
    try {
      // Apply only what changed here on top of the rules as they are now.
      const back = await saveRules((latest) => {
        const next: RulesConfig = { ...latest };
        for (const k of ["extra_proxy", "extra_direct"] as const) {
          const before = saved[k] ?? [];
          const added = draft[k].filter((d) => !before.includes(d));
          const removed = before.filter((d) => !draft[k].includes(d));
          next[k] = [...new Set([...(latest[k] ?? []).filter((d) => !removed.includes(d)), ...added])];
        }
        return next;
      });
      full.put(back);
      if (!mountedRef.current) return;
      setDraft(null);
      setMessage({ ok: true, text: tr("已保存") });
    } catch (err) {
      if (mountedRef.current) setMessage({ ok: false, text: tr("保存失败：{0}", errText(err)) });
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
        setConfirm(false);
      }
    }
  }

  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      {(
        [
          ["extra_proxy", tr("强制代理"), "bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]"],
          ["extra_direct", tr("强制直连"), "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]"],
        ] as const
      ).map(([k, label, tone]) => (
        <div key={k} className="flex flex-col gap-1.5">
          <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
            {label} <span className="u5-mono font-normal text-[var(--u5-ink-3)]">{cur[k].length}</span>
          </span>
          {cur[k].length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {cur[k].map((d) => (
                <span key={d} className={`u5-badge u5-mono inline-flex max-w-full items-center gap-1 ${tone}`}>
                  <span className="truncate" title={safe(d)}>{safe(d)}</span>
                  <button
                    type="button"
                    aria-label={tr("移除 {0}", d)}
                    className="shrink-0 opacity-70 hover:opacity-100"
                    onClick={() =>
                      setDraft((x) => {
                        const baseDraft = x ?? { extra_proxy: saved.extra_proxy ?? [], extra_direct: saved.extra_direct ?? [] };
                        return { ...baseDraft, [k]: baseDraft[k].filter((v) => v !== d) };
                      })
                    }
                  >
                    <IconX size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add(k);
            }}
          >
            <input
              className="u5-input min-w-0 flex-1"
              value={input[k]}
              onChange={(e) => setInput((i) => ({ ...i, [k]: e.target.value }))}
              placeholder={tr("添加域名，如 example.com")}
              aria-label={tr("添加{0}域名", label)}
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="u5-btn u5-btn-secondary u5-btn-icon shrink-0" aria-label={tr("添加")} disabled={!input[k].trim()}>
              <IconPlus size={14} />
            </button>
          </form>
        </div>
      ))}
      {message && (
        <span role={message.ok ? "status" : "alert"} className={`text-[length:var(--u5-fs-sm)] ${message.ok ? "text-[var(--u5-ok)]" : "text-[var(--u5-bad)]"}`}>{message.text}</span>
      )}
      {dirty && (
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="u5-btn u5-btn-secondary"
            disabled={busy}
            onClick={() => setDraft(null)}
          >
            {tr("还原")}
          </button>
          <button type="button" className="u5-btn u5-btn-primary" disabled={busy} onClick={() => setConfirm(true)}>
            {tr("保存")}
          </button>
        </div>
      )}
      <ConfirmDialog
        open={confirm}
        busy={busy}
        title={tr("保存自定义域名？")}
        confirmLabel={tr("保存")}
        onCancel={() => {
          if (!busy) setConfirm(false);
        }}
        onConfirm={() => void save()}
      >
        <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          {devices < 0
            ? tr("局域网里的所有设备都会按新规则分流。")
            : devices
              ? tr("接管名单里的 {0} 台设备会按新规则分流，其他设备不受影响。", devices)
              : tr("目前没有设备经过代理插件，保存后暂不影响任何设备。")}
        </p>
      </ConfirmDialog>
    </div>
  );
}

/* ---------- DNS ---------- */

export function DnsCard({ status, metrics }: { status: Status; metrics: ProxyTabProps["metrics"] }) {
  const rows: [string, ReactNode][] = [
    [tr("上游"), <span className="u5-mono">{safe(status.upstream_dns)}</span>],
    [tr("Fake-IP"), status.dns.fake_ip ? tr("开启") : tr("关闭")],
    [tr("IPv6 过滤"), status.dns.filter_ipv6 ? tr("开启") : tr("关闭")],
  ];
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <span className="u5-sec-title">DNS</span>
      <div className="overflow-hidden rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)]">
        <div className="divide-y divide-[var(--u5-hairline)]">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[length:var(--u5-fs-sm)]">
              <span className="text-[var(--u5-ink-2)]">{k}</span>
              <span className="min-w-0 truncate font-medium text-[var(--u5-ink)]">{v}</span>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-3 border-t border-[var(--u5-hairline)]">
          {(
            [
              [tr("代理解析"), metrics?.dns_proxy, "text-[var(--u5-blue)]"],
              [tr("直连解析"), metrics?.dns_direct, "text-[var(--u5-ok)]"],
              [tr("失败"), metrics?.dns_failures, metrics?.dns_failures ? "text-[var(--u5-bad)]" : "text-[var(--u5-ink)]"],
            ] as const
          ).map(([label, n, tone], i) => (
            <div key={label} className={`flex flex-col items-center gap-0.5 py-2.5 ${i ? "border-l border-[var(--u5-hairline)]" : ""}`}>
              <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{label}</span>
              <span className={`u5-mono text-[length:var(--u5-fs-md)] font-semibold ${tone}`}>{n == null ? "—" : n.toLocaleString()}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
