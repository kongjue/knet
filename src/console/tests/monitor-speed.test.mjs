import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeRates } from "../src/engine/monitor.ts";
import { buildDualChartBars } from "../src/components/v5/primitives/chartBars.ts";
import { measureLanUpload } from "../src/features/speed/lanUpload.ts";

test("late overlapping telemetry cannot shorten the current series, but disjoint resets still apply", () => {
  const points = (...times) => times.map(at => ({ at, up: at, down: at }));
  const held = points(1, 2, 3, 4);
  assert.equal(mergeRates(held, points(1, 2)), held);
  assert.equal(mergeRates(held, points(2, 3)), held);
  assert.deepEqual(mergeRates(held, points(3, 4, 5)), points(1, 2, 3, 4, 5));
  assert.deepEqual(mergeRates(held, points(0)), points(0));
  assert.deepEqual(mergeRates(held, []), []);
});

test("narrow port chart reserves the newest measurement and label, without masking gaps", () => {
  const history = Array(288).fill(1);
  history[286] = 999;
  history[287] = 2;
  const { bars } = buildDualChartBars(history, [], 210, true, false);
  assert.equal(bars.at(-2).down, 999);
  assert.equal(bars.at(-1).down, 2);
  assert.equal(bars.at(-1).labelIndex, 287);
  history[287] = -1;
  assert.equal(buildDualChartBars(history, [], 210, true, false).bars.at(-1).measured, false);
  const fixed = buildDualChartBars(history, [], 210, true, false, true);
  assert.equal(fixed.bars.length, 288);
  assert.ok(fixed.bars.every((bar, i) => bar.labelIndex === i && bar.down === history[i]));
});

test("three concurrent upload workers aggregate hundreds of chunks into a bounded sample count", async () => {
  let now = 0;
  const workers = new Set();
  let pending = 0, peak = 0;
  const result = await measureLanUpload(new AbortController().signal, async (worker, data) => {
    workers.add(worker);
    assert.equal(data.byteLength, 2 << 20);
    peak = Math.max(peak, ++pending);
    await Promise.resolve();
    pending--;
    now += 5;
  }, () => {}, () => now);
  assert.equal(peak, 3);
  assert.equal(workers.size, 3);
  assert.ok(result.bytes >= 600 * (2 << 20));
  assert.ok(result.samples.length >= 14 && result.samples.length <= 16);
  assert.equal(result.truncated, false);
  assert.equal(result.mbps, +((result.bytes * 8) / 1000 / now).toFixed(1));
});

test("upload abort, timeout and rejected requests release all workers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const reason of ["abort", "timeout", "reject"]) {
    const ctrl = new AbortController();
    let active = 0;
    const done = measureLanUpload(ctrl.signal, async (worker, _, signal) => {
      if (reason === "reject" && worker === 0) throw Error("HTTP 403");
      active++;
      await new Promise(resolve => signal.addEventListener("abort", resolve, {once:true}));
      active--;
    }, () => assert.fail("no completed chunks"));
    if (reason === "abort") ctrl.abort();
    if (reason === "timeout") t.mock.timers.tick(3800);
    const result = await done;
    assert.equal(result.truncated, true);
    assert.equal(result.mbps, null);
    assert.equal(result.failure?.message, reason === "reject" ? "HTTP 403" : undefined);
    assert.equal(active, 0);
  }
});
