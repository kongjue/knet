import { tr } from "../../../i18n/index.ts";
import { fmtBytesShort } from "../../../engine/zteApi.ts";
import { Banner, Tile } from "../../zte/ui";
import { valueOf } from "./api";
import { Facts, Note, when } from "./parts";
import type { Builtins } from "./useBuiltins";

export function SideStorePanel({ b }: { b: Builtins }) {
  const s = valueOf(b.sidestore.data);
  if (!s) return null;
  if (!s.supported) return <Banner tone="warn">{tr("此设备不支持本地回环。")}</Banner>;
  return (
    <div className="flex flex-col gap-4">
      <Note>
        {tr("iPhone、iPad 上用 SideStore 自签的 App 需要定期续签。打开这项后，手机连着家里 Wi-Fi 时就能续签，路由器会把发往续签地址的流量送回手机。")}
      </Note>
      {s.enabled && !s.running && <Banner tone="bad">{s.error ? tr("没有启动：{0}", s.error) : tr("已打开，但没有启动。")}</Banner>}
      {s.enabled && s.running && s.error && <Banner tone="warn">{s.error}</Banner>}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Tile label={tr("状态")} value={!s.enabled ? tr("已关闭") : s.running ? tr("运行中") : tr("未启动")} tone={!s.enabled ? "muted" : s.running ? "ok" : "bad"} />
        <Tile label={tr("已转发数据")} value={fmtBytesShort(s.bytes_reflected)} sub={tr("{0} 个数据包", s.packets_reflected.toLocaleString())} />
        <Tile label={tr("最近有流量")} value={when(s.last_active) || "—"} />
      </div>
      <Facts rows={[
        [tr("续签地址"), <span className="u5-mono">{s.target_ip || "—"}</span>],
        [tr("网络接口"), <span className="u5-mono">{s.iface || "—"}</span>],
      ]} />
      <Note>{tr("SideStore 里保持默认的续签地址即可。开关只影响发往这个地址的续签流量，不改变其他上网。")}</Note>
    </div>
  );
}
