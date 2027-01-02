// Made-up answers of the built-in ZTEPlus features, with the field names of the Go
// structs (server/ai.go, server/backend.go, server/doctor.go, stewards/*.go,
// config/config.go). Writes change this memory only; nothing reaches a router.

const FAKE = "FAKE-TOKEN-0000-only-for-the-mock-server-0000";
const mask = (t) => (!t ? "" : t.length <= 8 ? "••••" : `${t.slice(0, 4)}…${t.slice(-4)}`);
let serial = 1;
const fakeToken = (kind) => `${FAKE}-${kind}-${serial++}`;
const fail = (code, message) => Object.assign(new Error(message), { status: code });

// Name, category, write, stock_tuning, stock_web, update; labels as in the catalog of server/ai.go.
const TOOLS = [
  ["router_iptables_stats", "system", "防火墙与连接追踪", "查看 ZTEPLUS 防火墙链计数与 conntrack 表"],
  ["router_status", "system", "路由器状态总览", "查看运行状态、流量、存储、插件与告警"],
  ["router_doctor", "system", "四项网络体检", "检测系统时钟、WAN、DNS 与闪存健康"],
  ["router_logs", "system", "系统与操作日志", "读取最近的系统与操作日志"],
  ["traffic_stats", "system", "实时流量与负载趋势", "读取流量与负载"],
  ["net_capture", "network", "实时轻量抓包", "抓取局域网 DNS、TLS SNI、TCP 握手与 ICMP 异常包"],
  ["net_probe", "network", "主动连通性探测", "从路由器探测一个地址"],
  ["dns_probe", "dns_adblock", "测速 DNS 上游", "并发测试当前与候选 DNS 上游延迟与可用性"],
  ["adblock_status", "dns_adblock", "查看去广告列表与预算", "查看 16 个规则槽位、合并规则数、闪存预算、黑白名单及预设目录"],
  ["adblock_lookup", "dns_adblock", "去广告与 Hosts 反查", "检查域名是否命中广告规则、黑白名单或内网 Hosts"],
  ["dns_status", "dns_adblock", "查看 DNS 优选配置", "读取 DNS 配置"],
  ["dns_logs", "dns_adblock", "查询实时 DNS 日志", "读取 DNS 查询记录"],
  ["dns_update", "dns_adblock", "修改 DNS 配置", "修改上游与缓存", "w"],
  ["adblock_control", "dns_adblock", "控制去广告规则", "暂停、恢复或修改规则", "w"],
  ["config_export", "devices_config", "导出脱敏配置快照", "导出不含密码与密钥的完整可移植配置"],
  ["config_backups_list", "devices_config", "查看内置配置快照", "查看路由器闪存中的内置配置快照、基线标记与硬件自适应存储预算"],
  ["utilities_manage", "devices_config", "控制实用工具", "管理 SideStore 局域网续签、WOL 唤醒、IPv6 与时钟同步", "w"],
  ["config_push", "devices_config", "批量配置预览与下发", "支持 dry_run 差异预览与自动保护快照后一键下发多模块配置", "w"],
  ["devices_list", "devices_config", "联网设备与工具状态", "读取联网设备"],
  ["device_update", "devices_config", "修改设备策略", "改别名、暂停上网", "w"],
  ["config_backup", "devices_config", "管理与恢复配置快照", "创建或恢复快照", "w"],
  ["stock_hardware_perf", "stock_diagnostics", "原厂网口与硬件状态", "网口、IPv4/IPv6 路由、DHCP 地址池、无线链路、校时、硬件转发与温度"],
  ["stock_csp_inspect", "stock_diagnostics", "原厂配置表只读检查", "只读查询原厂白名单表，WAN 检测、IP 和 PPP 表仅返回各自允许的状态字段"],
  ["stock_wifi_status", "stock_diagnostics", "原厂 Wi-Fi 射频与客户端遥测", "只读"],
  ["stock_dhcp_leases", "stock_tuning", "原厂 DHCP 静态 IP 绑定", "查看、新增或删除局域网 MAC-IP 静态绑定（带自动回滚与网段校验）", "w", "t"],
  ["stock_port_forward", "stock_tuning", "原厂端口转发与 UPnP", "管理外网端口映射与 UPnP（永久禁止暴露 22/80/9099 等管理端口）", "w", "t"],
  ["stock_system_prefs", "stock_tuning", "原厂指示灯与动态 QoS 偏好", "控制面板指示灯开关与原厂动态 QoS 带宽偏好", "w", "t"],
  ["stock_tuning_control", "stock_tuning", "底层调优事务确认与一键回滚", "查询待确认事务状态、确认保留、立即撤回或一键还原全部底层调优至出厂基线", "w", "t"],
  ["stock_runtime_tune", "stock_tuning", "原厂内核网络运行时调优", "调整原厂参数", "w", "t"],
  ["stock_wifi_tune", "stock_tuning", "原厂 Wi-Fi 射频参数调优", "调整射频参数", "w", "t"],
  ["stock_web_status", "stock_web", "原厂网页高级设置查询", "读取原厂网页设置", "", "", "s"],
  ["stock_web_manage", "stock_web", "原厂网页高级设置修改", "修改原厂网页设置", "w", "", "s"],
  ["device_policy_status", "device_policy", "设备管控状态", "查看设备的限速、定时断网与每日配额"],
  ["device_policy_set", "device_policy", "设置设备管控", "设置限速、定时断网和每日配额", "w"],
  ["device_policy_clear", "device_policy", "清除设备管控", "清除面板设置的定时断网、配额和限速", "w"],
  ["device_policy_override", "device_policy", "临时放行 30 分钟", "暂停定时断网和配额 30 分钟", "w"],
  ["update_status", "self_update", "基座更新状态", "查看当前基座版本与可退回的上一版"],
  ["update_check", "self_update", "检查基座更新", "只从自有更新源检查新版本", "", "", "", "u"],
  ["update_apply", "self_update", "更新基座", "从自有更新源下载并校验签名后安装", "w", "", "", "u"],
  ["update_rollback", "self_update", "退回上一版基座", "退回保留的上一版基座并重启", "w", "", "", "u"],
  ["console_status", "console_ui", "界面包状态", "查看正在使用的界面包与可选界面包"],
  ["console_reset", "console_ui", "切回救援页", "不再使用界面包，回到内置救援页", "w"],
].map(([name, category, label, description, w, t, s, u]) => ({ name, category, label, description, write: !!w, stock_tuning: !!t, stock_web: !!s, update: !!u }));

