// Device policy (安全防护) in memory. Remembers writes until the dev server restarts.
// Scenario switch: GET /api/v1/device-policy/mock?stock=ok|unsupported|bad|error[&reset=1]
// The stock password comes from builtin.mjs (verify with "admin").
import { builtinMock } from "./builtin.mjs";

const s = { seeded: false, policies: {}, rules: {}, overrides: {}, pauses: {}, usage: {}, stock: "ok", qos: false, ratesRead: false, ratesAt: 0, operator: "" };
const now = () => Math.floor(Date.now() / 1000);
const lc = (m) => String(m || "").toLowerCase();
const fail = (status, error, message) => Object.assign(new Error(message), { status, error });
const hhmm = (d) => d.toTimeString().slice(0, 5);
const midnight = () => { const d = new Date(); d.setHours(24, 0, 0, 0); return Math.floor(d / 1000); };

function devicesOf(data) {
  return (data.devices?.devices ?? []).filter((d) => d.mac);
}

function seed(data) {
  if (s.seeded) return;
  s.seeded = true;
  const list = devicesOf(data).filter((d) => !d.internal && !d.is_mesh_node);
  const at = (i) => lc(list[i]?.mac);
  const d = new Date();
  const from = new Date(d - 3_600_000), to = new Date(+d + 5_400_000);
  if (at(0)) {
    s.policies[at(0)] = { schedule: { enabled: true, days: 0b0111110, start: "22:30", end: "07:00" }, quota_gb: 8, rate_owned: true, updated_at: now() - 86400 };
    s.rules[at(0)] = { up_mbps: 20, down_mbps: 50 };
    s.usage[at(0)] = 5.11e9;
  }
  if (at(1)) s.rules[at(1)] = { up_mbps: 30, down_mbps: 100 };
  if (at(2)) { s.rules[at(2)] = { up_mbps: 50, down_mbps: 200 }; s.policies[at(2)] = { rate_owned: true, updated_at: now() - 3600 }; }
  if (at(3)) { s.policies[at(3)] = { quota_gb: 2, updated_at: now() - 7200 }; s.usage[at(3)] = 2.31e9; }
  if (at(4)) s.policies[at(4)] = { schedule: { enabled: true, days: 0x7f, start: hhmm(from), end: hhmm(to) }, updated_at: now() - 600 };
  if (at(5)) s.pauses[at(5)] = now() + 40 * 60;
  for (const x of list) if (s.usage[lc(x.mac)] == null && x.online) s.usage[lc(x.mac)] = ((parseInt(lc(x.mac).slice(-2), 16) || 7) * 37e6) % 3e9;
  s.operator = at(6) || "";
}

function schedActive(sc, t = new Date()) {
  if (!sc?.enabled) return null;
  const [sh, sm] = sc.start.split(":").map(Number), [eh, em] = sc.end.split(":").map(Number);
  const start = sh * 60 + sm, end = eh * 60 + em;
  let dur = end - start;
  if (dur <= 0) dur += 1440;
  for (let k = -1; k <= 0; k++) {
    const day = new Date(t); day.setDate(day.getDate() + k); day.setHours(0, 0, 0, 0);
    if (!(sc.days & (1 << day.getDay()))) continue;
    const a = +day + start * 60_000, b = a + dur * 60_000;
    if (+t >= a && +t < b) return Math.floor(b / 1000);
  }
  return null;
}
function nextStart(sc, t = new Date()) {
  if (!sc?.enabled) return 0;
  const [sh, sm] = sc.start.split(":").map(Number);
  for (let k = 0; k <= 7; k++) {
    const day = new Date(t); day.setDate(day.getDate() + k); day.setHours(sh, sm, 0, 0);
    if (+day > +t && sc.days & (1 << day.getDay())) return Math.floor(day / 1000);
  }
  return 0;
}

