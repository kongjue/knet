import { useState } from "react";
import { tr } from "../../i18n";
import { IconChevronDown, IconShieldAlert } from "../../components/v5/KubaiIcons";
import { CenteredModal, ModalHeader } from "../../components/v5/ConsolePrimitives";
import type { NetworkScope } from "./shared";

export type Mode = "rule" | "global" | "direct";

export const MODES: Record<Mode, { name: string; desc: string; risk?: string }> = {
  rule: { name: tr("智能分流"), desc: tr("按规则选择代理或直连") },
  global: {
    name: tr("全局代理"),
    desc: tr("外网 IPv4 TCP 连接全部走代理"),
    risk: tr("国内网站也会绕道代理，可能变慢"),
  },
  direct: { name: tr("全部直连"), desc: tr("不再经过代理节点"), risk: tr("需要代理才能打开的网站将无法访问") },
};

/** Who a change of the proxy affects: only the devices on the takeover list. */
export function scopeEffect(scope: NetworkScope) {
  const n = scope.devices?.length ?? 0;
  if (scope.redirect_scope === "lan") return tr("会影响局域网内的全部设备。");
  if (scope.redirect_scope === "devices" && n) return tr("会影响接管名单里的 {0} 台设备。", n);
  return tr("当前没有设备被接管，不会影响任何设备。");
}

/** Button showing the running mode; picking another asks first and says who it affects. */
export function ModePicker({
  mode,
  scope,
  disabled,
  busy = false,
  compact,
  onConfirm,
}: {
  mode: Mode;
  scope: NetworkScope;
  disabled: boolean;
  busy?: boolean;
  compact?: boolean;
  onConfirm: (next: Mode) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<Mode | null>(null);
  const current = MODES[mode]?.name ?? mode;
  return (
    <>
      <button
        type="button"
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        onClick={() => {
          setPending(null);
          setOpen(true);
        }}
        className={`u5-btn u5-btn-secondary min-w-0 flex-1 ${compact ? "!h-9" : "!h-[28px]"}`}
      >
        <span className="truncate">{busy ? tr("切换模式中…") : tr("当前模式：{0}", current)}</span>
        <IconChevronDown size={13} className="shrink-0 text-[var(--u5-ink-3)]" />
      </button>
      <CenteredModal open={open} onClose={() => setOpen(false)} maxWidth={420} ariaLabel={tr("切换代理运行模式")}>
        <ModalHeader
          title={tr("切换代理运行模式")}
          icon={
            <div className="flex h-8 w-8 items-center justify-center rounded-[var(--u5-r-sm)] bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]">
              <IconShieldAlert size={16} />
            </div>
          }
          onClose={() => setOpen(false)}
        />
        <div className="flex flex-col gap-2.5 px-5 pb-5">
          {(Object.keys(MODES) as Mode[]).map((m) => {
            const info = MODES[m];
            return (
              <button
                key={m}
                type="button"
                aria-pressed={m === pending}
                onClick={() => setPending(m === mode ? null : m)}
                className={`flex flex-col gap-1 rounded-[var(--u5-r-panel)] p-3 text-left transition ${
                  m === pending ? "bg-[var(--u5-selected)] ring-1 ring-[var(--u5-blue)]" : "bg-[var(--u5-subtle)] hover:bg-[var(--u5-hover)]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{info.name}</span>
                  {m === mode && (
                    <span className="text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ok)]">{tr("当前使用中")}</span>
                  )}
                </div>
                <div className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{info.desc}</div>
                {info.risk && <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-warn)]">{info.risk}</div>}
              </button>
            );
          })}
          <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{scopeEffect(scope)}</p>
          <div className="mt-1 flex items-center justify-end gap-2">
            <button type="button" className="u5-btn u5-btn-secondary" onClick={() => setOpen(false)}>
              {tr("取消")}
            </button>
            <button
              type="button"
              disabled={!pending}
              className="u5-btn u5-btn-primary"
              onClick={() => {
                if (!pending) return;
                setOpen(false);
                onConfirm(pending);
              }}
            >
              {pending ? tr("确认切换为{0}", MODES[pending].name) : tr("确认切换")}
            </button>
          </div>
        </div>
      </CenteredModal>
    </>
  );
}
