import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  WAN_HISTORY_SLOTS,
  WAN_HISTORY_STEP_MS,
  WAN_LIVE_MAX_POINTS,
  buildFixed24hAxis,
  buildFixed24hChart,
  buildLiveWanChart,
  createTimeZoneFormatter,
  formatSampleCoverage,
  wanHistory,
} from "../src/features/overview/wanHistory.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const trMock = (tpl, ...args) =>
  args.reduce((acc, v, i) => acc.replace(`{${i}}`, String(v)), tpl);

const now = Date.parse("2026-12-30T12:00:00Z");
const point = (bucketsAgo, rx_bps = 1e6, tx_bps = 2e6) => ({
  at: new Date(now - bucketsAgo * WAN_HISTORY_STEP_MS).toISOString(),
  rx_bps,
  tx_bps,
});
const readDual = (a, b, refNow = now) =>
  wanHistory(
    [
      { name: "ETH0", link: true, rx_bps: 0, tx_bps: 0, rates_valid: true, errors: 0, history: a },
      { name: "eth1", link: true, rx_bps: 0, tx_bps: 0, rates_valid: true, errors: 0, history: b },
      { name: "eth2", link: true, rx_bps: 0, tx_bps: 0, rates_valid: true, errors: 0, history: [point(1, 9e9, 9e9)] },
    ],
    new Set(["eth0", "eth1"]),
    refNow,
  );

test("full 24h rolling window maps all 288 slots without range switching", () => {
  const day = Array.from({ length: 288 }, (_, i) => point(i + 1, 10e6, 5e6));
  const res = readDual(day, day);
  assert.equal(res.slots.length, WAN_HISTORY_SLOTS);
  assert.equal(res.count, 288);
  assert.equal(res.expected, 288);
  assert.equal(res.end, now);
  assert.equal(res.start, now - 288 * WAN_HISTORY_STEP_MS);
  assert.equal(res.peakDown, 20);
  assert.equal(res.peakUp, 10);

  const fmtUtc = createTimeZoneFormatter("UTC");
  const desktop = buildFixed24hChart(
    [
      { name: "eth0", link: true, rx_bps: 0, tx_bps: 0, rates_valid: true, errors: 0, history: day },
      { name: "eth1", link: true, rx_bps: 0, tx_bps: 0, rates_valid: true, errors: 0, history: day },
    ],
    new Set(["eth0", "eth1"]),
    now,
    { compact: false, loaded: true, failed: false, translate: trMock, fmt: fmtUtc },
  );
  assert.equal(desktop.down.length, 288);
  assert.equal(desktop.up.length, 288);
  assert.deepEqual(desktop.labels, ["昨日 12:00", "18:00", "00:00", "06:00", "12:00"]);
  assert.equal(desktop.coverage, "");
  assert.equal(desktop.notice, "");
  assert.equal(desktop.span, "5 分钟均值 · 288/288");

  const mobile = buildFixed24hChart(
    [
      { name: "eth0", link: true, rx_bps: 0, tx_bps: 0, rates_valid: true, errors: 0, history: day },
      { name: "eth1", link: true, rx_bps: 0, tx_bps: 0, rates_valid: true, errors: 0, history: day },
    ],
    new Set(["eth0", "eth1"]),
    now,
    { compact: true, loaded: true, failed: false, translate: trMock, fmt: fmtUtc },
  );
  assert.equal(mobile.down.length, 288);
  assert.deepEqual(mobile.labels, ["昨日 12:00", "20:00", "04:00", "12:00"]);
});

test("dual WAN intersects exact timestamps once per WAN and rejects misaligned/LAN samples", () => {
  const res = readDual(
    [point(1, 1e6, 2e6), point(1, 1e6, 2e6), point(2, 5e6, 5e6), point(3, 4e6, 4e6)],
    [point(1, 2e6, 3e6), point(1, 2e6, 3e6), point(2.999, 4e6, 4e6)],
  );
  assert.equal(res.count, 1);
  assert.deepEqual(res.slots.filter(Boolean), [{ at: now - 300_000, down: 3, up: 5 }]);
  assert.equal(res.slots[287]?.down, 3);
  assert.equal(res.slots[286], null);

  // Missing WAN2 entirely must not emit partial WAN1-only sum
  assert.equal(readDual([point(1)], []).count, 0);
});

