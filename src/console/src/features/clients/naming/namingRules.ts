import { tr, localeTag } from "../../../i18n/index.ts";
import type { ApRadioNode, ClientDevice, DeviceKind } from "../../../types/network.ts";
import { inferDeviceProfile } from "../../../engine/normalize/clientsAndPorts.ts";

/** Backend `stewards.ValidateDevicePatch` rejects `len(alias) > 64` (UTF-8 bytes). */
export const ALIAS_MAX_BYTES = 64;

export type NamingClient = Pick<
  ClientDevice,
  "id" | "mac" | "ip" | "name" | "alias" | "hostname" | "model" | "vendor" | "kind" | "hostId" | "hostName"
>;

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const IPV6_RE = /^[0-9a-f:]+$/i;
const MAC_FULL_RE = /^(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;
const MAC_ANYWHERE_RE = /(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}/i;
const MAC_COMPACT_RE = /^[0-9a-f]{12}$/i;

const GENERIC_PLACEHOLDER_RE =
  /^(?:随机\s*mac(?:\s*设备)?|random\s*mac(?:\s*device)?|unknown|unnamed|未命名|未知设备|localhost|device|client)$/i;

const VENDOR_MODEL_PREFIX_RE =
  /^(?:xiaomi|zhimi|yeelink|yeelight|lumi|chuangmi|roborock|dreame|yunmi|viomi|deerma|mijia|aqara|cuco|leshow|babai|philips|linp|isa|hualai|midea|toshiba|gree|haier|hisense|tcl|tuya|esp|espressif|broadlink|sonoff|shelly|tasmota|tp-?link|mercusys|d-?link|netgear|asus|huawei|honor|oppo|vivo|realme|oneplus|redmi|poco|mitv|mi-tv|zxslc|zte|bkhd|realtek)[._-\s]/i;

const MIIO_MIBT_RE = /(?:_mibt[0-9a-f]{3,}|_miio\d+)/i;
const WINDOWS_DEFAULT_RE = /^(?:DESKTOP|LAPTOP|WIN)-[A-Z0-9]{5,}$/i;
const HEX_DEFAULT_RE = /^(?:android|esp|esp32|esp8266|tuya|rtl|wlan|sta|host|node|dhcp|ip)[_-]?[0-9a-f]{4,}$/i;
const MODEL_CODE_RE = /^(?:[A-Z]{1,4}[-_]?[0-9]{3,}[A-Z0-9-]*|[0-9]{4,}[A-Z]{2,}[0-9A-Z]*)$/;

const encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length;
}

export function isIpString(text: string): boolean {
  const s = text.trim();
  if (!s) return false;
  if (IPV4_RE.test(s)) return true;
  return s.includes(":") && s.split(":").length >= 3 && IPV6_RE.test(s);
}

export function isMacString(text: string): boolean {
  const s = text.trim();
  return MAC_FULL_RE.test(s) || MAC_COMPACT_RE.test(s);
}

export function isDockerMac(mac: string): boolean {
  return mac.trim().toLowerCase().replace(/-/g, ":").startsWith("02:42:");
}

export function isVendorModelName(text: string): boolean {
  const s = text.trim();
  if (!s) return false;
  if (MAC_ANYWHERE_RE.test(s)) return true;
  if (MIIO_MIBT_RE.test(s)) return true;
  if (WINDOWS_DEFAULT_RE.test(s)) return true;
  if (HEX_DEFAULT_RE.test(s)) return true;
  if (MODEL_CODE_RE.test(s)) return true;
  if (VENDOR_MODEL_PREFIX_RE.test(s)) return true;
  return false;
}

/**
 * Pure predicate: true when a device has no manual alias and its current name
 * is only an IP, MAC, "random MAC" placeholder, or vendor model string.
 */
export function isUnnamedDevice(c: Pick<NamingClient, "alias" | "name" | "hostname" | "ip">): boolean {
  if ((c.alias ?? "").trim().length > 0) return false;
  const host = (c.hostname ?? "").trim();
  const display = (c.name ?? "").trim();
  const ip = (c.ip ?? "").trim();

  if (!display || display === "--") return true;
  if (isIpString(display) || isMacString(display) || GENERIC_PLACEHOLDER_RE.test(display)) return true;
  if (isVendorModelName(display)) return true;

  // If there is no real hostname (only empty or equal to IP), the device is unnamed
  // even if auto-detection filled `name` with a generic smartName.
  if (!host || host === ip || isIpString(host) || isMacString(host) || GENERIC_PLACEHOLDER_RE.test(host)) {
    return true;
  }
  if (isVendorModelName(host)) return true;

  return false;
}

/**
 * Pure validation matching backend `internal/app` + `stewards.ValidateDevicePatch`:
 * - trimmed UTF-8 byte length <= 64
 * - no ASCII control characters (newlines, tabs, NUL, etc.)
 * Empty string is allowed (clears the alias).
 */
export function validateDeviceAlias(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return tr("名称不能包含控制字符或换行");
  }
  if (utf8ByteLength(trimmed) > ALIAS_MAX_BYTES) {
    return tr("名称过长，最多 64 字节（约 21 个汉字）");
  }
  return undefined;
}

