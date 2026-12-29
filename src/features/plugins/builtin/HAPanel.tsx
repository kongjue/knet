import { useState } from "react";
import { tr } from "../../../i18n/index.ts";
import { zte } from "../../../engine/zteApi.ts";
import { ConfirmDialog } from "../../../components/v5/ConsolePrimitives";
import { Banner, useAction } from "../../zte/ui";
import { valueOf, type HAToken } from "./api";
import { CopyButton, Facts, Note, SecretValue, SubTitle } from "./parts";
import type { Builtins } from "./useBuiltins";

export function HAPanel({ b }: { b: Builtins }) {
  const h = valueOf(b.ha.data);
  const { busy, run, notice } = useAction();
  /** The new token, shown once; never stored anywhere else. */
  const [fresh, setFresh] = useState<HAToken | null>(null);
  const [ask, setAsk] = useState<"" | "rotate" | "revoke">("");
  if (!h) return null;
  const origin = window.location.origin;
  const stateURL = `${origin}/api/v1/ha/state`;
  const rotate = () => void run("rotate", async () => {
    try {
      const next = await zte<HAToken>("system/ha-token", "POST", {});
      setFresh(next.token ? next : null);
    } finally {
      setAsk("");
      await b.ha.refresh();
    }
  }, tr("已生成新令牌"));
  const revoke = () => void run("revoke", async () => {
    try {
      await zte("system/ha-token", "DELETE");
      setFresh(null);
    } finally {
      setAsk("");
      await b.ha.refresh();
    }
  }, tr("已撤销令牌，Home Assistant 不能再读取"));
  const example = [
    "rest:",
    `  - resource: ${stateURL}`,
    "    headers:",
    `      Authorization: Bearer <${tr("令牌")}>`,
    "    scan_interval: 30",
    "    binary_sensor:",
    `      - name: ${tr("有人在家")}`,
    '        value_template: "{{ value_json.presence.online }}"',
  ].join("\n");

  return (
    <div className="flex flex-col gap-4">
      <Note>{tr("Home Assistant 用一个令牌读取路由器：谁在家、宽带状态、去广告状态，也能远程唤醒电脑、暂停去广告。令牌只在生成时显示一次。")}</Note>
      {notice}
      <SubTitle actions={
        <>
          <button type="button" className="u5-btn u5-btn-primary" disabled={!!busy} onClick={() => (h.configured ? setAsk("rotate") : rotate())}>
            {h.configured ? tr("重新生成令牌") : tr("生成令牌")}
          </button>
          {h.configured && <button type="button" className="u5-btn u5-btn-danger" disabled={!!busy} onClick={() => setAsk("revoke")}>{tr("撤销")}</button>}
        </>
      }>
        {tr("令牌")}
      </SubTitle>
      {fresh?.token ? (
        <div className="flex flex-col gap-2">
          <Banner tone="warn">{tr("请现在复制保存，关闭后不会再显示。")}</Banner>
          <SecretValue masked={fresh.masked ?? ""} secret={fresh.token} label={tr("Home Assistant 令牌")} />
        </div>
      ) : (
        <Facts rows={[[tr("当前令牌"), h.configured ? <span className="u5-mono">{h.masked}</span> : tr("还没有生成")]]} />
      )}
      <SubTitle>{tr("接入方法")}</SubTitle>
      <Facts rows={[
        [tr("状态地址"), <span className="u5-mono">{stateURL}</span>],
        [tr("操作地址"), <span className="u5-mono">{`${origin}/api/v1/ha/action`}</span>],
        [tr("请求头"), <span className="u5-mono">Authorization: Bearer &lt;{tr("令牌")}&gt;</span>],
      ]} />
      <Note>{tr("在 Home Assistant 的 configuration.yaml 里加一段 RESTful 配置，例如：")}</Note>
      <pre className="u5-mono overflow-x-auto rounded-[var(--u5-r-panel)] border border-[var(--u5-border)] p-3 text-[length:var(--u5-fs-xs)] leading-relaxed text-[var(--u5-ink-2)]">{example}</pre>
      <div><CopyButton text={example} label={tr("复制示例")} /></div>
      <ConfirmDialog open={ask === "rotate"} busy={busy === "rotate"} title={tr("重新生成令牌")} confirmLabel={tr("重新生成")}
        description={tr("旧令牌会立即失效，Home Assistant 里要换成新令牌才能继续读取。")} onCancel={() => setAsk("")} onConfirm={rotate} />
      <ConfirmDialog open={ask === "revoke"} danger busy={busy === "revoke"} title={tr("撤销令牌")} confirmLabel={tr("撤销")}
        description={tr("撤销后 Home Assistant 立即不能再读取或控制路由器。")} onCancel={() => setAsk("")} onConfirm={revoke} />
    </div>
  );
}