test("sparse < 24h sampling keeps unobserved leading/interior/trailing slots null without stretching", () => {
  // Samples only at 6 buckets ago (0 Mbps real zero) and 4 buckets ago (normal traffic), leaving 0..281 and 283 and 285..287 blank
  const sparse = [point(6, 0, 0), point(4, 12e6, 4e6)];
  const fmtSh = createTimeZoneFormatter("Asia/Shanghai");
  const model = buildFixed24hChart(
    [
      { name: "eth0", link: true, rx_bps: 0, tx_bps: 0, rates_valid: true, errors: 0, history: sparse },
    ],
    new Set(["eth0"]),
    now,
    { compact: true, loaded: true, failed: false, translate: trMock, fmt: fmtSh },
  );
  assert.equal(model.down.length, 288);
  assert.equal(model.count, 2);
  // Leading slots before first sample stay -1 (blank)
  for (let i = 0; i < 282; i++) assert.equal(model.down[i], -1);
  // Real zero sample at slot 282 is 0, NOT -1
  assert.equal(model.down[282], 0);
  assert.equal(model.up[282], 0);
  // Interior hole at slot 283 stays -1 (blank)
  assert.equal(model.down[283], -1);
  assert.equal(model.times[283], "");
  // Measured sample at slot 284
  assert.equal(model.down[284], 12);
  assert.equal(model.up[284], 4);
  // Trailing unobserved slots stay -1 (blank)
  for (let i = 285; i < 288; i++) assert.equal(model.down[i], -1);
  // Honest coverage and span
  assert.equal(model.span, "5 分钟均值 · 2/288");
  assert.equal(model.coverage, "实际采样 19:30–19:40");
});

test("cross-day and multi-timezone axis and coverage formatting are accurate", () => {
  const ref = Date.parse("2026-12-30T03:20:00Z"); // 11:20 Asia/Shanghai, 19:20 prev day America/Los_Angeles, 08:50 Asia/Kolkata
  const start = ref - 288 * WAN_HISTORY_STEP_MS;

  // Asia/Shanghai (UTC+8): cross-day 昨日 11:20 -> 11:20
  const sh = createTimeZoneFormatter("Asia/Shanghai");
  assert.deepEqual(
    buildFixed24hAxis(start, ref, ref, false, trMock, sh),
    ["昨日 11:20", "17:20", "23:20", "05:20", "11:20"],
  );
  assert.deepEqual(
    buildFixed24hAxis(start, ref, ref, true, trMock, sh),
    ["昨日 11:20", "19:20", "03:20", "11:20"],
  );
  // Cross-day coverage: yesterday 18:15 to today 11:15
  assert.equal(
    formatSampleCoverage(
      Date.parse("2026-12-29T10:15:00Z"),
      Date.parse("2026-12-30T03:15:00Z"),
      205,
      288,
      ref,
      trMock,
      sh,
    ),
    "实际采样 昨日 18:15–11:15",
  );
  // Both samples on yesterday (e.g. sampling paused before midnight)
  assert.equal(
    formatSampleCoverage(
      Date.parse("2026-12-29T13:00:00Z"),
      Date.parse("2026-12-29T15:50:00Z"),
      35,
      288,
      ref,
      trMock,
      sh,
    ),
    "实际采样 昨日 21:00–23:50",
  );

  // America/Los_Angeles (UTC-8): 昨日 19:20 -> 19:20
  const la = createTimeZoneFormatter("America/Los_Angeles");
  assert.deepEqual(
    buildFixed24hAxis(start, ref, ref, true, trMock, la),
    ["昨日 19:20", "03:20", "11:20", "19:20"],
  );

  // Asia/Kolkata (UTC+5:30 half-hour offset): 昨日 08:50 -> 08:50
  const kol = createTimeZoneFormatter("Asia/Kolkata");
  assert.deepEqual(
    buildFixed24hAxis(start, ref, ref, false, trMock, kol),
    ["昨日 08:50", "14:50", "20:50", "02:50", "08:50"],
  );
});