function ipv4LastOctet(ip: string): string | undefined {
  const m = ip.trim().match(/^\d{1,3}\.\d{1,3}\.\d{1,3}\.(\d{1,3})$/);
  return m?.[1];
}

/**
 * Pure function that derives a conservative, high-confidence name suggestion
 * from existing device identification signals. Returns `undefined` when not confident.
 */
export function suggestDeviceName(c: NamingClient): string | undefined {
  // 1. Containers (Docker MAC or hostGroups container detection)
  if (c.kind === "container" || isDockerMac(c.mac)) {
    const last = ipv4LastOctet(c.ip);
    return last ? tr("容器 .{0}", last) : undefined;
  }

  const host = (c.hostname ?? "").trim();
  const vendor = (c.vendor ?? "").trim();
  const name = (c.name ?? "").trim();
  const realHost = host && !isIpString(host) && !isMacString(host) ? host : "";
  const realName = name && !isIpString(name) && !isMacString(name) ? name : "";
  const signalText = `${realHost} ${realName}`.toLowerCase();
  const fullText = `${realHost} ${realName} ${vendor}`.toLowerCase();

  // 2. Mesh sub-routers with known model identifiers
  if (/sr7310|问天/i.test(signalText)) return tr("中兴 SR7310 子路由");
  if (/sr701[01]|巡天/i.test(signalText)) return tr("中兴 SR7010 子路由");
  if (c.kind === "mesh-ap") return tr("Mesh 子路由");

  // Without a meaningful hostname/name (only IP/MAC/OUI), do not guess a specific device name.
  if (!realHost && !realName) return undefined;

  // Infer auto kind strictly from real hostname/name + MAC (ignoring generic OUI-only model strings).
  const inferred = inferDeviceProfile(realHost || realName, realHost, c.mac, c.ip);
  const effectiveKind = inferred.kind;

  const isXiaomi = /xiaomi|mijia|miio|mibt|mitv|redmi|zhimi|小米|米家/.test(fullText);
  const isMidea = /midea|美的/.test(fullText);
  const isToshiba = /toshiba|东芝/.test(fullText);
  const isYeelight = /yeelink|yeelight|易来/.test(fullText);
  const isAqara = /aqara|lumi|绿米/.test(fullText);
  const isRoborock = /roborock|石头/.test(fullText);
  const isDreame = /dreame|追觅/.test(fullText);
  const isYunmi = /yunmi|viomi|云米/.test(fullText);

  // 3. High-confidence specific product matches
  if (effectiveKind === "air-purifier" || /净化器|airp(?:uri|[._-])|air[ -]?purifier/.test(fullText)) {
    return isXiaomi ? tr("小米空气净化器") : tr("空气净化器");
  }
  if (effectiveKind === "ac" || /空调|air[._-]?cond/.test(fullText)) {
    return isXiaomi ? tr("小米空调") : isMidea ? tr("美的空调") : tr("空调");
  }
  if (effectiveKind === "vacuum" || /roborock|vacuum|扫地/.test(fullText)) {
    if (isRoborock) return tr("石头扫地机器人");
    if (isDreame) return tr("追觅扫地机器人");
    if (isXiaomi) return tr("小米扫地机器人");
    return tr("扫地机器人");
  }
  if (effectiveKind === "apple-tv" || /apple[ -]?tv/.test(fullText)) {
    return "Apple TV";
  }
  if (effectiveKind === "tv" || /电视|mitv|\btv\b|smarttv/.test(fullText)) {
    return isXiaomi ? tr("小米电视") : tr("智能电视");
  }

  // Apple devices: only when hostname/model explicitly identifies the product (never from OUI alone)
  if (effectiveKind === "macbook" || /macbook|mbp/.test(fullText)) return "MacBook";
  if (/mac\s*studio/.test(fullText)) return "Mac Studio";
  if (/\bimac\b/.test(fullText)) return "iMac";
  if (effectiveKind === "mac-mini" || /mac-?mini/.test(fullText)) return "Mac mini";
  if (effectiveKind === "ipad" || /\bipad\b/.test(fullText)) return "iPad";
  if (effectiveKind === "homepod" || /homepod/.test(fullText)) return "HomePod";
  if (effectiveKind === "watch" || /apple\s*watch/.test(fullText)) return "Apple Watch";
  if (/\biphone\b/.test(fullText)) return "iPhone";

  // Appliances & smart home devices identified by hostname/model/specific kind
  switch (effectiveKind) {
    case "dryer":
      return isMidea ? tr("美的干衣机") : tr("干衣机");
    case "washer":
      return isMidea ? tr("美的洗衣机") : tr("洗衣机");
    case "refrigerator":
      return isToshiba ? tr("东芝冰箱") : tr("冰箱");
    case "clothes-airer":
      return isXiaomi ? tr("米家晾衣机") : tr("智能晾衣机");
    case "towel-warmer":
      return tr("电热毛巾架");
    case "ceiling-fan":
      return isXiaomi ? tr("米家吊扇灯") : tr("智能吊扇灯");
    case "pedestal-fan":
      return isXiaomi ? tr("小米风扇") : tr("智能风扇");
    case "blender":
      return /榨汁|juicer/.test(fullText) ? tr("榨汁机") : tr("破壁机");
    case "projector":
      return /xgimi|极米/.test(fullText) ? tr("极米投影仪") : tr("投影仪");
    case "camera":
      if (/chuangmi|创米/.test(fullText)) return tr("创米摄像头");
      if (/华来|hualai/.test(fullText)) return tr("华来摄像机");
      return isXiaomi ? tr("小米摄像机") : tr("智能摄像机");
    case "speaker-screen":
      return tr("小爱智能屏");
    case "speaker":
      return isXiaomi || /小爱|miaisoundbox/.test(fullText) ? tr("小爱音箱") : tr("智能音箱");
    case "ceiling-light":
      return isYeelight ? tr("易来吸顶灯") : tr("吸顶灯");
    case "curtain":
      return isAqara ? tr("绿米窗帘") : isXiaomi ? tr("米家窗帘") : tr("智能窗帘");
    case "kettle":
      return isYunmi ? tr("云米电水壶") : isXiaomi ? tr("米家电水壶") : tr("电水壶");
    case "water-purifier":
      return isYunmi ? tr("云米净水器") : tr("净水器");
    case "range-hood":
      return isXiaomi ? tr("米家油烟机") : tr("油烟机");
    case "smart-plug":
      return isXiaomi ? tr("米家插座") : tr("智能插座");
    case "door-lock":
      return isXiaomi ? tr("小米门锁") : tr("智能门锁");
    case "smart-toilet":
      return tr("智能马桶");
    case "smart-scale":
      return isXiaomi ? tr("米家体脂秤") : tr("体脂秤");
    case "water-leak":
      return tr("水浸传感器");
    case "temp-sensor":
      return tr("温湿度计");
    case "presence-sensor":
      return tr("人在传感器");
    case "window-sensor":
      return tr("门窗传感器");
    case "light-strip":
      return tr("智能灯带");
    case "downlight":
      return tr("智能筒灯");
    case "wireless-switch":
      return tr("无线开关");
    case "wall-switch":
      return tr("智能开关");
    case "smart-hub":
      return isAqara ? tr("绿米网关") : isXiaomi ? tr("米家网关") : tr("智能网关");
    default:
      break;
  }

  // Specific gaming consoles / laptops when explicitly named in hostname/model
  if (/ps5|playstation/.test(fullText)) return "PlayStation";
  if (/nintendo|\bswitch\b/.test(fullText)) return "Nintendo Switch";
  if (/\bxbox\b/.test(fullText)) return "Xbox";
  if (/thinkpad/.test(fullText)) return "ThinkPad";
  if (/\bsurface\b/.test(fullText)) return "Surface";
  if (/matebook/.test(fullText)) return "MateBook";

  // Not confident enough -> return undefined
  return undefined;
}