function credSaved(data) {
  return builtinMock("ai", "GET", {}, data).then((a) => !!a?.stock_web?.credential_saved);
}

async function rates(data) {
  const base = { rules: [] };
  if (s.stock === "unsupported") return { ...base, state: "unsupported", message: "这台路由器的原厂固件没有提供按设备限速" };
  if (!(await credSaved(data))) return { ...base, state: "no_password", message: "还没保存原厂管理密码" };
  if (s.stock === "bad") return { ...base, state: "bad_password", message: "原厂管理密码不对或已经改过，请重新验证" };
  if (s.stock === "error") return { ...base, state: "error", message: "读取原厂限速失败：原厂页面没有响应" };
  if (!s.ratesRead) return { ...base, state: "unknown" };
  return {
    state: "ok", qos_enabled: s.qos, checked_at: s.ratesAt,
    rules: Object.entries(s.rules).map(([mac, r]) => ({ mac, ...r, source: s.policies[mac]?.rate_owned ? "panel" : "stock" })),
  };
}

function evaluate(mac, p, rule) {
  const t = now();
  const pause = s.pauses[mac];
  if (pause && pause > t) return { state: "paused", reason: `临时暂停上网，${hhmm(new Date(pause * 1000))} 恢复`, next: pause, block: true };
  const ov = s.overrides[mac];
  const restricts = p?.schedule?.enabled || p?.quota_gb;
  if (restricts && ov && ov > t) return { state: "override", reason: `已放行到 ${hhmm(new Date(ov * 1000))}，之后恢复限制`, next: ov };
  const end = schedActive(p?.schedule);
  const used = s.usage[mac] ?? 0;
  const over = p?.quota_gb && used >= p.quota_gb * 1e9;
  if (end) return { state: "scheduled", reason: `定时断网中，${hhmm(new Date(end * 1000))} 恢复`, next: end, block: true };
  if (over) return { state: "quota", reason: "今日流量已用完，次日 0 点恢复", next: midnight(), block: true };
  const next = nextStart(p?.schedule) || undefined;
  return rule ? { state: "limited", reason: "原厂限速生效中", next } : { state: "normal", next };
}