test("empty, invalid, pre-NTP, open-bucket, loading, and failed states degrade safely", () => {
  const preNtp = { at: "2026-12-13T00:00:03.643Z", rx_bps: 5e6, tx_bps: 5e6 };
  const bad = [
    preNtp,
    point(289),
    point(0),
    point(-1),
    point(1, Number.NaN, 1e6),
    point(2, -100, 1e6),
    point(3, null, 1e6),
    point(4, 1e6, Number.POSITIVE_INFINITY),
    { at: "not-a-date", rx_bps: 1e6, tx_bps: 1e6 },
  ];
  const res = readDual(bad, bad);
  assert.equal(res.count, 0);
  assert.equal(res.peakDown, -1);
  assert.equal(res.peakUp, -1);

  // Loading state (readAt === 0, loaded === false)
  const loading = buildFixed24hChart(undefined, new Set(["eth0"]), 0, {
    compact: false,
    loaded: false,
    failed: false,
    translate: trMock,
  });
  assert.equal(loading.notice, "正在读取历史");
  assert.deepEqual(loading.labels, []);
  assert.equal(loading.down.length, 288);
  assert.ok(loading.down.every((v) => v === -1));

  // Failed state
  const failed = buildFixed24hChart([], new Set(["eth0"]), now, {
    compact: true,
    loaded: false,
    failed: true,
    translate: trMock,
    fmt: createTimeZoneFormatter("UTC"),
  });
  assert.equal(failed.notice, "历史读取失败");
  assert.equal(failed.labels.length, 4);

  // Loaded but empty state
  const empty = buildFixed24hChart([], new Set(["eth0"]), now, {
    compact: false,
    loaded: true,
    failed: false,
    translate: trMock,
    fmt: createTimeZoneFormatter("UTC"),
  });
  assert.equal(empty.notice, "暂无可用历史");
  assert.equal(empty.span, "过去 24 小时 · 5 分钟均值");
  assert.equal(empty.labels.length, 5);
});

