import { tr } from "../../i18n/index.ts";
import { useEffect, useState } from "react";
import { Button } from "../ui/Primitives";
import { useConfirmedAction, useControlStatus } from "./controlHooks";
import {
  DURATION_OPTIONS, controlStore, deviceControl, durationLabel, formatRemaining, modeLabel,
  releaseDevice, sameMac, type ControlDuration, type ControlStatus,
} from "./controlModel";

/**
 * Pause and resume for one device. A pause needs a second press.
 */
export function DevicePauseControls({ mac, name }: { mac: string; name: string }) {
  const status = useControlStatus();
  const [note, setNote] = useState<string | null>(null);
  const action = useConfirmedAction();
  useEffect(() => { void controlStore.refresh(); }, []);

  const entry = deviceControl(status, mac);
  const self = sameMac(status?.operator?.mac, mac);
  const writable = Boolean(status?.available && status.armed) && !self;
  const blocked = !status ? tr("正在读取管控状态") : !status.available ? tr("仅在网关上可用") : self ? tr("当前操作设备不可限制") : !status.armed ? tr("管控写入尚未开放") : null;

  const run = async (work: () => Promise<{ status?: ControlStatus }>, done?: string) => {
    action.setError(null);
    setNote(null);
    try {
      const result = await work();
      if (result.status) controlStore.set(result.status);
      if (done) setNote(done);
    } catch (e) {
      action.setError(e instanceof Error ? e.message : tr("操作失败"));
    }
  };
  const pause = (duration: ControlDuration) =>
    void action.request({ action: "pause", mac, duration }, tr("暂停 {0} 上网 {1}", name, durationLabel(duration)));

  return (
    <>
      {action.error && <p role="alert" className="control-error">{action.error}</p>}
      {note && <p role="status" className="control-note">{note}</p>}
      {blocked && <p className="control-note">{blocked}</p>}

      {entry ? (
        <div className="control-field">
          <span className="control-label">
            {entry.emergencySec ? tr("临时放行 / {0}", formatRemaining(entry.emergencySec))
              : modeLabel(entry.mode) + (entry.mode === "guard" ? "" : " / " + formatRemaining(entry.remainingSec))}
          </span>
          <div className="control-actions">
            <Button className="control-action" variant="primary" onClick={() => void run(() => releaseDevice(mac), tr("已恢复"))}>{tr("恢复")}</Button>
          </div>
        </div>
      ) : (
        <div className="control-field">
          <span className="control-label">{tr("暂停上网")}</span>
          <div className="control-actions">
            {DURATION_OPTIONS.map(o => (
              <Button key={o.value} className="control-action" variant="danger" disabled={action.busy || !writable}
                onClick={() => pause(o.value)}>{o.label}</Button>
            ))}
          </div>
        </div>
      )}

      {action.armed && (
        <div className="control-confirm" role="group" aria-label={tr("确认操作")}>
          <span className="control-confirm-text">{action.armed.label}</span>
          <div className="control-actions">
            <Button className="control-action" variant="ghost" onClick={action.cancel}>{tr("取消")}</Button>
            <Button className="control-action" variant="danger-solid" disabled={action.busy} onClick={() => void action.confirm()}>{tr("确认")}</Button>
          </div>
        </div>
      )}
    </>
  );
}
