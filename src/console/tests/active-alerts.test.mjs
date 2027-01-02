import assert from "node:assert/strict";
import test from "node:test";
import { activeFromAlertList, alertsView, groupIssues, issueLabel } from "../src/engine/activeAlerts.ts";
import { historyEntry } from "../src/engine/historyEvents.ts";

const feed = (object, level = "warn") => ({ code: `${object}_feed_error`, kind: "feed_error", object, level, message: "过滤列表更新失败", forS: 60 });
const fault = (id, object, time) => ({ id, level: "warn", code: `${object}_feed_error`, message: "过滤列表更新失败", time });
const clear = (id, object, time) => ({ id, level: "info", code: `${object}_feed_error_recovered`, message: "已恢复 · 过滤列表更新失败", time });

const view = (activeAlerts, freshness = "live", alerts = []) => alertsView({ alerts, activeAlerts }, freshness);
const texts = (v) => (v.state === "issues" ? v.issues.map((i) => i.text) : v.state);

test("fault, then recovery: the home page goes from the fault to all well", () => {
  assert.deepEqual(texts(view([feed("adblock")])), ["过滤列表更新失败"]);
  assert.equal(view([]).state, "ok");
});

test("several objects of one kind merge into one line, partial recovery counts down", () => {
  assert.deepEqual(texts(view([feed("adblock"), feed("adblock2"), feed("adblock3")])), ["3 个过滤列表更新失败"]);
  const two = view([feed("adblock"), feed("adblock3")]);
  assert.deepEqual(texts(two), ["2 个过滤列表更新失败"]);
  assert.deepEqual(two.issues[0].objects, ["adblock", "adblock3"]);
});

test("a fault after a recovery is shown again", () => {
  const list = [fault("1", "adblock", "2026-12-29T10:00:00Z"), clear("2", "adblock", "2026-12-29T10:05:00Z"), fault("3", "adblock", "2026-12-29T10:09:00Z")];
  assert.deepEqual(texts(view(undefined, "live", list)), ["过滤列表更新失败"]);
  assert.deepEqual(texts(view([feed("adblock")], "live", list)), ["过滤列表更新失败"]);
});

test("the base's own answer wins over the alert list", () => {
  // The list still holds the old faults; the base says nothing is open.
  const list = [fault("1", "adblock", "2026-12-13T00:01:33Z"), fault("2", "adblock2", "2026-12-13T00:01:33Z")];
  assert.equal(view([], "live", list).state, "ok");
});

test("old base, clock step: faults stamped 12-13 after boot, recoveries 12-29, all closed by code", () => {
  const list = [
    fault("a", "adblock", "2026-12-13T00:01:33Z"), fault("b", "adblock2", "2026-12-13T00:01:33Z"), fault("c", "adblock3", "2026-12-13T00:01:33Z"),
    clear("d", "adblock", "2026-12-29T10:31:41Z"), clear("e", "adblock2", "2026-12-29T10:31:41Z"), clear("f", "adblock3", "2026-12-29T10:31:41Z"),
  ];
  assert.equal(view(undefined, "live", list).state, "ok");
  // The other way round in time: a recovery stamped before its fault still closes it, because order counts.
  const stepped = [fault("a", "adblock", "2026-12-29T10:00:00Z"), clear("b", "adblock", "2026-12-13T00:01:00Z")];
  assert.equal(view(undefined, "live", stepped).state, "ok");
  // And a later fault stamped in the past is still open.
  const reopened = [clear("a", "adblock", "2026-12-29T10:00:00Z"), fault("b", "adblock", "2026-12-13T00:01:00Z")];
  assert.deepEqual(texts(view(undefined, "live", reopened)), ["过滤列表更新失败"]);
});

