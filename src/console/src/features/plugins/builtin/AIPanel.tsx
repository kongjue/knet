import { useState } from "react";
import { tr } from "../../../i18n/index.ts";
import { capOf, defaultReasonMessage, refreshCapabilities, useCapabilities } from "../../../engine/capabilities";
import { zte } from "../../../engine/zteApi.ts";
import { ConfirmDialog, ConsoleCheckbox } from "../../../components/v5/ConsolePrimitives";
import { ToggleSwitch } from "../../../components/ui/Primitives";
import { IconCheck, IconCopy, IconDownload, IconEye, IconEyeOff } from "../../../components/v5/KubaiIcons";
import { Banner, SettingRow, Tile, useAction } from "../../zte/ui";
import { isUnsupported, valueOf, type AIStatus, type AITool } from "./api";
import { copyText, Note, SubTitle, when } from "./parts";
import type { AIHost } from "./useBuiltins";

type Grant = "allow_write" | "allow_stock_tuning" | "allow_stock_web" | "allow_update";
const GRANT_TEXT: Record<Grant, [string, string]> = {
  allow_update: [tr("允许 AI 检查基座更新"), tr("AI 可以检查新版本。如果同时允许修改设置，AI 还能安装签名更新或退回上一版，操作时基座会重启。")],
  allow_write: [tr("允许 AI 修改设置"), tr("AI 将能修改 DNS、去广告、设备策略和配置快照，而不只是查看。")],
  allow_stock_tuning: [tr("允许调整原厂底层参数"), tr("AI 将能改原厂内核、Wi-Fi 射频、DHCP 绑定和端口转发等底层设置。每次修改都要再次确认，可一键回滚。")],
  allow_stock_web: [tr("允许修改原厂网页高级设置"), tr("AI 将能用保存的原厂管理密码修改原厂网页里的高级设置，例如 NAT、防火墙等级和 DMZ。")],
};
const CATEGORY: Record<string, string> = {
  device_policy: tr("设备管控"), self_update: tr("基座更新"), console_ui: tr("界面包"),
  system: tr("系统与日志"), network: tr("网络诊断"), dns_adblock: tr("DNS 与去广告"), devices_config: tr("设备与配置"),
  stock_diagnostics: tr("原厂只读检查"), stock_tuning: tr("原厂底层调优"), stock_web: tr("原厂网页高级设置"),
};

export function AIPanel({ b, showMasterToggle = false }: { b: AIHost; showMasterToggle?: boolean }) {
  const caps = useCapabilities();
  const cap = capOf(caps, "ai_mcp");
  const a = valueOf(b.ai.data);
  const error = b.ai.error || caps.error || (cap.state === "disabled" && cap.reason !== "not_enabled" ? defaultReasonMessage(cap) : "");
  if (error || caps.status === "error") return (
    <Banner tone="bad">
      {tr("读取失败：{0}", error || tr("正在准备"))}
      <button type="button" className="u5-btn u5-btn-secondary ml-2" onClick={() => void Promise.all([refreshCapabilities(), b.ai.refresh()])}>{tr("重试")}</button>
    </Banner>
  );
  if (cap.state === "unsupported" || isUnsupported(b.ai.data)) {
    return showMasterToggle ? <Banner tone="warn">{tr("此设备不支持这项功能。")}</Banner> : null;
  }
  if (!a) {
    return showMasterToggle ? <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("正在读取…")}</p> : null;
  }
  const canUpdate = caps.status === "ready" && cap.state === "available" &&
    a.enabled === true && a.configured === true && typeof a.allow_update === "boolean" &&
    (a.update_tools ?? 0) > 0 && a.tools?.some(t => t.update === true);
  // Drop pending confirmations and revealed keys when the authorization context changes.
  return (
    <AIControls
      key={[a.masked_token, a.enabled, a.configured, a.allow_write, a.allow_update, canUpdate].join(":")}
      b={b}
      canUpdate={canUpdate}
      showMasterToggle={showMasterToggle}
    />
  );
}

