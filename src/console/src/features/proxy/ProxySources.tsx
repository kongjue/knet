import { useEffect, useRef, useState } from "react";
import { tr } from "../../i18n";
import { errText } from "../../engine/zteApi";
import { shortTime } from "./RuleSets";
import { IconPlus, IconRefresh, IconTrash } from "../../components/v5/KubaiIcons";
import { CapsuleSeg, ConfirmDialog } from "../../components/v5/ConsolePrimitives";
import { post, safe, type Preview, type Status } from "./api";

type Pending = { kind: "delete"; id: string; title: string } | { kind: "commit"; preview: Preview };

/** Subscriptions. Their addresses are never shown, the plugin only gets them at preview. */
export function ProxySources({
  status,
  devices,
  refresh,
  bare = false,
}: {
  bare?: boolean;
  status: Status;
  devices: number; // how many devices the plugin takes over, -1 = whole LAN
  refresh: () => Promise<unknown>;
}) {
  const [adding, setAdding] = useState(!status.sources.length);
  const [paste, setPaste] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState("");
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const secret = useRef<HTMLInputElement>(null);
  const content = useRef("");

  async function act<T>(key: string, path: string, body: unknown, done?: (r: T) => void) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(key);
    setMessage(null);
    try {
      const r = await post<T>(path, body);
      if (!mountedRef.current) return true;
      if (done) done(r);
      else {
        await refresh();
        if (mountedRef.current) setMessage({ ok: true, text: tr("操作成功") });
      }
      return true;
    } catch (err) {
      if (mountedRef.current) {
        setMessage({ ok: false, text: errText(err) || tr("操作未完成，请核对输入和插件状态后重试。") });
      }
      return false;
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy("");
    }
  }

  const affect =
    devices < 0 ? tr("局域网里的所有设备都会受影响。") : devices ? tr("会影响接管名单里的 {0} 台设备。", devices) : tr("目前没有设备经过代理插件。");

  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {!bare && <span className="u5-sec-title">{tr("订阅")}</span>}
          {!bare && <span className="u5-badge u5-mono bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">{status.sources.length}</span>}
        </div>
        {!adding && (
          <button type="button" className="u5-btn u5-btn-secondary" onClick={() => setAdding(true)}>
            <IconPlus size={13} />
            <span>{tr("添加订阅")}</span>
          </button>
        )}
      </div>
      {message && (
        <div
          role="status"
          className={`rounded-[var(--u5-r-ctrl)] px-3 py-2 text-[length:var(--u5-fs-sm)] font-medium ${
            message.ok ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]" : "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]"
          }`}
        >
          {message.text}
        </div>
      )}
      {status.sources.length > 0 && (
        <div className="divide-y divide-[var(--u5-hairline)] overflow-hidden rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)]">
          {status.sources.map((src, i) => (
            <div key={src.id} className="flex flex-wrap min-w-0 items-center gap-2 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">
                    {safe(src.title) || tr("订阅 {0}", i + 1)}
                  </span>
                  {src.active && <span className="u5-badge shrink-0 bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]">{tr("当前")}</span>}
                </div>
                <div className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                  {tr("{0} 个节点", src.node_count)}
                  {!!src.updated_at && " · " + tr("{0} 更新", shortTime(src.updated_at))}
                </div>
              </div>
              {src.has_url && src.interval_hours != null && (
                <select
                  className="u5-input order-last basis-full sm:order-none sm:!w-[140px] sm:shrink-0 sm:basis-auto"
                  aria-label={tr("自动更新间隔")}
                  value={src.interval_hours}
                  disabled={!!busy}
                  onChange={(e) => void act("interval:" + src.id, "sources/options", { id: src.id, interval_hours: Number(e.target.value) })}
                >
                  {[...new Set([0, 6, 12, 24, src.interval_hours])].map((h) => (
                    <option key={h} value={h}>
                      {h ? tr("每 {0} 小时更新", h) : tr("手动更新")}
                    </option>
                  ))}
                </select>
              )}
              {src.has_url && (
                <button
                  type="button"
                  className="u5-btn u5-btn-ghost u5-btn-icon"
                  aria-label={tr("刷新")}
                  title={tr("刷新")}
                  disabled={!!busy}
                  onClick={() => void act("refresh:" + src.id, "sources/refresh", { id: src.id })}
                >
                  <IconRefresh size={14} className={busy === "refresh:" + src.id ? "animate-spin" : ""} />
                </button>
              )}
              <button
                type="button"
                className="u5-btn u5-btn-ghost u5-btn-icon"
                aria-label={tr("删除")}
                title={tr("删除")}
                disabled={!!busy}
                onClick={() => setPending({ kind: "delete", id: src.id, title: safe(src.title) || tr("订阅 {0}", i + 1) })}
              >
                <IconTrash size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      {adding && (
        <div className="flex flex-col gap-2.5 rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] bg-[var(--u5-surface)] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <CapsuleSeg
              ariaLabel={tr("订阅导入方式")}
              value={paste ? "paste" : "url"}
              onChange={(v) => {
                content.current = "";
                setPaste(v === "paste");
                setPreview(undefined);
              }}
              options={[
                { id: "url", label: tr("订阅地址") },
                { id: "paste", label: tr("粘贴内容") },
              ]}
            />
            {status.sources.length > 0 && (
              <button
                type="button"
                className="u5-btn u5-btn-ghost"
                onClick={() => {
                  setAdding(false);
                  setPreview(undefined);
                }}
              >
                {tr("取消")}
              </button>
            )}
          </div>
          {preview ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink)]">
                {tr("{0} 个节点 / {1} 个策略组 / {2} 条规则", preview.node_count, preview.group_count, preview.rule_count)}
              </span>
              <div className="flex gap-2">
                <button type="button" className="u5-btn u5-btn-secondary" onClick={() => setPreview(undefined)}>
                  {tr("返回")}
                </button>
                <button
                  type="button"
                  className="u5-btn u5-btn-primary"
                  disabled={!preview.node_count || !!busy}
                  onClick={() => setPending({ kind: "commit", preview })}
                >
                  {tr("导入并激活")}
                </button>
              </div>
            </div>
          ) : (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const value = (paste ? content.current : secret.current?.value)?.trim();
                if (!value || (!paste && !/^https?:\/\//i.test(value))) {
                  setMessage({ ok: false, text: tr("请填写有效的订阅地址或内容。") });
                  return;
                }
                void act<Preview>("preview", "sources/preview", paste ? { content: value } : { url: value }, (r) => {
                  content.current = "";
                  if (secret.current) secret.current.value = "";
                  setPreview(r);
                });
              }}
            >
              {paste ? (
                <input
                  key="content"
                  type="password"
                  className="u5-input min-w-0 flex-1"
                  aria-label={tr("粘贴订阅内容")}
                  onChange={(e) => {
                    content.current = "";
                    e.currentTarget.value = "";
                  }}
                  onPaste={(e) => {
                    e.preventDefault();
                    content.current = e.clipboardData.getData("text");
                    e.currentTarget.value = content.current ? "••••••••" : "";
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={tr("在此粘贴订阅内容")}
                />
              ) : (
                <input
                  key="url"
                  type="password"
                  ref={secret}
                  className="u5-input min-w-0 flex-1"
                  aria-label={tr("输入订阅地址")}
                  autoComplete="off"
                  placeholder={tr("输入订阅地址")}
                />
              )}
              <button
                type="submit"
                className="u5-btn u5-btn-primary shrink-0"
                disabled={!!busy}
              >
                {busy === "preview" ? tr("解析中…") : tr("预览")}
              </button>
            </form>
          )}
        </div>
      )}

      <ConfirmDialog
        open={pending !== null}
        busy={busy === "delete" || busy === "commit"}
        danger={pending?.kind === "delete"}
        title={pending?.kind === "delete" ? tr("删除订阅“{0}”？", pending.title) : tr("导入并激活订阅？")}
        confirmLabel={pending?.kind === "delete" ? tr("删除") : tr("导入并激活")}
        onCancel={() => {
          if (!busy) setPending(null);
        }}
        onConfirm={() => {
          const p = pending;
          if (!p) return;
          if (p.kind === "delete") {
            void act("delete", "sources/delete", { id: p.id }).finally(() => {
              if (mountedRef.current) setPending(null);
            });
          } else if (p.kind === "commit") {
            void act("commit", "sources/commit", {
              ticket: p.preview.ticket,
              import_groups: true,
              import_rules: false,
              allow_skip_verify: false,
              activate: true,
              interval_hours: 12,
            })
              .then((ok) => {
                if (!ok || !mountedRef.current) return;
                setPreview(undefined);
                setAdding(false);
              })
              .finally(() => {
                if (mountedRef.current) setPending(null);
              });
          }
        }}
      >
        <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
          {pending?.kind === "delete"
            ? tr("该订阅的节点会一起删除，正在使用它们的连接会断开。") + affect
            : tr("导入节点和策略组并切换到这个订阅，保留证书校验。") + affect}
        </p>
      </ConfirmDialog>
    </section>
  );
}
