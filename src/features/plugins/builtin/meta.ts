import { tr } from "../../../i18n/index.ts";
import { PROXY_PLUGIN_ID } from "../../proxy/api";

/** The features built into the base, in the order of the plugins page. Dual WAN is not one: it is set with the clients. */
export const BUILTIN_IDS = ["sidestore", "wol", "ipv6", "ha", "vendors", "security", "doctor", "ai", "dns", "proxy"] as const;
export type BuiltinId = (typeof BUILTIN_IDS)[number];
export const isBuiltinId = (v: unknown): v is BuiltinId => BUILTIN_IDS.includes(v as BuiltinId);

/** Name, one plain sentence, and words the search should also find. */
export const BUILTIN_META: Record<BuiltinId, { name: string; desc: string; words: string }> = {
  sidestore: { name: tr("本地回环（SideStore）"), desc: tr("在家里 Wi-Fi 下给 iPhone、iPad 上自签的 App 续签"), words: "sidestore altstore 续签 自签 iphone ipad 10.7.0.1 回环" },
  wol: { name: tr("远程唤醒"), desc: tr("从面板发信号，让关着的电脑开机"), words: "wol wake on lan 唤醒 开机 网络唤醒" },
  ipv6: { name: tr("IPv6 放行"), desc: tr("让外网通过 IPv6 访问家里某台设备的端口"), words: "ipv6 放行 端口 外网访问 防火墙 ip6tables" },
  ha: { name: tr("Home Assistant"), desc: tr("让 Home Assistant 读取设备在家状态并控制路由器"), words: "home assistant ha 智能家居 令牌 token" },
  vendors: { name: tr("游戏加速共存"), desc: tr("查看原厂游戏加速有没有在运行，和面板是否冲突"), words: "uu 加速器 游戏 wanchen 共存" },
  security: { name: tr("安全检查"), desc: tr("检查管理端口有没有对外网关上，以及原厂自动升级的开关"), words: "security 安全 管理端口 静默升级 自动升级" },
  doctor: { name: tr("系统体检"), desc: tr("检查时钟、外网、DNS 和存储是否正常"), words: "doctor 体检 诊断 health 网络检查" },
  ai: { name: tr("AI 助手接口"), desc: tr("让 AI 助手通过 MCP 查看或修改路由器"), words: "ai mcp 助手 claude codex cursor 密钥 token" },
  dns: { name: tr("DNS 过滤"), desc: tr("拦截广告和恶意网站，在 DNS 页设置"), words: "dns adblock 去广告 过滤" },
  proxy: { name: tr("代理"), desc: tr("按规则分流上网，由 ZTEClash 提供（GPL-3.0）"), words: `proxy ${PROXY_PLUGIN_ID} clash 代理 分流` },
};