const state = {
  sidestore: { enabled: true, running: true, supported: true, iface: "br0", target_ip: "10.7.0.1", packets_reflected: 18_342, bytes_reflected: 9_874_120, last_active: "" },
  wol: [
    { id: "02:00:00:00:00:31", name: "书房台式机", mac: "02:00:00:00:00:31", port: 9 },
    { id: "02:00:00:00:00:20", name: "NAS", mac: "02:00:00:00:00:20", broadcast: "192.0.2.255", port: 9 },
  ],
  ipv6: null, // filled from the recording on first use
  haToken: FAKE + "-ha-0",
  ai: { enabled: true, allow_write: false, allow_stock_tuning: false, allow_stock_web: false, allow_update: false, token: FAKE + "-ai-0", disabled_tools: ["router_logs"], cred: false },
  doctorRuns: 0,
  unsupported: [],
  rpkgScene: { proxyMissing: false, proxyRunning: null, proxyState: null, proxyError: "", proxyCrashes: 0, boxState: null, boxError: "", boxHealth: "", boxMissing: false, boxCrashes: 0 },
};

/** Test aid: switch rpkg mock scenarios (proxy uninstalled/stopped/error, zteplus-box error) and persist proxy start/stop/restart. */
export function rpkgMockScene(body = {}) {
  Object.assign(state.rpkgScene, {
    proxyMissing: Boolean(body.proxyMissing),
    proxyRunning: typeof body.proxyRunning === "boolean" ? body.proxyRunning : null,
    proxyState: typeof body.proxyState === "string" ? body.proxyState : null,
    proxyError: typeof body.proxyError === "string" ? body.proxyError : "",
    proxyCrashes: Number.isInteger(body.proxyCrashes) ? body.proxyCrashes : 0,
    boxState: typeof body.boxState === "string" ? body.boxState : null,
    boxError: typeof body.boxError === "string" ? body.boxError : "",
    boxHealth: typeof body.boxHealth === "string" ? body.boxHealth : "",
    boxMissing: Boolean(body.boxMissing),
    boxCrashes: Number.isInteger(body.boxCrashes) ? body.boxCrashes : 0,
  });
  return { ok: true, scene: state.rpkgScene };
}