test("overview components expose live / 24h switcher on desktop and mobile while keeping fixed 24h model intact", () => {
  const dataSrc = fs.readFileSync(path.join(ROOT, "src", "features", "overview", "OverviewData.tsx"), "utf8");
  const wanSrc = fs.readFileSync(path.join(ROOT, "src", "features", "overview", "OverviewWanSection.tsx"), "utf8");
  const mobSrc = fs.readFileSync(path.join(ROOT, "src", "features", "overview", "OverviewMobile.tsx"), "utf8");

  assert.match(dataSrc, /useOverviewActivityMode/);
  assert.match(dataSrc, /buildLiveWanChart/);
  assert.match(dataSrc, /buildFixed24hChart/);
  assert.match(dataSrc, /useMemo\(/);

  assert.match(wanSrc, /CapsuleSeg/);
  assert.match(wanSrc, /网络活动视图/);
  assert.match(wanSrc, /sampleTimeline=\{chartSeries\.sampleTimeline\}/);
  assert.match(wanSrc, /过去 24 小时/);

  assert.match(mobSrc, /OutlineSeg/);
  assert.match(mobSrc, /网络活动视图/);
  assert.match(mobSrc, /sampleTimeline=\{chartSeries\.sampleTimeline\}/);
  assert.match(mobSrc, /过去 24 小时/);
});

test("buildLiveWanChart caps at 360 samples (~14 min), computes peaks and labels, and handles sparse data", () => {
  const fmtUtc = createTimeZoneFormatter("UTC");
  // 400 samples at 2.4s intervals -> capped at last 360 (~14.4 min -> "近 14 分钟")
  const samples = Array.from({ length: 400 }, (_, i) => ({
    at: now - (399 - i) * 2400,
    down: ((i + 1) * 1e6) / 8, // (i+1) Mbps
    up: ((i + 1) * 2e5) / 8, // 0.2*(i+1) Mbps
  }));
  const desktop = buildLiveWanChart(samples, { compact: false, translate: trMock, fmt: fmtUtc });
  assert.equal(desktop.mode, "live");
  assert.equal(desktop.sampleTimeline, "live");
  assert.equal(desktop.down.length, WAN_LIVE_MAX_POINTS);
  assert.equal(desktop.up.length, WAN_LIVE_MAX_POINTS);
  assert.equal(desktop.count, 360);
  assert.equal(desktop.peakDown, 400);
  assert.equal(desktop.peakUp, 80);
  assert.equal(desktop.span, "近 14 分钟");
  assert.equal(desktop.notice, "");
  assert.equal(desktop.labels.length, 5);
  assert.equal(desktop.labels[4], "现在");

  const mobile = buildLiveWanChart(samples, { compact: true, translate: trMock, fmt: fmtUtc });
  assert.equal(mobile.labels.length, 3);
  assert.equal(mobile.labels[2], "现在");

  // Sparse (< 2 samples) degrades cleanly
  const sparse = buildLiveWanChart([{ at: now, down: 125000, up: 62500 }], {
    compact: false,
    translate: trMock,
    fmt: fmtUtc,
  });
  assert.equal(sparse.count, 1);
  assert.equal(sparse.span, "等待实时采样");
  assert.equal(sparse.notice, "正在采集实时速率");
});

test("single-WAN and intra-bucket jitter keep latest aligned sample without double counting", () => {
  const tEarly = new Date(now - WAN_HISTORY_STEP_MS + 10_000).toISOString();
  const tLate = new Date(now - WAN_HISTORY_STEP_MS + 45_000).toISOString();
  const res = wanHistory(
    [
      {
        name: "eth0",
        link: true,
        rx_bps: 0,
        tx_bps: 0,
        rates_valid: true,
        errors: 0,
        history: [
          { at: tEarly, rx_bps: 10e6, tx_bps: 2e6 },
          { at: tLate, rx_bps: 25e6, tx_bps: 8e6 },
        ],
      },
    ],
    new Set(["eth0"]),
    now,
  );
  assert.equal(res.count, 1);
  assert.equal(res.slots[287]?.at, Date.parse(tLate));
  assert.equal(res.slots[287]?.down, 25);
  assert.equal(res.slots[287]?.up, 8);
});

test("new fixed-24h i18n keys exist in English catalog and 288-slot build stays lightweight", () => {
  const enSrc = fs.readFileSync(path.join(ROOT, "src", "i18n", "en.ts"), "utf8");
  for (const key of [
    "昨日 {0}",
    "实际采样 {0}",
    "历史读取失败",
    "正在读取历史",
    "暂无可用历史",
    "5 分钟均值 · {0}/{1}",
    "过去 24 小时 · 5 分钟均值",
    "过去 24 小时",
  ]) {
    assert.ok(enSrc.includes(`"${key}"`), `missing EN translation for: ${key}`);
  }

  // Resource overhead guard: 200 full 288-slot dual-WAN rebuilds stay fast
  const day = Array.from({ length: 288 }, (_, i) => point(i + 1, (i + 1) * 1e5, (i + 1) * 5e4));
  const ports = [
    { name: "eth0", link: true, rx_bps: 0, tx_bps: 0, rates_valid: true, errors: 0, history: day },
    { name: "eth1", link: true, rx_bps: 0, tx_bps: 0, rates_valid: true, errors: 0, history: day },
  ];
  const wanSet = new Set(["eth0", "eth1"]);
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) {
    const m = buildFixed24hChart(ports, wanSet, now, {
      compact: i % 2 === 0,
      loaded: true,
      failed: false,
      translate: trMock,
    });
    assert.equal(m.down.length, 288);
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 1500, `expected <1500ms for 200 full builds, got ${elapsedMs.toFixed(1)}ms`);
});