/** Auto-detected icon kind when the user resets a manual icon back to "auto". */
export function resolveAutoKind(c: NamingClient): DeviceKind {
  if (c.hostId && isDockerMac(c.mac)) return "container";
  const host = (c.hostname ?? "").trim();
  const model = (c.model ?? "").trim();
  const rawDisplay = (c.alias || host || c.ip || "").trim();
  let inferred = inferDeviceProfile(model || rawDisplay, model ? "" : host, c.mac, c.ip);
  if (model && ["pc-tower", "iot", "appliance"].includes(inferred.kind)) {
    const fallback = inferDeviceProfile(rawDisplay, host, c.mac, c.ip);
    if (fallback.kind !== "pc-tower") inferred = fallback;
  }
  if (c.hostId && inferred.kind === "pc-tower" && ((parseInt(c.mac.slice(0, 2), 16) & 2) !== 0)) {
    return "container";
  }
  return inferred.kind;
}

/** Concise human-readable relative or short timestamp for offline `last_seen`. */
export function formatLastSeen(iso?: string, nowMs = Date.now()): string | undefined {
  if (!iso) return undefined;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts) || ts <= 0) return undefined;
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return tr("刚刚");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return tr("{0} 分钟前", diffMin);
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return tr("{0} 小时前", diffHr);
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return tr("{0} 天前", diffDay);
  return new Date(ts).toLocaleDateString(localeTag(), { month: "numeric", day: "numeric" });
}

/** Resolve where a client is connected (host machine, LAN port, or Mesh AP). */
export function resolveLocationClue(c: ClientDevice, apNodes: ApRadioNode[]): string | undefined {
  if (c.hostName) return tr("在 {0} 内", c.hostName);
  if (c.portLabel && (!c.uplinkNodeId || c.uplinkNodeId === "router")) return c.portLabel;
  if (c.uplinkNodeId === "router" && c.band !== "wired") return c.wireless ? tr("经子路由") : undefined;
  if (c.uplinkNodeId) {
    const matched = apNodes.find((a) => a.id === c.uplinkNodeId);
    if (matched?.name) return matched.name;
    if (c.uplinkNodeId === "router") return tr("主路由");
    return c.uplinkNodeId;
  }
  return c.uplinkLabel || undefined;
}