export function rpkgMockAction(id, action) {
  if (id === "zteclash") {
    if (action === "stop") Object.assign(state.rpkgScene, { proxyRunning: false, proxyState: "stopped" });
    else if (action === "start" || action === "restart") Object.assign(state.rpkgScene, { proxyRunning: true, proxyState: "running", proxyError: "" });
  }
  return { ok: true, id, action };
}

export function applyRpkgMock(rpkg, proxyItem) {
  const s = state.rpkgScene;
  const items = (rpkg?.items ?? [])
    .filter((x) => x.id !== "zteclash" && !(s.boxMissing && x.id === "zteplus-box"))
    .map((x) => {
      if (x.id !== "zteplus-box") return x;
      if (!s.boxState && !s.boxError && !s.boxHealth && !s.boxCrashes) return x;
      return {
        ...x,
        ...(s.boxState ? { state: s.boxState } : {}),
        ...(s.boxError ? { last_error: s.boxError } : {}),
        ...(s.boxHealth ? { health_state: s.boxHealth } : {}),
        ...(s.boxCrashes ? { crash_count: s.boxCrashes } : {}),
      };
    });
  if (!s.proxyMissing) {
    const running = s.proxyRunning ?? proxyItem.running;
    const st = s.proxyState ?? (running ? "running" : "stopped");
    items.push({
      ...proxyItem,
      running,
      state: st,
      started_at: running ? (proxyItem.started_at || new Date(Date.now() - 4 * 3_600_000).toISOString()) : undefined,
      ...(s.proxyError ? { last_error: s.proxyError } : {}),
      ...(s.proxyCrashes ? { crash_count: s.proxyCrashes } : {}),
    });
  }
  return { ...rpkg, items };
}

function aiStatus() {
  const a = state.ai;
  const writeOK = a.allow_write, tuneOK = a.allow_write && a.allow_stock_tuning, webOK = a.allow_stock_web, updOK = a.allow_update;
  const tools = TOOLS.map((t) => ({ ...t, enabled: (!t.write || writeOK) && (!t.stock_tuning || tuneOK) && (!t.stock_web || webOK) && (!t.update || updOK) && !a.disabled_tools.includes(t.name) }));
  const on = tools.filter((t) => t.enabled);
  return {
    enabled: a.enabled, allow_write: writeOK, allow_stock_tuning: tuneOK, allow_stock_web: webOK, allow_update: updOK,
    configured: !!a.token, ...(a.token ? { token: a.token, masked_token: mask(a.token) } : {}),
    endpoint_path: "/api/v1/mcp", tool_count: tools.length, read_tools: tools.filter((t) => !t.write).length, write_tools: tools.filter((t) => t.write).length,
    stock_tools: tools.filter((t) => t.stock_tuning).length, stock_web_tools: tools.filter((t) => t.stock_web).length, update_tools: tools.filter((t) => t.update).length,
    enabled_tool_count: on.length, enabled_read_tools: on.filter((t) => !t.write).length, enabled_write_tools: on.filter((t) => t.write).length,
    disabled_tools: [...a.disabled_tools].sort(), tools,
    stock_tuning: { attestation: { present: true, valid: true, firmware_match: true, clean_stock: true, external_exported: false, ssh_verified: true }, capabilities: { has_sendcmd: true }, baseline_count: 3, recent_entries: [] },
    stock_web: { supported: true, enabled: webOK, credential_saved: a.cred, ...(a.cred ? { verified_at: new Date(Date.now() - 86_400_000).toISOString() } : {}) },
    last_used_at: new Date(Date.now() - 42 * 60_000).toISOString(), last_client_ip: "192.0.2.29", total_calls: 128, write_calls: 0,
    recent_calls: [{ time: new Date(Date.now() - 42 * 60_000).toISOString(), tool: "router_status", write: false, ok: true, duration_ms: 38 }],
  };
}

