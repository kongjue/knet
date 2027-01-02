// KNet three-step flow checks against the embedded page with in-memory DOM,
// timers and HTTP responses. No network, file or router access.
"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const html = fs.readFileSync(__dirname + "/../ui/index.html", "utf8");
const app = fs.readFileSync(__dirname + "/../ui/app.js", "utf8");
const tick = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

function element(tag, attrs = "") {
  const handlers = {};
  const fields = Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
  return {
    tag, id: fields.id || "", value: fields.value || "", style: {}, dataset: {}, children: [],
    hidden: /\bhidden\b/.test(attrs), checked: /\bchecked\b/.test(attrs), disabled: /\bdisabled\b/.test(attrs),
    classList: { add() {}, remove() {}, toggle() {} },
    set textContent(value) { this.children = []; this.text = value; },
    get textContent() { return (this.text || "") + this.children.map(c => c.textContent).join(""); },
    getAttribute(key) { return fields[key]; },
    setAttribute(key, value) { fields[key] = value; },
    removeAttribute(key) { delete fields[key]; },
    appendChild(child) { this.children.push(child); },
    addEventListener(type, fn) { (handlers[type] ||= new Set()).add(fn); },
    removeEventListener(type, fn) { handlers[type] && handlers[type].delete(fn); },
    // Like a real browser, a disabled button does not deliver clicks.
    fire(type = "click") { if (type === "click" && this.disabled) return; for (const fn of handlers[type] || []) fn({ target: this, preventDefault() {} }); },
    focus() {}, scrollIntoView() {}, closest() { return null; },
    showModal() { this.open = true; },
    close(value) { this.open = false; if (value !== undefined) this.returnValue = value; this.fire("close"); },
  };
}

const profiles = [
  { id: "sr1010", display_name: "中兴星云 MAX（ZXSLC SR1010）", support_tier: "full" },
  { id: "sr7410", display_name: "中兴问天 BE7200 Pro+（ZXSLC SR7410）", support_tier: "full" },
  { id: "e2631", display_name: "中兴巡天 AX3000（ZXHN E2631）", support_tier: "lite_beta" },
];

