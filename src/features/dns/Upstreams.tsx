import { useState } from "react";
import { Button, ToggleSwitch } from "../../components/ui/Primitives";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { tr } from "../../i18n";
import { Banner, Empty, useAction } from "../zte/ui";
import { pct, request, safe, stamp } from "./api";
import { Dialog, Select, lines, muted, row } from "./shared";
import {
  asUpstream,
  checkAddress,
  protocol,
  type Health,
  type Measurement,
  type Preset,
  type Probe,
  type Upstream,
} from "./resolverModel";

const limit = 12;
function diagnosis(error?: string) {
  if (/timeout|deadline|超时/i.test(error || "")) return tr("等待响应超时");
  if (/cert|tls|x509/i.test(error || "")) return tr("证书或加密连接失败");
  if (/refused|拒绝/i.test(error || "")) return tr("服务器拒绝连接");
  if (/route|unreachable/i.test(error || "")) return tr("无法到达服务器");
  return tr("未能完成解析");
}

function HealthCell({ health: h, test, enabled }: { health?: Health; test?: Measurement; enabled: boolean }) {
  return (
    <div className="u5-mono text-[length:var(--u5-fs-sm)]">
      {!enabled ? (
        <span className={muted}>{tr("已停用")}</span>
      ) : h?.tripped ? (
        <span className="text-[var(--u5-warn)]">
          {tr("已熔断，暂时跳过")}
          {h.cooldown_until && " · " + stamp(h.cooldown_until)}
        </span>
      ) : h && h.queries > 0 ? (
        <span style={{ color: h.consecutive_fails ? "var(--u5-warn)" : "var(--u5-ok)" }}>
          {tr("成功率 {0}", pct(h.success_rate))}
          {h.ewma_ms > 0 && " · " + Math.round(h.ewma_ms) + " ms"}
        </span>
      ) : (
        <span className={muted}>{tr("还没有查询")}</span>
      )}
      {enabled && h && (h.tripped || h.consecutive_fails > 0) && (
        <div className={muted}>
          {diagnosis(h.last_error)} · {tr("连续失败 {0} 次", h.consecutive_fails)}
          {h.last_ok && " · " + tr("上次成功 {0}", stamp(h.last_ok))}
        </div>
      )}
      {test && (
        <div className={muted}>
          {tr("本次测速")} · {test.skipped ? tr("跳过") : test.ok ? test.rtt_ms + " ms" : diagnosis(test.error)}
        </div>
      )}
    </div>
  );
}