function security() {
  return {
    sec_guard: true, protected_ports: [22, 23, 80, 443, 8080, 8443], lan_cidr: "192.0.2.0/24",
    silent_upgrade: { known: true, auto_upgrade: 0, scheduled_upgrade: 0, timer_switch: 1, upgrade_user_cfg_en: 0, random_upgrade: 0, all_locked: false, read_only: true },
    last_check: new Date().toISOString(),
  };
}

function doctor() {
  const now = new Date().toISOString();
  const slowDNS = state.doctorRuns++ % 2 === 1;
  const checks = [
    { id: "clock", label: "系统时钟", status: "ok", summary: "系统时钟已同步" },
    { id: "wan", label: "外网链路", status: "ok", summary: "外网链路正常", detail: "接口 ppp0", latency_ms: 18 },
    slowDNS
      ? { id: "dns", label: "DNS 解析与去广告", status: "warn", summary: "DNS 解析偏慢", detail: "解析用了 820 毫秒", suggestion: "到 DNS 页换一个更快的上游", latency_ms: 820 }
      : { id: "dns", label: "DNS 解析与去广告", status: "ok", summary: "DNS 解析正常", latency_ms: 24 },
    { id: "adblock_storage", label: "去广告与存储", status: "ok", summary: "存储空间充足" },
  ];
  const overall = checks.some((c) => c.status === "fail") ? "fail" : checks.some((c) => c.status === "warn") ? "warn" : "ok";
  return { checked_at: now, overall, duration_ms: 2140, checks };
}

function ipv6Rule(body, old) {
  const r = { ...old, ...Object.fromEntries(Object.entries(body).filter(([k, v]) => v !== undefined && k !== "note")) };
  if (body.note !== undefined && body.name === undefined) r.name = body.note;
  if (!/^::[0-9a-f:]+$/i.test(String(r.suffix ?? "").trim())) throw fail(400, `ipv6: invalid suffix "${r.suffix}"`);
  if (!["tcp", "udp", "both"].includes(r.proto)) throw fail(400, "ipv6: proto must be tcp, udp or both");
  if (!Array.isArray(r.ports) || !r.ports.length) throw fail(400, "ipv6: at least one port required");
  if (r.ports.length > 15) throw fail(400, "ipv6: multiport supports at most 15 ports");
  if (r.ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) throw fail(400, "ipv6: invalid port");
  return { ...r, ports: [...new Set(r.ports)].sort((a, b) => a - b), enabled: Boolean(r.enabled) };
}