async function page(model, opts = {}) {
  const all = [...html.matchAll(/<([a-z0-9]+)\b([^>]*)>/g)].map(m => element(m[1], m[2]));
  const get = id => all.find(el => el.id === id);
  const document = element("document");
  document.body = element("body");
  document.getElementById = get;
  document.createElement = element;
  document.querySelector = () => null;
  document.querySelectorAll = selector => {
    if (selector.startsWith("#")) return [get(selector.slice(1))].filter(Boolean);
    const m = /^(\w*)(?:\[([\w-]+)(?:="([^"]+)")?\])?$/.exec(selector);
    if (!m) return [];
    return all.filter(el => (!m[1] || el.tag === m[1]) && (!m[2] ||
      (m[3] ? el.getAttribute(m[2]) === m[3] : el.getAttribute(m[2]) !== undefined)));
  };
  const window = element("window");
  window.location = { search: opts.guided ? "?guided=1" : "", protocol: "http:" };
  const calls = [];
  const count = p => calls.filter(c => c === p).length;
  const inspect = { host: "fixture.invalid", profile_id: model, support_tier: profiles.find(p => p.id === model).support_tier,
    web_ok: true, firmware: "V1.0.0.2B7.8000", ssh: { open: true, authenticated: true }, telnet: { enabled: false },
    zteplus: { installed: false }, plugin_free_bytes: 41943040, warnings: [] };
  let backups = [];
  async function fetch(path, o) {
    calls.push(path);
    let response = { ok: true };
    switch (path) {
      case "/api/status": response = { ok: true, running: false, online_updates: !!opts.online, profiles }; break;
      case "/api/profile": response.data = { host: "fixture.invalid", has_saved_password: !!opts.guided, auto_check_update: false }; break;
      case "/api/capabilities": response.platform = "windows"; response.can_open_dir = true; break;
      case "/api/artifacts": response.data = []; break;
      case "/api/backups": response.data = backups; break;
      case "/api/connect":
        response.data = inspect;
        if (opts.guided && count(path) === 1) response.backup = {dir:"/vault/verified",verified:true,clean_stock:true};
        break;
      case "/api/inspect": response.data = inspect; break;
      case "/api/backup":
        backups = [{ rel_path: "b/1", dir_name: "1", verified: true, same_device: true, clean_stock: true, sha256: "ab".repeat(32), created_at: "2026-12-29T00:00:00Z" }];
        response.data = { dir: "/w/backups/1", sha256: "ab".repeat(32), verified: true, clean_stock: true };
        break;
      case "/api/restore/plan": response.data = { channel: "ssh", summary: "plan" }; break;
      case "/api/config": break;
      case "/api/discover": if (opts.guided) response.data = {default_zteplus_xz:"/fixture/knet-arm64.xz"}; break;
      case "/api/install/preview":
        response.data = {official:true,version:"0.8.2+123",size:1234,sha256:(opts.changed && count(path)>1?"ff":"ab").repeat(32)};
        break;
      case "/api/updates/check": throw new Error("update check must not run without a release source");
      case "/api/install": response = { ok: false, error: "fixture" }; break;
      default: throw new Error("unexpected request: " + path);
    }
    return { ok: true, json: async () => response };
  }
  const timers = [];
  vm.runInNewContext(app, { document, window, location: window.location, EventSource: class {},
    fetch, setTimeout: (fn, delay) => timers.push({ fn, delay }), setInterval() {}, clearTimeout() {} }, { timeout: 1000 });
  document.fire("DOMContentLoaded");
  await tick();
  if (opts.guided) assert.equal(count("/api/connect"),0,"guided startup must not use a saved password");
  get("gatePassword").value = "fixture";
  get("connect-form").fire("submit");
  await tick(8);
  return { get, count, calls, inspect };
}

(async () => {
  for (const changed of [false,true]) {
    const { get, count } = await page("sr1010", {guided:true,changed});
    assert.equal(get("kn-view-install").hidden,false);
    assert.match(get("kn-install-summary").textContent,/vault/);
    assert.equal(count("/api/install/preview"),1);
    assert.equal(get("kn-install-run").disabled,true);
    get("kn-reboot-ack").checked=true;
    get("kn-reboot-ack").fire("change");
    get("kn-install-run").fire();
    await tick(10);
    if (changed) {
      assert.equal(get("kn-view-fail").hidden,false);
      assert.match(get("kn-fail-error").textContent,/已变化/);
    } else {
      assert.equal(get("confirm-dialog").open,true);
      get("confirm-dialog").close("cancel");
      await tick(6);
      get("btn-switch-conn").fire();
      get("gatePassword").value="fixture";
      get("connect-form").fire("submit");
      await tick(8);
      get("kn-device-next").fire();
      assert.equal(get("kn-backup-next").disabled,true,"same address does not prove the device is unchanged");
    }
    assert.equal(count("/api/install"),0);
  }
  // 1) Verified SR1010: device step can continue, but install is gated by a backup.
  {
    const { get, count } = await page("sr1010");
    assert.equal(count("/api/updates/check"), 0, "no update check without a release source");
    assert.equal(get("kn-flow").hidden, false);
    assert.equal(get("workbench").hidden, true);
    assert.match(get("kn-device-verdict").textContent, /可以安装 KNet 基座/);
    assert.equal(get("kn-unverified-wrap").hidden, true);
    assert.equal(get("kn-device-next").disabled, false);
    get("kn-device-next").fire();
    assert.equal(get("kn-view-backup").hidden, false);
    assert.match(get("kn-backup-status").textContent, /还没有这台路由器的有效备份/);
    assert.equal(get("kn-backup-next").disabled, true, "no backup -> cannot continue");
    get("kn-backup-next").fire();
    assert.equal(get("kn-view-install").hidden, true, "install step must stay closed without a backup");
    assert.equal(count("/api/install"), 0);
    // Back from step 3 is impossible too: the install button itself stays disabled.
    assert.equal(get("kn-install-run").disabled, true);
    get("kn-backup-run").fire();
    await tick(10);
    assert.equal(count("/api/backup"), 1);
    assert.match(get("kn-backup-status").textContent, /备份已完成/);
    assert.equal(get("kn-backup-next").disabled, false);
    get("kn-backup-next").fire();
    assert.equal(get("kn-view-install").hidden, false);
    assert.match(get("kn-online-note").textContent, /在线更新尚未开放，请使用本地安装包/);
    get("kn-reboot-ack").checked = true;
    get("kn-reboot-ack").fire("change");
    assert.equal(get("kn-install-run").disabled, true, "no package and online off -> cannot install");
    assert.equal(count("/api/install"), 0);
  }

  // 2) Other full-tier model: "KNet 未在此机型验证" needs the extra confirmation.
  {
    const { get } = await page("sr7410");
    assert.match(get("kn-device-verdict").textContent, /KNet 未在此机型验证/);
    assert.equal(get("kn-unverified-wrap").hidden, false);
    assert.equal(get("kn-device-next").disabled, true);
    get("kn-unverified-ack").checked = true;
    get("kn-unverified-ack").fire("change");
    assert.equal(get("kn-device-next").disabled, false);
  }

  // 3) Advanced install on an unverified model asks again in a dialog; cancel = no request.
  {
    const { get, count } = await page("sr7410", { online: true });
    get("btn-kn-advanced").fire();
    assert.equal(get("workbench").hidden, false);
    get("btn-quick-full").fire();
    await tick();
    assert.equal(get("confirm-dialog").open, true);
    assert.match(get("dialog-title").textContent, /KNet 未在此机型验证/);
    get("confirm-dialog").close("cancel");
    await tick(6);
    assert.equal(count("/api/install"), 0);
  }

  // 4) Lite model: stop at the connect step, advanced backup and restore still work.
  {
    const { get, count } = await page("e2631");
    assert.match(get("kn-device-verdict").textContent, /不支持 KNet 基座/);
    assert.match(get("kn-device-verdict").textContent, /ARM64 完整版/);
    assert.equal(get("kn-device-next").hidden, true);
    assert.equal(get("kn-device-advanced").hidden, false);
    get("kn-device-advanced").fire();
    assert.equal(get("workbench").hidden, false);
    get("btn-backup-current").fire();
    await tick(10);
    assert.equal(count("/api/backup"), 1, "advanced backup reaches /api/backup");
    const std = get("card-restore").tag && [...html.matchAll(/data-action="restore-standard"/g)].length;
    assert.ok(std >= 1);
  }

  // 5) Online install from the advanced area is refused in the UI when no source is configured.
  {
    const { get, count } = await page("sr1010");
    get("btn-kn-advanced").fire();
    get("btn-quick-full").fire();
    await tick(10);
    assert.equal(count("/api/install"), 0);
    assert.match(get("run-badge").textContent, /在线更新尚未开放/);
  }

  // 6) Restore entry on the first screen leads to the restore card after connecting.
  {
    const { get } = await page("sr1010");
    get("kn-goto-restore").fire();
    assert.equal(get("workbench").hidden, false);
    assert.equal(get("panel-advanced").hidden, false);
  }

  // 7) Wizard copy hygiene: wired hint for SR1010, password distinction, no cloud-drive backup nudge, no glued CJK/ASCII.
  assert.match(html, /星云 MAX 无内置 Wi-Fi，请用网线直连 LAN 口/);
  assert.match(html, /与 KNet 面板密码、Wi-Fi 密码不同/);
  assert.doesNotMatch(html, /到电脑或网盘/);
  assert.match(html, /请勿直接上传网盘/);
  assert.doesNotMatch(app, /KNet Console[\u4e00-\u9fff]/);
  assert.doesNotMatch(app, /KNet 基座 [\u4e00-\u9fff]/);
  assert.doesNotMatch(app, /Lite 轻量版 安装包/);
  assert.match(html, /打开 KNet 管理面板/);
  assert.match(html, /\/ui\/rescue/);
  assert.doesNotMatch(app, /#install-knet-console/);
  console.log("knet flow ok");
})().catch(err => { console.error(err); process.exitCode = 1; });