test("old base: partial recovery and merged lines", () => {
  const list = [fault("a", "adblock", "t"), fault("b", "adblock2", "t"), fault("c", "adblock3", "t"), clear("d", "adblock2", "t")];
  const active = activeFromAlertList(list);
  assert.deepEqual(active.map((a) => a.object), ["adblock", "adblock3"]);
  assert.deepEqual(texts(view(undefined, "live", list)), ["2 个过滤列表更新失败"]);
  // Info events are not faults; one-off warnings without a recovery stay.
  const mixed = [{ id: "x", level: "info", code: "ai_mutation", message: "[AI] x", time: "t" }, { id: "y", level: "error", code: "iptables_unsupported", message: "iptables 不可用", time: "t" }];
  const v = view(undefined, "live", mixed);
  assert.deepEqual(texts(v), ["iptables 不可用"]);
  assert.equal(v.issues[0].severity, "critical");
});

test("base restart: not checked yet is not all well, then the list is rebuilt", () => {
  assert.equal(view(null).state, "checking");
  assert.deepEqual(texts(view([feed("adblock2")])), ["过滤列表更新失败"]);
});

test("no alerts at all is all well", () => {
  assert.equal(view(undefined, "live", []).state, "ok");
  assert.equal(view([]).state, "ok");
});

test("not read yet or read failed never says all well", () => {
  assert.equal(alertsView(undefined, "connecting").state, "checking");
  assert.equal(alertsView(undefined, "stale").state, "unavailable");
  assert.equal(view([], "stale").state, "unavailable");
  assert.equal(view([], "connecting").state, "checking");
  assert.equal(view(null, "stale").state, "unavailable");
  // Known faults stay visible, marked as possibly old.
  const v = view([feed("adblock")], "stale");
  assert.equal(v.state, "issues");
  assert.equal(v.stale, true);
});

test("paused or missing readings cannot give an all-clear", () => {
  assert.equal(view([], "paused").state, "unavailable");
  assert.equal(view([feed("adblock")], "paused").stale, true);
  assert.notEqual(alertsView({}, "live").state, "ok");
});

test("identify affected slots on both home screens", () => {
  const label = (...ids) => issueLabel(groupIssues(ids.map(id => feed(id)))[0]);
  assert.equal(label("adblock"), "过滤列表 1 更新失败");
  assert.equal(label("adblock12", "adblock2", "adblock"), "3 个过滤列表更新失败（列表 1, 2, 12）");
  assert.equal(label("unknown"), "过滤列表更新失败");
});

test("errors sort first; different kinds stay apart", () => {
  const issues = groupIssues([feed("adblock"), { code: "access_failed", kind: "access_failed", level: "error", message: "设备上网限制恢复失败", forS: 5 }]);
  assert.deepEqual(issues.map((i) => i.kind), ["access_failed", "feed_error"]);
});

test("time machine keeps both the fault and the recovery", () => {
  const down = historyEntry({ id: "1", ts: 1, kind: "alert", code: "adblock2_feed_error", family: "feed_error", object: "adblock2", level: "warn", text: "过滤列表更新失败" });
  const up = historyEntry({ id: "2", ts: 2, kind: "alert_clear", code: "adblock2_feed_error", family: "feed_error", object: "adblock2", level: "info", text: "过滤列表更新失败" });
  assert.equal(down.audit.summary, "过滤列表 2 更新失败");
  assert.equal(down.audit.level, "warn");
  assert.equal(up.audit.summary, "过滤列表 2 恢复更新");
  assert.equal(up.audit.level, "notice");
  const other = historyEntry({ id: "3", ts: 3, kind: "alert_clear", code: "dns_down", family: "dns_down", level: "info", text: "本地 DNS 监听异常" });
  assert.equal(other.audit.summary, "已恢复：本地 DNS 监听异常");
  assert.equal(historyEntry({ id: "4", ts: 4, kind: "alert", code: "adblock_feed_error", family: "feed_error", object: "adblock", level: "warn" }).audit.summary, "过滤列表 1 更新失败");
});