async function status(data) {
  seed(data);
  const r = await rates(data);
  const list = devicesOf(data);
  const protectedMacs = list.filter((d) => d.internal || d.is_mesh_node).map((d) => lc(d.mac));
  const usage = {};
  for (const [mac, bytes] of Object.entries(s.usage)) usage[mac] = { bytes: Math.round(bytes), known: true, since: midnight() - 86400 };
  const macs = new Set([...Object.keys(s.policies), ...r.rules.map((x) => x.mac), ...Object.keys(s.pauses).filter((m) => s.pauses[m] > now())]);
  const devices = [...macs].sort().map((mac) => {
    const p = s.policies[mac] ?? {};
    const rule = r.rules.find((x) => x.mac === mac);
    const v = evaluate(mac, p, rule);
    return {
      mac, schedule: p.schedule, quota_gb: p.quota_gb, rate: rule, state: v.state, reason: v.reason,
      next_change: v.next, override_until: s.overrides[mac] > now() ? s.overrides[mac] : undefined,
      pause_until: s.pauses[mac] > now() ? s.pauses[mac] : undefined, usage: usage[mac],
      access: v.block ? { ipv4: "applied", ipv6: "applied" } : undefined,
      random_mac: (parseInt(mac.slice(0, 2), 16) & 3) === 2, updated_at: p.updated_at,
    };
  });
  return {
    now: now(), clock_ok: true, time_zone: "UTC+8", operator_mac: s.operator || undefined,
    usage_note: "按每 10 秒的速率估算：子路由上报的 Wi-Fi 设备用实测速率，其余按连接数分摊宽带速率，误差可能较大。",
    devices, usage, protected: protectedMacs, rates: r,
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function policyMock(path, method, query, input, data) {
  seed(data);
  const rest = path.slice("device-policy".length).replace(/^\//, "");
  if (rest === "mock") {
    if (query.get("reset")) Object.assign(s, { seeded: false, policies: {}, rules: {}, overrides: {}, pauses: {}, usage: {}, ratesRead: false, qos: false });
    if (query.get("stock")) s.stock = query.get("stock");
    if (query.get("read")) s.ratesRead = true;
    return { stock: s.stock };
  }
  if (!rest && method === "GET") return status(data);
  if (rest === "rates" && method === "POST") {
    await wait(500);
    const r = await rates(data);
    if (r.state === "unknown") { s.ratesRead = true; s.ratesAt = now(); }
    const back = await rates(data);
    return back;
  }
  const [rawMac, action] = rest.split("/");
  const mac = lc(decodeURIComponent(rawMac || ""));
  if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) throw fail(400, "invalid_mac", "设备地址无效");
  const dev = devicesOf(data).find((d) => lc(d.mac) === mac);
  if (dev && (dev.internal || dev.is_mesh_node)) throw fail(403, "protected", "路由器和子路由不能设置管控，否则整个家里的网络都会受影响");
  const body = await input();
  if (action === "override" && method === "POST") {
    const p = s.policies[mac];
    if (!p?.schedule?.enabled && !p?.quota_gb) throw fail(409, "nothing_to_lift", "这台设备没有定时断网或流量配额，不需要放行");
    s.overrides[mac] = now() + 30 * 60;
    return status(data);
  }
  if (method === "DELETE") {
    const p = s.policies[mac];
    if (p?.rate_owned && !query.get("keep_rate")) {
      const r = await rates(data);
      if (r.state !== "ok" && r.state !== "unknown") throw fail(r.state === "unsupported" ? 501 : 412, r.state, r.message);
      await wait(400);
      delete s.rules[mac];
    }
    delete s.policies[mac];
    delete s.overrides[mac];
    return status(data);
  }
  if (method !== "PUT") throw fail(405, "method", "不支持");
  const next = { ...(s.policies[mac] ?? {}) };
  if (body.schedule) {
    const sc = body.schedule;
    if (sc.enabled && (!sc.days || sc.start === sc.end)) throw fail(400, "invalid_policy", sc.days ? "断网的开始和结束时间不能相同" : "请至少选择一天");
    next.schedule = sc;
  }
  if (body.quota_gb != null) next.quota_gb = Math.round(body.quota_gb * 10) / 10 || undefined;
  if (mac === s.operator && !body.confirm_self && evaluate(mac, next, null).block) {
    throw fail(409, "self_block", "这是你正在用的设备。保存后它会马上断网，这个页面也会打不开。确定要继续吗？");
  }
  if (body.rate) {
    const r = await rates(data);
    if (r.state === "unsupported") throw fail(501, "unsupported", r.message);
    if (r.state === "no_password" || r.state === "bad_password") throw fail(412, r.state, r.state === "no_password" ? "限速要通过原厂管理页面设置，请先验证原厂管理密码" : r.message);
    if (r.state === "error") throw fail(502, "stock_failed", r.message);
    const { up_mbps: up, down_mbps: down } = body.rate;
    if (up || down) {
      if (!s.qos && !body.enable_qos) throw fail(409, "qos_off", "原厂的 QoS 总开关现在是关着的，限速要它打开才生效。确认后会打开这个开关，其他设置不变。");
      if (body.enable_qos) s.qos = true;
      s.rules[mac] = { up_mbps: up, down_mbps: down };
      next.rate_owned = true;
    } else {
      delete s.rules[mac];
      next.rate_owned = false;
    }
    s.ratesRead = true;
    s.ratesAt = now();
    await wait(600);
  }
  next.updated_at = now();
  if (!next.schedule && !next.quota_gb && !next.rate_owned) delete s.policies[mac];
  else s.policies[mac] = next;
  return status(data);
}
