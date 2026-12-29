import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";

// The base's built-in recovery page, loaded the way the router serves it.
const RESCUE = new URL("../../src/zteplus/web/rescue/", import.meta.url);
const HAS_RESCUE = fs.existsSync(new URL("index.html", RESCUE));

const replies = {
  "auth/state": { authenticated: true, csrf_token: "t", model: "Test router" },
  status: { version: "2.3.7", product_version: "0.8.0" },
  "system/doctor": { checks: [{ id: "wan", status: "ok" }, { id: "dns", status: "ok" }] },
  "console-ui": {
    active: { id: "knet-console", version: "0.8.1", revision: 2 },
    options: [{ id: "knet-console", name: "KNet Console", version: "0.8.2", revision: 3, compatible: true, confirmed: false }],
  },
  rpkg: { items: [{ id: "knet-console", manifest: { console: {} }, previous_version: "0.8.1" }] },
  "system/snapshots": { snapshots: [] },
};

async function openRescue(guided = false) {
  const window = new Window({
    url: "http://router.test/" + (guided ? "#install-knet-console" : ""),
    settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true, disableJavaScriptFileLoading: true },
  });
  // Slow answers, so that two refreshes are in flight at once.
  window.fetch = async (url) => {
    const path = String(url).replace(/^.*\/api\/v1\//, "").replace(/\?.*/, "");
    await new Promise((r) => setTimeout(r, 5 + Math.random() * 20));
    if (!(path in replies)) return new window.Response("{}", { status: 404 });
    return new window.Response(JSON.stringify(replies[path]), { headers: { "Content-Type": "application/json" } });
  };
  window.document.write(fs.readFileSync(new URL("index.html", RESCUE), "utf8"));
  const script = window.document.createElement("script");
  script.textContent = fs.readFileSync(new URL("rescue.js", RESCUE), "utf8") + "\nwindow.__refresh=refresh; window.__install=installConsole";
  window.document.body.append(script);
  const doc = window.document;
  for (let i = 0; i < 200 && !(doc.querySelector("#base .item") && doc.querySelector("#ui .item")); i++) await new Promise((r) => setTimeout(r, 10));
  return window;
}

const texts = (doc, sel) => [...doc.querySelectorAll(sel)].filter((b) => !b.hidden).map((b) => b.textContent.trim());

test("online console install requires consent and a verified, matching publisher", { skip: !HAS_RESCUE && "standalone checkout without sibling base rescue page" }, async () => {
  const w = await openRescue(true);
  try {
    const d = w.document;
    assert.ok(d.querySelector("#install-console"));
    assert.equal(d.querySelector("dialog").open, false);
    const asset = { name: "knet-console-0.8.2.kpkg", id: 42, arch_match: true, fits_storage: true };
    const release = { assets: [asset] };
    const installed = { id: "knet-console", signature_status: "verified", publisher: "fixture", manifest: { version: "0.8.2" } };
    const option = { ...replies["console-ui"].options[0], signature: "verified", publisher: "different", needs_password: true };
    const writes = [];
    w.fetch = async (url, init) => {
      const path = url.split("/api/v1/")[1];
      let result = replies[path];
      if (path === "rpkg/market") {
        assert.equal(init.headers["X-CSRF-Token"], "t");
        const body = JSON.parse(init.body);
        assert.equal(body.repo, "kongjue/knet-console");
        if (body.install) writes.push(body);
        result = body.install ? installed : release;
      }
      if (path === "console-ui") result = { options: [option] };
      if (path === "console-ui/trial") writes.push("trial");
      return new w.Response(JSON.stringify(result ?? {}));
    };
    const dialog = d.querySelector("dialog");
    const answer = async (value) => {
      for (let i=0; i<100 && !dialog.open; i++) await new Promise(resolve=>setTimeout(resolve, 5));
      assert.equal(dialog.open, true);
      assert.equal(dialog.querySelector("button").type, "button");
      assert.equal(dialog.querySelector(".primary").type, "submit");
      dialog.close(value);
    };
    asset.fits_storage = false;
    await assert.rejects(w.__install());
    asset.fits_storage = true;
    release.assets.push({...asset, id: 43});
    await assert.rejects(w.__install());
    release.assets.pop();
    let pending = w.__install();
    await answer("");
    await pending;
    assert.deepEqual(writes, []);
    pending = w.__install();
    await answer("ok");
    await assert.rejects(pending);
    assert.deepEqual(writes, [{repo:"kongjue/knet-console",package:42,key:0,install:true,storage:"internal"}]);
    option.publisher = installed.publisher;
    installed.signature_status = "unsigned";
    pending = w.__install();
    await answer("ok");
    await assert.rejects(pending);
    installed.signature_status = "verified";
    pending = w.__install();
    await answer("ok");
    await answer("");
    await pending;
    assert.equal(dialog.querySelector("input").required,true);
    assert.equal(writes.includes("trial"),false);
  } finally {
    await w.happyDOM.close();
  }
});

test("rescue page: overlapping refreshes draw each section once", { skip: !HAS_RESCUE && "standalone checkout without sibling base rescue page" }, async () => {
  const window = await openRescue();
  const doc = window.document;
  try {
    const before = { actions: texts(doc, "#actions button"), ui: doc.querySelectorAll("#ui .item").length, base: doc.querySelectorAll("#base .item").length };
    assert.equal(before.ui, 1);
    assert.equal(before.base, 1);
    await Promise.all([window.__refresh(), window.__refresh(), window.__refresh()]);
    assert.deepEqual(texts(doc, "#actions button"), before.actions);
    assert.equal(doc.querySelectorAll("#ui .item").length, 1);
    assert.equal(doc.querySelectorAll("#base .item").length, 1);
    assert.equal(doc.querySelectorAll("#health b").length, 3);
  } finally {
    await window.happyDOM.close();
  }
});
