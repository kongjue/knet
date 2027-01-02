import { tr } from "../../../i18n/index.ts";

/** Built-in extension tools shown on the Plugins page. System checks, IPv6 firewall, and AI MCP live in Policy / Settings. */
export const BUILTIN_IDS = ["sidestore", "wol", "ha"] as const;
export type BuiltinId = (typeof BUILTIN_IDS)[number];
export const isBuiltinId = (v: unknown): v is BuiltinId => BUILTIN_IDS.includes(v as BuiltinId);

/** Name, one plain sentence, and words the search should also find. */
export const BUILTIN_META: Record<BuiltinId, { name: string; desc: string; words: string }> = {
  sidestore: { name: tr("本地回环（SideStore）"), desc: tr("在家里 Wi-Fi 下给 iPhone、iPad 上自签的 App 续签"), words: "sidestore altstore 续签 自签 iphone ipad 10.7.0.1 回环" },
  wol: { name: tr("远程唤醒"), desc: tr("从面板发信号，让关着的电脑开机"), words: "wol wake on lan 唤醒 开机 网络唤醒" },
  ha: { name: tr("Home Assistant"), desc: tr("让 Home Assistant 读取设备在家状态并控制路由器"), words: "home assistant ha 智能家居 令牌 token" },
};
