import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ipv6Only, wanLineState } from "../src/engine/wanState.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("a line is only called disconnected with evidence", () => {
  // Bases that report state.
  assert.equal(wanLineState({ up: true, state: "up" }, true), "up");
  assert.equal(wanLineState({ up: false, state: "down" }, true), "down");
  assert.equal(wanLineState({ up: false, state: "unknown" }, true), "unknown");
  // An older base's up:false proves nothing (WAN2 under policy routing).
  assert.equal(wanLineState({ up: false }), "unknown");
  assert.equal(wanLineState({ up: true }), "up");
  // A pulled cable is down whatever the base said.
  assert.equal(wanLineState({ up: true, state: "up" }, false), "down");
  assert.equal(wanLineState({ up: false }, false), "down");
  // An unknown port link changes nothing; nothing read at all is unknown.
  assert.equal(wanLineState({ up: false, state: "unknown" }, undefined), "unknown");
  assert.equal(wanLineState(undefined), "unknown");
  assert.equal(wanLineState({ up: false, state: "weird" }), "unknown");
});

test("IPv6-only lines are named, dual-stack ones are not", () => {
  assert.equal(ipv6Only(["ipv6"]), true);
  assert.equal(ipv6Only(["ipv4", "ipv6"]), false);
  assert.equal(ipv6Only(["ipv4"]), false);
  assert.equal(ipv6Only(undefined), false);
});

test("the overview card no longer derives 未连接 from up alone", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/features/overview/OverviewWanSection.tsx"), "utf8");
  assert.doesNotMatch(src, /!selected\.up/);
  assert.match(src, /lineState === "down" && [^\n]*未连接/);
  assert.match(src, /lineState === "unknown" && [^\n]*状态未知/);
});

test("telemetry keeps capability ports fresh on a page left open", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/engine/zteplusBridge.ts"), "utf8");
  assert.match(src, /refreshCapabilitiesIfOlder\(CAPS_TTL_MS\)/);
  assert.match(src, /state: typeof \(now\?\.state \?\? w\.state\)/);
});

test("every reason tooltip has an English entry", async () => {
  const { wanStateReasonText } = await import("../src/engine/wanState.ts");
  const en = fs.readFileSync(path.join(ROOT, "src/i18n/en.ts"), "utf8");
  for (const r of ["no_address", "no_carrier", "iface_missing", "iface_unconfirmed", "read_failed"]) {
    const zh = wanStateReasonText(r);
    assert.ok(zh, r);
    assert.ok(en.includes(JSON.stringify(zh) + ":"), zh);
  }
  assert.equal(wanStateReasonText("default_route"), undefined);
});