function AIControls({ b, canUpdate, showMasterToggle }: { b: AIHost; canUpdate: boolean; showMasterToggle: boolean }) {
  const a = valueOf(b.ai.data);
  const { busy, run, notice } = useAction();
  /** The plain key after "show" or "copy"; only in memory while this dialog is open. */
  const [key, setKey] = useState("");
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState("");
  const [ask, setAsk] = useState<Grant | "rotate" | null>(null);
  const [password, setPassword] = useState<string | null>(null);
  if (!a) return null;

  const write = (k: string, go: () => Promise<unknown>, done: string) =>
    run(k, async () => {
      try {
        await go();
      } finally {
        setAsk(null);
        await b.ai.refresh();
      }
    }, done);
  const patch = (body: Partial<Record<Grant | "enabled", boolean>> | { disabled_tools: string[] }, done: string) =>
    write("patch", () => zte<AIStatus>("ai", "PATCH", body), done);
  const plainKey = async () => {
    if (key) return key;
    const next = (await zte<AIStatus>("ai")).token ?? "";
    setKey(next);
    return next;
  };
  /** Reads the key only when asked; failures show next to the key. */
  const withKey = async (consume: (k: string) => Promise<void> | void) => {
    setKeyBusy(true);
    setKeyError("");
    try {
      const k = await plainKey();
      if (!k) throw new Error(tr("路由器没有返回密钥"));
      await consume(k);
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : tr("操作失败"));
    } finally {
      setKeyBusy(false);
    }
  };
  const grant = (g: Grant, on: boolean) => {
    if (!on) return void patch({ [g]: false }, tr("已关闭“{0}”", GRANT_TEXT[g][0]));
    if (g === "allow_stock_web" && !a.stock_web?.credential_saved) return setPassword("");
    setAsk(g);
  };
  const endpoint = `${window.location.origin}${a.endpoint_path || "/api/v1/mcp"}`;
  const locked = (t: AITool) =>
    t.update && !a.allow_update ? tr("需先允许 AI 检查基座更新") :
    t.write && !a.allow_write ? tr("需先允许修改设置") : t.stock_tuning && !a.allow_stock_tuning ? tr("需先允许调整原厂底层参数") : t.stock_web && !a.allow_stock_web ? tr("需先允许修改原厂网页设置") : "";
  const groups: [string, AITool[]][] = [];
  for (const t of a.tools ?? []) {
    const g = groups.find(([c]) => c === t.category);
    if (g) g[1].push(t);
    else groups.push([t.category, [t]]);
  }

  return (
    <div className="flex flex-col gap-4">
      <Note>{tr("让 Claude、Cursor 等支持 MCP 的 AI 助手连接路由器，帮你查问题、改设置。只有带着密钥的请求能连上，而且只在家里网络里可用。")}</Note>
      {notice}
      {a.stock_tuning?.pending && <Banner tone="warn">{tr("有一项原厂设置修改在等确认：{0}", a.stock_tuning.pending.summary)}</Banner>}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Tile label={tr("可用工具")} value={a.enabled ? a.enabled_tool_count : 0} sub={tr("共 {0} 个", a.tool_count)} />
        <Tile label={tr("调用次数")} value={a.total_calls} sub={tr("其中修改 {0} 次", a.write_calls)} />
        <Tile label={tr("最近使用")} value={when(a.last_used_at) || "—"} sub={a.last_client_ip} />
        <Tile label={tr("权限")} value={a.allow_write ? tr("可修改") : tr("只读")} tone={a.allow_write ? "warn" : "ok"} />
      </div>

      <div>
        {showMasterToggle && (
          <SettingRow
            label={tr("启用 AI 助手接口")}
            note={a.enabled ? tr("已开启，本地局域网内的 AI 助手可通过密钥接入") : tr("开启后自动生成 MCP 访问密钥，默认只读")}
          >
            <ToggleSwitch
              checked={a.enabled}
              disabled={!!busy}
              ariaLabel={tr("开关 {0}", tr("AI 助手接口"))}
              onChange={() =>
                void write(
                  "toggle-ai",
                  async () => {
                    await zte<AIStatus>("ai", "PATCH", { enabled: !a.enabled });
                    await refreshCapabilities();
                  },
                  !a.enabled ? tr("{0} 已开启", tr("AI 助手接口")) : tr("{0} 已关闭", tr("AI 助手接口")),
                )
              }
            />
          </SettingRow>
        )}
        <SettingRow label={GRANT_TEXT.allow_write[0]} note={a.allow_write ? tr("AI 可以查看和修改设置") : tr("现在只读：AI 只能查看")}>
          <ToggleSwitch checked={a.allow_write} disabled={!!busy} ariaLabel={GRANT_TEXT.allow_write[0]} onChange={() => grant("allow_write", !a.allow_write)} />
        </SettingRow>
      </div>

      <SubTitle>{tr("接入信息")}</SubTitle>
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("MCP 地址")}</span>
          <code className="u5-mono select-all rounded-[var(--u5-r-xs)] bg-[var(--u5-subtle)] px-2.5 py-1.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink)] [overflow-wrap:anywhere]">{endpoint}</code>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("密钥（放在请求头 Authorization: Bearer 后面）")}</span>
          <code aria-label={tr("AI 密钥")} className="u5-mono select-all rounded-[var(--u5-r-xs)] bg-[var(--u5-subtle)] px-2.5 py-1.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink)] [overflow-wrap:anywhere]">
            {!a.configured ? tr("还没有密钥，开启接口后自动生成") : shown && key ? key : a.masked_token || "••••"}
          </code>
          {keyError && <Banner tone="bad">{keyError}</Banner>}
          {a.configured && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              <button type="button" className="u5-btn u5-btn-secondary" disabled={keyBusy} onClick={() => {
                if (shown) return setShown(false);
                void withKey(() => setShown(true));
              }}>
                {shown ? <IconEyeOff size={12} /> : <IconEye size={12} />}{shown ? tr("隐藏") : tr("显示")}
              </button>
              <button type="button" className="u5-btn u5-btn-secondary" disabled={keyBusy} onClick={() => void withKey(async (k) => {
                if (!(await copyText(k))) throw new Error(tr("复制失败，请点“显示”后手动选择"));
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              })}>
                {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}{copied ? tr("已复制") : tr("复制")}
              </button>
              <button type="button" className="u5-btn u5-btn-danger" disabled={!!busy} onClick={() => setAsk("rotate")}>{tr("更换密钥")}</button>
            </div>
          )}
        </div>
        <a className="u5-btn u5-btn-secondary self-start" href="/api/v1/ai/skill?download=1" download="SKILL.md"><IconDownload size={12} />{tr("下载给 AI 的使用说明")}</a>
      </div>

      <details className="group rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] px-3 py-2">
        <summary className="cursor-pointer select-none py-1 text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{tr("高级设置")}</summary>
        <div className="flex flex-col gap-4 pt-2">
          <div>
            {canUpdate && typeof a.allow_update === "boolean" && (
              <SettingRow label={GRANT_TEXT.allow_update[0]} note={a.allow_write ? tr("开启后还可安装更新或退回上一版") : tr("只检查版本，安装和回退还需要修改设置权限")}>
                <ToggleSwitch checked={a.allow_update} disabled={!!busy} ariaLabel={GRANT_TEXT.allow_update[0]} onChange={() => grant("allow_update", !a.allow_update)} />
              </SettingRow>
            )}
            <SettingRow label={GRANT_TEXT.allow_stock_tuning[0]} note={!a.allow_write ? tr("需先允许 AI 修改设置") : tr("改原厂内核和 Wi-Fi 等底层参数")}>
              <ToggleSwitch checked={a.allow_stock_tuning} disabled={!!busy || (!a.allow_write && !a.allow_stock_tuning)} ariaLabel={GRANT_TEXT.allow_stock_tuning[0]} onChange={() => grant("allow_stock_tuning", !a.allow_stock_tuning)} />
            </SettingRow>
            <SettingRow label={GRANT_TEXT.allow_stock_web[0]}
              note={a.stock_web && !a.stock_web.supported ? tr("此设备不支持") : a.stock_web?.credential_saved ? tr("已保存原厂管理密码") : tr("需要先验证原厂管理密码")}>
              <ToggleSwitch checked={a.allow_stock_web} disabled={!!busy || (!!a.stock_web && !a.stock_web.supported)} ariaLabel={GRANT_TEXT.allow_stock_web[0]} onChange={() => grant("allow_stock_web", !a.allow_stock_web)} />
            </SettingRow>
            {a.stock_web?.last_error && <Banner tone="warn">{a.stock_web.last_error}</Banner>}
          </div>
          {password !== null && (
            <form className="flex flex-col gap-2 rounded-[var(--u5-r-panel)] border border-[var(--u5-hairline)] p-3" onSubmit={(e) => {
              e.preventDefault();
              void write("verify", () => zte("ai/stock-web/verify", "POST", { password, enable: true }), tr("已验证并开启"))
                .then((ok) => ok && setPassword(null));
            }}>
              <Banner tone="warn">{GRANT_TEXT.allow_stock_web[1]}</Banner>
              <label className="flex flex-col gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                <span>{tr("原厂管理页面的登录密码")}</span>
                <input className="u5-input" type="password" autoComplete="off" aria-label={tr("原厂管理密码")} value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              <div className="flex gap-2">
                <button type="submit" className="u5-btn u5-btn-primary" disabled={!!busy || !password}>{tr("验证并开启")}</button>
                <button type="button" className="u5-btn u5-btn-secondary" disabled={!!busy} onClick={() => setPassword(null)}>{tr("取消")}</button>
              </div>
            </form>
          )}
          <div className="flex flex-col gap-1">
            <div className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{tr("停用单个工具")}</div>
            <Note>{tr("取消勾选的工具，AI 就用不了。")}</Note>
            {groups.map(([cat, tools]) => (
              <div key={cat} className="mt-2">
                <div className="mb-1 text-[length:var(--u5-fs-xs)] font-semibold text-[var(--u5-ink-3)]">{CATEGORY[cat] ?? cat}</div>
                <ul className="flex flex-col">
                  {tools.map((t) => {
                    const off = a.disabled_tools.includes(t.name);
                    const why = locked(t);
                    return (
                      <li key={t.name}>
                        <label className="flex cursor-pointer items-start gap-2.5 py-1.5">
                          <ConsoleCheckbox checked={!off} disabled={!!busy} ariaLabel={t.label}
                            onChange={(on) => patch({ disabled_tools: on ? a.disabled_tools.filter((n) => n !== t.name) : [...a.disabled_tools, t.name] }, on ? tr("已启用“{0}”", t.label) : tr("已停用“{0}”", t.label))} />
                          <span className="min-w-0">
                            <span className="block text-[length:var(--u5-fs-base)] text-[var(--u5-ink)]">{t.label}{t.write && <span className="ml-1.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-warn)]">{tr("会修改")}</span>}</span>
                            <span className="block text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{why && !off ? why : t.description}</span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </details>

      <ConfirmDialog open={ask === "rotate"} danger busy={busy === "patch"} title={tr("更换密钥")} confirmLabel={tr("更换")}
        description={tr("旧密钥会立即失效，所有在用的 AI 助手都要换成新密钥才能继续连接。")}
        onCancel={() => setAsk(null)}
        onConfirm={() => void write("patch", async () => {
          await zte("ai/token", "POST", {});
          setKey("");
          setShown(false);
        }, tr("已更换密钥，请把新密钥填到 AI 助手里"))} />
      {ask && ask !== "rotate" && (
        <ConfirmDialog open danger busy={busy === "patch"} title={tr("确认放大权限")} confirmLabel={tr("确认开启")}
          description={GRANT_TEXT[ask][1]}
          onCancel={() => setAsk(null)}
          onConfirm={() => patch({ [ask]: true }, tr("已开启“{0}”", GRANT_TEXT[ask][0]))} />
      )}
    </div>
  );
}
