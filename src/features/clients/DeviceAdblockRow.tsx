import { useEffect, useState, type ReactNode } from "react";
import { Button, ToggleSwitch } from "../../components/ui/Primitives";
import { tr } from "../../i18n";
import { telemetryStore } from "../../store/telemetryStore";
import { useRead, type Status } from "../dns/api";
import {
  formatRestoreClock,
  isAdblockBypassActive,
  isDirectCleanDevice,
  patchDeviceAdblock,
  type RawAdblockDevice,
} from "../dns/deviceAdblock";
import { wan2SkipsLocalDns, type ResolverStatus } from "../dns/resolverModel";
import type { DualWan } from "../dualwan/useDualWan";
import { SettingRow, useAction } from "../zte/ui";

type DevicesResp = { devices: RawAdblockDevice[] | null };

/** Per-device ad filtering toggle inside ClientDetail's Device Control panel. */
export function DeviceAdblockRow({ mac, dw }: { mac: string; dw: DualWan }) {
  const status = useRead<Status>("status", 30_000);
  const dns = useRead<ResolverStatus>("dns", 60_000);
  const devices = useRead<DevicesResp>("devices", 15_000);
  const { busy, run, notice } = useAction();
  const [picking, setPicking] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const key = mac.toLowerCase();
  const raw = devices.data?.devices?.find((d) => d.mac.toLowerCase() === key);
  const bypass = isAdblockBypassActive(raw, now);
  const bypassUntil = bypass && raw?.adblock_bypass_until ? raw.adblock_bypass_until : 0;

  // Refresh automatically once a temporary 1-hour bypass expires.
  useEffect(() => {
    if (!bypassUntil) return;
    const ms = Math.max(1000, bypassUntil * 1000 - Date.now() + 1200);
    const timer = window.setTimeout(() => {
      setNow(Date.now());
      void devices.refresh();
    }, Math.min(ms, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [bypassUntil, devices]);

  const safeMode = Boolean(status.data?.safe_mode || status.data?.recovery?.safe_mode);
  const globalOff = Boolean(status.data && !status.data.adblock.enabled);
  const directClean = isDirectCleanDevice(raw);
  const boundWan2 =
    dw.exitOf(mac, 0) === "wan2" ||
    dw.exitOf(mac, 1) === "wan2" ||
    Boolean(dw.deviceOf(mac)?.stock_bound_wan2);
  const skippedByWan2 = boundWan2 && wan2SkipsLocalDns(dns.data);
  const unavailable = safeMode || globalOff || directClean || skippedByWan2;

  function apply(nextBypass: boolean, minutes?: number) {
    setPicking(false);
    void run(
      "adblock",
      async () => {
        await patchDeviceAdblock(mac, nextBypass, minutes);
        await devices.refresh();
        void telemetryStore.refreshNow();
      },
      nextBypass
        ? minutes
          ? tr("已关闭这台设备的广告过滤 1 小时")
          : tr("已一直关闭这台设备的广告过滤")
        : tr("已恢复这台设备的广告过滤"),
    );
  }

  let note: ReactNode;
  if (safeMode) {
    note = tr("安全模式下本地 DNS 已暂停");
  } else if (globalOff) {
    note = (
      <>
        {tr("全家过滤已关闭")}
        <a href="/dns" className="ml-1.5 font-medium text-[var(--u5-blue)] hover:underline">
          {tr("去 DNS 页")}
        </a>
      </>
    );
  } else if (directClean) {
    note = tr("已设为纯净直连，不经过本地 DNS 过滤");
  } else if (skippedByWan2) {
    note = (
      <>
        {tr("绑定第二条宽带且当前跳过本地 DNS")}
        <a href="/dns?tab=resolver" className="ml-1.5 font-medium text-[var(--u5-blue)] hover:underline">
          {tr("查看 DNS 设置")}
        </a>
      </>
    );
  } else if (bypass && bypassUntil) {
    note = (
      <>
        <span className="u5-mono">{tr("{0} 自动恢复", formatRestoreClock(bypassUntil))}</span>
        <button
          type="button"
          disabled={!!busy}
          onClick={() => apply(false)}
          className="ml-2 font-medium text-[var(--u5-blue)] hover:underline disabled:opacity-50"
        >
          {tr("立即恢复")}
        </button>
      </>
    );
  } else if (bypass) {
    note = tr("已一直关闭广告过滤");
  } else {
    note = tr("拦截广告和恶意网站，某个 App 打不开时可以关掉试试");
  }

  return (
    <div>
      <SettingRow
        label={<span className={unavailable ? "text-[var(--u5-ink-3)]" : undefined}>{tr("广告过滤")}</span>}
        note={note}
      >
        <ToggleSwitch
          ariaLabel={tr("广告过滤")}
          checked={!unavailable && !bypass}
          disabled={unavailable || !!busy || !devices.data}
          onChange={() => {
            if (bypass) apply(false);
            else setPicking((v) => !v);
          }}
        />
      </SettingRow>
      {picking && !unavailable && !bypass && (
        <div
          role="group"
          aria-label={tr("选择广告过滤关闭时长")}
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)] px-3 py-2.5"
        >
          <span className="text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{tr("关闭这台设备的广告过滤")}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button disabled={!!busy} onClick={() => apply(true, 60)}>
              {tr("关 1 小时")}
            </Button>
            <Button variant="danger" disabled={!!busy} onClick={() => apply(true)}>
              {tr("一直关闭")}
            </Button>
            <Button variant="ghost" disabled={!!busy} onClick={() => setPicking(false)}>
              {tr("取消")}
            </Button>
          </div>
        </div>
      )}
      {notice && <div className="pb-2">{notice}</div>}
    </div>
  );
}
