// Offline scenarios: leave blank or enter wifi.demo.com, line.demo.com,
// dns.demo.com, filter.demo.com, www.google.com, site.demo.com or node.demo.com.
let busy = false;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const action = (label, route) => ({ label, route });
const cases = {
  ok: ["ok", "没有发现网络问题", "路由器能连到网站。如果网页仍打不开，请换个浏览器试试。"],
  wifi: ["wifi", "Wi-Fi 信号偏弱", "靠近接入点再试一次，看看网页能不能打开。", action("查看信号", "/clients")],
  line: ["line", "当前宽带已断开", "另一条宽带能用，可以切换出口再试。", action("查看宽带出口", "/clients"), action("检查宽带", "/settings?tab=wan")],
  dns: ["dns", "路由器没能解析这个网址", "上游 DNS 能查到地址，请检查路由器的 DNS 设置。", action("查看 DNS", "/dns?tab=resolver")],
  filter: ["filter", "这个网站被过滤规则拦截了", "请核对命中的规则，确认可信后再加入白名单。", action("查看规则与名单", "/dns?tab=lists")],
  abroad: ["proxy", "这台设备没走代理", "这是海外服务，直连没有成功。可以检查代理设备名单。", action("查看代理设备", "/proxy")],
  site: ["site", "只有这个网站没连上", "国内测试站能连通。请核对网址，或稍后再试。"],
  node: ["proxy", "代理节点测试失败", "请检查代理是否运行，或换个节点再试。", action("查看代理", "/proxy")],
  offline: ["device", "这台设备不在线", "请先确认设备已开机并连上家里的网络。", action("查看设备", "/clients")],
};

export async function diagnoseMock(req, res, input, send, devices) {
  if (req.method !== "POST") return send(405, {});
  if (busy) return send(409, { message: "已有网络检查正在进行，请稍后再试" });
  let url;
  try {
    const target = (await input());
    const raw = target.target || "www.baidu.com";
    url = new URL(raw.includes("://") ? raw : "https://" + raw);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || !["", "80", "443"].includes(url.port)
      || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) || /\.(lan|local|internal|localhost|arpa)$/i.test(url.hostname)) throw new Error();
    const chosen = devices.find(d => target.device ? d.mac?.toLowerCase() === target.device.toLowerCase() : d.online && !d.internal && !d.is_mesh_node);
    const host = url.hostname;
    const demo = /^(wifi|line|dns|filter|site|node)\./.exec(host)?.[1] ?? (/\b(google|github|youtube)\.com$/.test(host) ? "abroad" : "ok");
    const key = chosen && !chosen.online ? "offline" : demo;
    const [cause, title, detail, ...actions] = cases[key];
    const checks = [];
    const add = (id, status, summary, value) => checks.push({ id, status, summary, value });
    if (key === "offline") add("device", "bad", "设备离线");
    else {
      add("device", "ok", "设备在线");
      add("ap", key === "wifi" ? "warn" : "ok", key === "wifi" ? "Wi-Fi 信号偏弱" : "接入点", key === "wifi" ? "客厅 · 5 GHz · -81 dBm" : "客厅 · 5 GHz · -53 dBm");
      add("ping", "running", "正在测试设备延迟");
      add("ping", "ok", "设备延迟与丢包", "3.2 ms · 0/3");
    }
    add("line", "running", "正在检查宽带");
    add("route", "ok", "宽带出口", "WAN1");
    if (key === "line") add("line", "bad", "宽带未连接", "WAN1");
    else add("line", "ok", "国内测试站可达", "WAN1 · 17.1 ms");
    add("line", "ok", "国内测试站可达", "WAN2 · 24.3 ms");
    add("dns", "running", "正在检查 DNS 与过滤");
    if (key === "filter") add("filter", "bad", "命中过滤列表", "#1 AWAvenue");
    else {
      add("filter", "ok", "未被过滤规则拦截");
      add("dns", key === "dns" ? "warn" : "ok", key === "dns" ? "本地 DNS 没查到地址" : "本地 DNS 解析成功", "4.0 ms");
      add("upstream", "ok", "上游 DNS 解析成功", "9.4 ms");
    }
    if (["filter", "dns", "line"].includes(key)) add("site", "skip", "未尝试直连", host);
    else {
      if (key === "abroad") add("proxy", "skip", "这台设备没走代理");
      if (key === "node") add("node", "bad", "代理节点测试失败");
      add("site", "running", "正在连接网站");
      if (["site", "abroad"].includes(key)) add("site", "bad", "网站直连失败", host);
      else add("site", "ok", "网站端口可达", host + ":" + (url.port || (url.protocol === "http:" ? "80" : "443")) + " · 28.1 ms");
    }
    const report = { device: chosen?.mac, host, overall: key === "ok" ? "ok" : key === "wifi" ? "warn" : "bad",
      verdict: { cause, title, detail, actions }, checks: checks.filter(c => c.status !== "running") };
    if (!req.headers.accept?.includes("application/x-ndjson")) return send(200, report);
    busy = true;
    res.setHeader("content-type", "application/x-ndjson; charset=utf-8");
    for (const check of checks) {
      if (res.destroyed) return;
      res.write(JSON.stringify(check) + "\n");
      await wait(check.status === "running" ? 480 : 65);
    }
    res.end(JSON.stringify(report) + "\n");
  } catch {
    if (!res.headersSent) return send(400, { message: "请输入公网域名或网址，仅支持 80 和 443 端口" });
  } finally {
    busy = false;
  }
}