function EditServer({
  initial,
  list,
  save,
  close,
}: {
  initial?: Upstream;
  list: Upstream[];
  save: (u: Upstream) => void;
  close: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [address, setAddress] = useState(initial?.address ?? "");
  const [error, setError] = useState("");
  return (
    <Dialog title={initial ? tr("编辑上游") : tr("添加上游")} close={close}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const addr = address.trim();
          const invalid = checkAddress(addr);
          if (invalid) return setError(invalid);
          if (list.some((u) => u.id !== initial?.id && u.address === addr)) return setError(tr("此地址已在上游列表中。"));
          const id = initial?.address === addr ? initial.id : "user-" + Date.now().toString(36);
          save({
            id,
            name: name.trim() || safe(addr).slice(0, 48),
            address: addr,
            enabled: initial?.enabled ?? true,
            role: initial?.role ?? "domestic",
          });
          close();
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">{tr("名称")}</span>
          <input
            className="u5-input"
            placeholder={tr("可选")}
            value={name}
            maxLength={48}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">{tr("服务器地址")}</span>
          <input
            className="u5-input"
            required
            placeholder="https://dns.example.org/dns-query"
            value={address}
            spellCheck={false}
            onChange={(e) => setAddress(e.target.value)}
          />
        </label>
        <p className={muted}>{tr("支持 DoH、DoT 和明文 UDP。公网 UDP 只能使用 53 端口。")}</p>
        {error && <Banner tone="bad">{error}</Banner>}
        <Button type="submit" variant="primary">
          {tr("写入草稿")}
        </Button>
      </form>
    </Dialog>
  );
}

type Props = {
  wan: "wan1" | "wan2";
  list: Upstream[];
  change: (next: Upstream[]) => void;
  presets: Preset[];
  health: Health[];
  test?: Probe;
  measured: (result: Probe) => void;
  readOnly?: boolean;
  stock?: string;
};
export function Upstreams({ wan, list, change, presets, health, test, measured, readOnly, stock }: Props) {
  const compact = useCompactLayout();
  const [editor, setEditor] = useState<{ index: number; initial?: Upstream }>();
  const [picker, setPicker] = useState(false);
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const { run, busy, notice } = useAction();
  const hits = test?.results ?? [];
  const byAddress = new Map(hits.map((r) => [r.address, r]));
  const latency = (u: { address: string }) => {
    const hit = byAddress.get(u.address);
    if (hit?.ok) return hit.rtt_ms;
    return health.find((h) => h.address === u.address && h.ewma_ms > 0)?.ewma_ms ?? Infinity;
  };
  const candidates = [...list, ...presets]
    .filter((u, i, all) => u.address !== "stock" && all.findIndex((x) => x.address === u.address) === i)
    .slice(0, 64);
  const suggested = (ids?: string[] | null) =>
    (ids ?? []).flatMap((id) => {
      const match = hits.find((m) => (m.id === id || m.address === id) && m.ok && !m.skipped && !m.stock && m.id !== "stock");
      const item = match && candidates.find((c) => c.address === match.address);
      return item ? [asUpstream(item)] : [];
    });
  const best = suggested(test?.recommended_domestic);
  const udp = suggested(test?.recommended_domestic_udp);
  function probe() {
    void run(
      "probe",
      async () => {
        const response = await request<Probe>("dns/probe", "POST", { wan, upstreams: candidates.map(asUpstream) });
        measured(response);
      },
      tr("测速完成，当前设置未改变。"),
    );
  }
  function move(i: number, delta: number) {
    const next = list.slice();
    next.splice(i + delta, 0, ...next.splice(i, 1));
    change(next);
  }
  const shown = presets
    .filter(
      (p) =>
        (!filter || protocol(p.address) === filter) &&
        [p.name, p.address, p.provider, p.note, p.tags?.join(" ")].join(" ").toLowerCase().includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => latency(a) - latency(b));
  const stockHealth = health.find((h) => h.stock);
  return (
    <>
      <div className={readOnly ? row : compact ? "grid grid-cols-2 gap-2" : row}>
        <Button variant="primary" disabled={!!busy || !candidates.length} onClick={probe}>
          {busy ? tr("测速中…") : wan === "wan1" ? tr("一键测速") : tr("第二条线路测速")}
        </Button>
        {!readOnly && (
          <>
            <Button onClick={() => setPicker(true)}>{tr("选择预设")}</Button>
            <Button disabled={list.length >= limit} onClick={() => setEditor({ index: -1 })}>
              {tr("添加上游")}
            </Button>
            <Button
              disabled={list.length < 2 || !list.some((u) => isFinite(latency(u)))}
              onClick={() => change([...list].sort((a, b) => latency(a) - latency(b)))}
            >
              {tr("按延迟排序")}
            </Button>
            {!compact && (
              <span className={muted + " u5-mono"}>
                {list.length} / {limit}
              </span>
            )}
          </>
        )}
      </div>
      {notice}
      {test && (
        <>
          {!readOnly && (
            <div className={row}>
              {best.length ? (
                <>
                  <Button onClick={() => change(best)}>{tr("采用推荐")}</Button>
                  <span className="text-[length:var(--u5-fs-sm)]">{best.map((u) => safe(u.name)).join(" + ")}</span>
                </>
              ) : (
                <span className="text-[var(--u5-warn)]">{tr("本轮没有可推荐的上游。")}</span>
              )}
              {!!udp.length && <Button onClick={() => change(udp)}>{tr("采用最快 UDP")}</Button>}
              <span className={muted}>{tr("采用后替换这条线路的草稿列表，保存后生效。")}</span>
            </div>
          )}
          <details>
            <summary className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)]">
              {tr("测速详情 · {0} 台", hits.length)}
            </summary>
            <div className={lines + " mt-2 max-h-72 overflow-auto"}>
              {[...hits]
                .sort((a, b) => Number(b.ok) - Number(a.ok) || a.rtt_ms - b.rtt_ms)
                .map((r) => (
                  <div key={r.address} className="flex items-center justify-between gap-2 py-2 text-[length:var(--u5-fs-sm)]">
                    <span className="min-w-0 truncate">
                      {safe(r.name || r.address)} · {protocol(r.address)}
                    </span>
                    <span className="u5-mono shrink-0">
                      {r.skipped ? tr("跳过") : r.ok ? r.rtt_ms + " ms" : diagnosis(r.error)}
                      {r.cold_ms != null && " · " + tr("首次连接 {0} ms", r.cold_ms)}
                    </span>
                  </div>
                ))}
            </div>
          </details>
        </>
      )}
      {list.length ? (
        compact ? (
          <div className={lines}>
            {list.map((u, i) => {
              const title = `${i + 1}. ${safe(u.name)}`;
              const addr = `${protocol(u.address)} · ${u.address.split("?")[0]}`;
              return (
                <div key={u.id} className="flex flex-col gap-2 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="min-w-0 flex-1 truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]" title={title}>
                      {title}
                    </strong>
                    {!readOnly && (
                      <ToggleSwitch
                        ariaLabel={tr("启用 {0}", safe(u.name))}
                        checked={u.enabled}
                        onChange={() => change(list.map((v) => (v === u ? { ...v, enabled: !v.enabled } : v)))}
                      />
                    )}
                  </div>
                  <div className={muted + " u5-mono truncate"} title={addr}>
                    {addr}
                  </div>
                  <HealthCell
                    health={health.find((h) => h.address === u.address)}
                    enabled={u.enabled}
                    test={byAddress.get(u.address)}
                  />
                  {!readOnly && (
                    <div className="grid grid-cols-4 gap-1.5 pt-0.5">
                      <Button className="!px-1" disabled={!i} onClick={() => move(i, -1)}>
                        {tr("上移")}
                      </Button>
                      <Button className="!px-1" disabled={i === list.length - 1} onClick={() => move(i, 1)}>
                        {tr("下移")}
                      </Button>
                      <Button className="!px-1" onClick={() => setEditor({ index: i, initial: u })}>
                        {tr("编辑")}
                      </Button>
                      <Button className="!px-1" variant="danger" onClick={() => change(list.filter((v) => v !== u))}>
                        {tr("删除")}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <table className="dns-table">
              <thead>
                <tr>
                  <th>{tr("上游服务器")}</th>
                  <th className={readOnly ? "w-[35%]" : "w-[30%]"}>{tr("运行状况")}</th>
                  {!readOnly && <th className="w-[260px]">{tr("顺序与操作")}</th>}
                </tr>
              </thead>
              <tbody>
                {list.map((u, i) => {
                  const title = `${i + 1}. ${safe(u.name)}`;
                  const addr = `${protocol(u.address)} · ${u.address.split("?")[0]}`;
                  return (
                    <tr key={u.id}>
                      <td className="min-w-0">
                        <strong className="block truncate font-medium text-[var(--u5-ink)]" title={title}>
                          {title}
                        </strong>
                        <div className={muted + " u5-mono truncate"} title={addr}>
                          {addr}
                        </div>
                      </td>
                      <td>
                        <HealthCell
                          health={health.find((h) => h.address === u.address)}
                          enabled={u.enabled}
                          test={byAddress.get(u.address)}
                        />
                      </td>
                      {!readOnly && (
                        <td>
                          <div className={row}>
                            <ToggleSwitch
                              ariaLabel={tr("启用 {0}", safe(u.name))}
                              checked={u.enabled}
                              onChange={() => change(list.map((v) => (v === u ? { ...v, enabled: !v.enabled } : v)))}
                            />
                            <Button disabled={!i} onClick={() => move(i, -1)}>
                              {tr("上移")}
                            </Button>
                            <Button disabled={i === list.length - 1} onClick={() => move(i, 1)}>
                              {tr("下移")}
                            </Button>
                            <Button onClick={() => setEditor({ index: i, initial: u })}>{tr("编辑")}</Button>
                            <Button variant="danger" onClick={() => change(list.filter((v) => v !== u))}>
                              {tr("删除")}
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <Empty>{tr("还没有自选上游，可从预设添加或先测速。")}</Empty>
      )}
      {stock && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          <span className="u5-mono truncate">
            {tr("运营商 DNS")} · {stock}
          </span>
          {stockHealth && <HealthCell health={stockHealth} test={byAddress.get(stockHealth.address)} enabled />}
        </div>
      )}
      {editor != null && (
        <EditServer
          initial={editor.initial}
          list={list}
          close={() => setEditor(undefined)}
          save={(u) => change(editor.index < 0 ? [...list, u] : list.map((v, i) => (i === editor.index ? u : v)))}
        />
      )}
      {picker && (
        <Dialog title={tr("选择预设")} close={() => setPicker(false)} wide>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
            <input
              className="u5-input col-span-2 sm:flex-1"
              type="search"
              placeholder={tr("搜索名称、地址或服务商")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              label={tr("协议")}
              value={filter}
              className="!w-full sm:!w-auto"
              change={setFilter}
              options={{ "": tr("全部协议"), DoT: "DoT", DoH: "DoH", UDP: "UDP" }}
            />
            <Button disabled={!!busy} onClick={probe}>
              {busy ? tr("测速中…") : tr("一键测速")}
            </Button>
          </div>
          {notice}
          <div className={lines + " max-h-[50dvh] overflow-auto"}>
            {shown.map((p) => {
              const existing = list.find((u) => u.address === p.address || u.id === p.id);
              const hit = byAddress.get(p.address);
              return (
                <label className="flex min-h-[48px] cursor-pointer items-center gap-3 py-2.5" key={p.id}>
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-[var(--u5-blue)]"
                    checked={!!existing}
                    disabled={!existing && list.length >= limit}
                    onChange={() => change(existing ? list.filter((u) => u !== existing) : [...list, asUpstream(p)])}
                  />
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate font-medium">{p.name}</strong>
                    <span className={"block truncate " + muted}>
                      {p.address} · {p.note}
                    </span>
                  </span>
                  {hit && (
                    <span className="u5-mono shrink-0 text-[length:var(--u5-fs-sm)]">
                      {hit.ok ? hit.rtt_ms + " ms" : diagnosis(hit.error)}
                    </span>
                  )}
                </label>
              );
            })}
            {!shown.length && <Empty>{tr("没有匹配的上游")}</Empty>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className={muted}>{tr("已选 {0} / 12 台，上限包含已停用的上游。", list.length)}</span>
            <Button variant="primary" onClick={() => setPicker(false)}>
              {tr("完成")}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