/** Answers one built-in path, undefined when it is not one; throws {status} for errors. */
export async function builtinMock(path, method, body, recorded) {
  const key = `${method} ${path}`;
  // Test aid, not a router API: POST ai/mock-unsupported {"paths":["vendors"]} makes those answer 501.
  if (key === "POST ai/mock-unsupported") return (state.unsupported = body.paths ?? []), { ok: true };
  if ((state.unsupported ?? []).some((p) => path === p || path.startsWith(p + "/"))) throw fail(501, "星云 MAX 没有此功能的接口");
  if (path === "sidestore") {
    if (method === "PATCH") {
      if (typeof body.enabled !== "boolean") throw fail(400, "缺少 enabled 字段");
      Object.assign(state.sidestore, { enabled: body.enabled, running: body.enabled });
    }
    return { ...state.sidestore, last_active: state.sidestore.enabled ? new Date(Date.now() - 4 * 60_000).toISOString() : state.sidestore.last_active };
  }
  if (key === "GET wol") return { devices: state.wol };
  if (key === "POST wol") {
    const mac = String(body.mac ?? "").trim().toLowerCase().replaceAll("-", ":");
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) throw fail(400, `invalid MAC address "${body.mac ?? ""}"`);
    const d = { id: body.id || mac, name: String(body.name ?? "").trim() || mac, mac, ...(body.broadcast ? { broadcast: body.broadcast } : {}), port: body.port || 9 };
    if (state.wol.some((x) => x.id === d.id)) throw fail(400, "该编号的网络唤醒设备已存在");
    state.wol.push(d);
    return d;
  }
  let m = /^wol\/([^/]+)(\/wake)?$/.exec(path);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const i = state.wol.findIndex((x) => x.id === id);
    if (i < 0) throw fail(404, "未找到该网络唤醒设备");
    if (method === "DELETE" && !m[2]) return state.wol.splice(i, 1), { ok: true };
    if (method === "POST" && m[2]) return { ok: true };
    return undefined;
  }
  if (path === "ipv6" || path.startsWith("ipv6/")) {
    state.ipv6 ??= structuredClone(recorded.ipv6?.rules ?? []);
    if (key === "GET ipv6") return { rules: state.ipv6 };
    if (key === "POST ipv6") {
      const r = ipv6Rule({ ...body, id: body.id || `v6-${Date.now()}` }, {});
      state.ipv6.push(r);
      return r;
    }
    const id = decodeURIComponent(path.slice(5));
    const i = state.ipv6.findIndex((x) => x.id === id);
    if (i < 0) throw fail(404, "ipv6 rule not found");
    if (method === "PATCH") return (state.ipv6[i] = ipv6Rule(body, state.ipv6[i]));
    if (method === "DELETE") return state.ipv6.splice(i, 1), { ok: true };
    return undefined;
  }
  if (path === "system/ha-token" || path === "ha/token") {
    if (method === "POST") {
      state.haToken = fakeToken("ha");
      return { configured: true, masked: mask(state.haToken), token: state.haToken };
    }
    if (method === "DELETE") state.haToken = "";
    return state.haToken ? { configured: true, masked: mask(state.haToken) } : { configured: false };
  }
  if (key === "GET vendors") {
    return { uu: { detected: true, running: true, pids: [1432], ports: [16363], state: "coexist" }, wanchen: { detected: false, running: false, state: "absent" },
      uu_ports: [14554, 16363], conflict: false, recommended_action: "使用原厂加速的游戏机可设为纯净直连，跳过 DNS 过滤。" };
  }
  if (key === "GET security") return security();
  if (key === "POST system/doctor") {
    await new Promise((r) => setTimeout(r, 2200));
    return doctor();
  }
  if (path === "ai" || path.startsWith("ai/")) {
    const a = state.ai;
    if (key === "GET ai") return aiStatus();
    if (key === "PATCH ai") {
      if (body.allow_stock_tuning === true && !(body.allow_write ?? a.allow_write)) throw fail(400, "请先开启「允许 AI 修改配置」，再启用原厂底层联合调优");
      if (body.allow_stock_web === true && !a.cred) throw fail(400, "请先输入并验证路由器原厂管理密码，再开启原厂网页接口");
      if (body.allow_write === false) a.allow_stock_tuning = false;
      for (const k of ["allow_write", "allow_stock_tuning", "allow_stock_web", "allow_update"]) if (typeof body[k] === "boolean") a[k] = body[k];
      if (Array.isArray(body.disabled_tools)) a.disabled_tools = body.disabled_tools.filter((n) => TOOLS.some((t) => t.name === n));
      if (typeof body.enabled === "boolean") {
        a.enabled = body.enabled;
        if (a.enabled && !a.token) a.token = fakeToken("ai");
      }
      return aiStatus();
    }
    if (key === "POST ai/token") return (a.token = fakeToken("ai")), aiStatus();
    if (key === "DELETE ai/token") return Object.assign(a, { token: "", enabled: false, allow_stock_tuning: false, allow_stock_web: false, allow_update: false }), aiStatus();
    if (key === "POST ai/stock-web/verify") {
      if (!body.password) throw fail(400, "请输入原厂管理密码");
      if (body.password !== "admin") throw fail(400, "原厂管理密码不正确（测试环境的密码是 admin）");
      a.cred = true;
      a.allow_stock_web = body.enable !== false;
      return aiStatus();
    }
    if (key === "DELETE ai/stock-web/credential") return Object.assign(a, { cred: false, allow_stock_web: false }), aiStatus();
    if (key === "GET ai/stock-tuning") return aiStatus().stock_tuning;
    return undefined;
  }
  return undefined;
}
