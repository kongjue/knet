import { tr } from "../../i18n/index.ts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { httpEventSource, httpRaw, type HttpEventSourceHandle } from "../../lib/http";
import {
  addSpeedHistory,
  fetchSpeedHistory,
  type LiveSpeedHistoryItem,
  type SpeedSample,
} from "../../engine/liveAdapter";
import { rollingAverageMbps } from "./speedCurve";

export type SpeedMode = "wan" | "lan";
export type TestStage = "idle" | "ping" | "down" | "up" | "done";

export function appendLiveSpeedSample(
  prev: SpeedSample[],
  rawMs: number | undefined,
  mbps: number,
  fallbackStepMs: number,
): { samples: SpeedSample[]; liveMbps: number | null } {
  if (!Number.isFinite(mbps) || mbps < 0) {
    return { samples: prev, liveMbps: rollingAverageMbps(prev) };
  }
  const prevMs = prev[prev.length - 1]?.ms ?? 0;
  let ms: number;
  if (typeof rawMs === "number" && Number.isFinite(rawMs)) {
    if (rawMs <= prevMs) {
      if (prev.length === 0 && rawMs === 0) ms = fallbackStepMs;
      else return { samples: prev, liveMbps: rollingAverageMbps(prev) };
    } else {
      ms = rawMs;
    }
  } else {
    ms = prevMs + fallbackStepMs;
  }
  const samples = [...prev, { ms, mbps }];
  return { samples, liveMbps: rollingAverageMbps(samples) ?? mbps };
}

export function speedReadout(stage: TestStage, download: number | null, upload: number | null) {
  if (stage === "up") return { value: upload, label: tr("Mbps 上传速度") };
  if (stage === "down" || stage === "done") return { value: download, label: tr("Mbps 下载速度") };
  return { value: null, label: tr("正在探测空载延迟") };
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

function elapsedSecondsSince(startedAt: number): number | null {
  const elapsedMs = nowMs() - startedAt;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return null;
  return Math.max(1, Math.round(elapsedMs / 1000));
}

interface LiveMeasurements {
  down: number | null;
  up: number | null;
  ping: number | null;
  jitter: number | null;
  durationSec: number | null;
  downSamples: SpeedSample[];
  upSamples: SpeedSample[];
}

interface RunState {
  stage: TestStage;
  running: boolean;
  phaseText: string;
  errorMsg: string | null;
}

const EMPTY_LIVE: LiveMeasurements = {
  down: null,
  up: null,
  ping: null,
  jitter: null,
  durationSec: null,
  downSamples: [],
  upSamples: [],
};

interface StreamCallbacks {
  startedAt: number;
  streamRef: React.MutableRefObject<HttpEventSourceHandle | null>;
  setLive: React.Dispatch<React.SetStateAction<LiveMeasurements>>;
  setRunState: React.Dispatch<React.SetStateAction<RunState>>;
  reloadHistory: () => Promise<void>;
}

function openWanSpeedStream(wanId: string, cb: StreamCallbacks) {
  let handle: HttpEventSourceHandle | null = null;
  handle = httpEventSource<{
    phase: string;
    mbps?: number;
    ms?: number;
    message?: string;
    error?: string;
    result?: { downMbps: number; upMbps: number; latencyMs: number; jitterMs: number; server?: string };
  }>(`/api/v1/speedtest/stream?wan=${encodeURIComponent(wanId)}&t=${Date.now()}`, {
    idleTimeoutMs: 30_000,
    onMessage: (msg) => {
      if (cb.streamRef.current !== handle) return;
      if (msg.phase === "keepalive") return;
      if (msg.phase === "retry") {
        cb.setLive((prev) => ({ ...prev, down: null, up: null, downSamples: [], upSamples: [] }));
        cb.setRunState((prev) => ({ ...prev, stage: "ping", phaseText: msg.message || tr("主节点超时，正在切换备选高速节点…") }));
      } else if (msg.phase === "ping") {
        if (typeof msg.ms === "number" && msg.ms > 0) cb.setLive((prev) => ({ ...prev, ping: msg.ms! }));
        cb.setRunState((prev) => ({ ...prev, stage: "ping", phaseText: msg.message || tr("探测延迟…") }));
      } else if (msg.phase === "down" && typeof msg.mbps === "number") {
        cb.setRunState((prev) => ({ ...prev, stage: "down", phaseText: tr("下载测速中…") }));
        cb.setLive((prev) => {
          const next = appendLiveSpeedSample(prev.downSamples, msg.ms, msg.mbps!, 250);
          return { ...prev, down: next.liveMbps, downSamples: next.samples };
        });
      } else if (msg.phase === "up" && typeof msg.mbps === "number") {
        cb.setRunState((prev) => ({ ...prev, stage: "up", phaseText: tr("上传测速中…") }));
        cb.setLive((prev) => {
          const next = appendLiveSpeedSample(prev.upSamples, msg.ms, msg.mbps!, 250);
          return { ...prev, up: next.liveMbps, upSamples: next.samples };
        });
      } else if (msg.phase === "done" && msg.result) {
        handle?.close();
        cb.streamRef.current = null;
        if (msg.result.downMbps <= 0 && msg.result.upMbps <= 0) {
          cb.setLive(EMPTY_LIVE);
          cb.setRunState({
            stage: "idle",
            running: false,
            phaseText: "",
            errorMsg: tr("外网吞吐测速失败，未获取到有效速率"),
          });
          return;
        }
        cb.setLive((prev) => ({
          ...prev,
          down: msg.result!.downMbps,
          up: msg.result!.upMbps,
          ping: msg.result!.latencyMs,
          jitter: msg.result!.jitterMs,
          durationSec: elapsedSecondsSince(cb.startedAt),
        }));
        cb.setRunState({ stage: "done", running: false, errorMsg: null, phaseText: msg.result.server ? tr("已完成 ({0})", msg.result.server) : tr("已完成") });
        void cb.reloadHistory();
      } else if (msg.phase === "error") {
        cb.setRunState((prev) => ({ ...prev, stage: "idle", running: false, errorMsg: msg.error || tr("外网测速失败") }));
        handle?.close();
        cb.streamRef.current = null;
      }
    },
    onError: (reason) => {
      if (cb.streamRef.current === handle) {
        cb.streamRef.current = null;
        cb.setRunState((prev) => ({
          ...prev,
          running: false,
          stage: "idle",
          errorMsg: reason === "timeout" ? tr("外网测速流超时，请重试") : tr("与主路由的实时测速连接中断"),
        }));
      }
    },
  });
  cb.streamRef.current = handle;
}

async function executeLanSpeedTest(
  startedAt: number,
  ctrl: AbortController,
  abortRef: React.MutableRefObject<AbortController | null>,
  setLive: React.Dispatch<React.SetStateAction<LiveMeasurements>>,
  setRunState: React.Dispatch<React.SetStateAction<RunState>>,
  reloadHistory: () => Promise<void>,
) {
  try {
    const rtts: number[] = [];
    for (let i = 0; i < 8; i++) {
      if (ctrl.signal.aborted) return;
      const t0 = performance.now();
      const res = await httpRaw(`/api/v1/lan-speed/ping?t=${Date.now()}-${i}`, { cache: "no-store", signal: ctrl.signal, timeoutMs: 10_000 });
      if (!res.ok) throw new Error(tr("延迟探测失败 (HTTP {0})", res.status));
      rtts.push(performance.now() - t0);
    }
    const avgPing = +(rtts.reduce((a, b) => a + b, 0) / rtts.length).toFixed(1);
    let jit = 0;
    for (let i = 1; i < rtts.length; i++) jit += Math.abs(rtts[i] - rtts[i - 1]);
    const jitter = +(jit / Math.max(1, rtts.length - 1)).toFixed(1);
    setLive((prev) => ({ ...prev, ping: avgPing, jitter }));

    setRunState((prev) => ({ ...prev, stage: "down", phaseText: tr("内网下载测速中…") }));
    const dlStart = performance.now();
    let dlBytes = 0;
    let dlOkCount = 0;
    let dlLastError: string | null = null;
    const dlAbort = new AbortController();
    const onAbort = () => dlAbort.abort();
    ctrl.signal.addEventListener("abort", onAbort, { once: true });
    const dlTimer = window.setTimeout(() => dlAbort.abort(), 3500);
    const dlPoints: SpeedSample[] = [];
    let lastTick = dlStart;
    let lastBytes = 0;
    const sampleId = window.setInterval(() => {
      if (dlOkCount === 0) return;
      const now = performance.now();
      const dt = Math.max(1, now - lastTick);
      const mbps = +(((dlBytes - lastBytes) * 8) / 1000 / dt).toFixed(1);
      lastTick = now;
      lastBytes = dlBytes;
      const sampleMs = Math.max((dlPoints[dlPoints.length - 1]?.ms ?? 0) + 1, Math.round(now - dlStart));
      dlPoints.push({ ms: sampleMs, mbps });
      const downSamples = [...dlPoints];
      setLive((prev) => ({ ...prev, down: rollingAverageMbps(downSamples) ?? mbps, downSamples }));
    }, 200);

    const dlWorker = async (idx: number) => {
      try {
        const res = await httpRaw(`/api/v1/lan-speed/down?bytes=67108864&w=${idx}&t=${Date.now()}`, {
          cache: "no-store",
          signal: dlAbort.signal,
          timeoutMs: 8_000,
        });
        if (!res.ok) {
          dlLastError = tr("内网下载测速失败 (HTTP {0})", res.status);
          return;
        }
        dlOkCount += 1;
        const reader = res.body?.getReader();
        if (!reader) return;
        while (!dlAbort.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) dlBytes += value.byteLength;
        }
      } catch (err) {
        if (!dlAbort.signal.aborted && !ctrl.signal.aborted) {
          dlLastError = err instanceof Error ? err.message : tr("内网下载测速失败");
        }
      }
    };

    await Promise.all([dlWorker(0), dlWorker(1)]);
    window.clearInterval(sampleId);
    window.clearTimeout(dlTimer);
    ctrl.signal.removeEventListener("abort", onAbort);
    if (ctrl.signal.aborted) return;

    const dlSucceeded = dlOkCount > 0 && dlBytes > 0;
    const finalDown = dlSucceeded
      ? +((dlBytes * 8) / 1e6 / Math.max(0.2, (performance.now() - dlStart) / 1000)).toFixed(1)
      : 0;
    if (dlSucceeded) {
      setLive((prev) => ({ ...prev, down: finalDown }));
    }

    setRunState((prev) => ({ ...prev, stage: "up", phaseText: tr("内网上传测速中…") }));
    const UL_BUDGET_MS = 3000;
    const ulStart = performance.now();
    let ulBytes = 0;
    let ulOkCount = 0;
    let ulLastError: string | null = null;
    const payload = new Uint8Array(2 * 1024 * 1024);
    const ulPoints: SpeedSample[] = [];
    while (!ctrl.signal.aborted && performance.now() - ulStart < UL_BUDGET_MS) {
      const remainingMs = UL_BUDGET_MS - (performance.now() - ulStart);
      const reqTimeoutMs = Math.max(2_000, Math.min(15_000, Math.ceil(remainingMs) + 2_000));
      const cStart = performance.now();
      try {
        const res = await httpRaw(`/api/v1/lan-speed/up?t=${Date.now()}`, {
          method: "POST",
          body: payload,
          signal: ctrl.signal,
          timeoutMs: reqTimeoutMs,
        });
        if (!res.ok) {
          ulLastError = tr("内网上传测速失败 (HTTP {0})", res.status);
          break;
        }
        ulOkCount += 1;
        ulBytes += payload.byteLength;
        const mbps = +((payload.byteLength * 8) / 1000 / Math.max(1, performance.now() - cStart)).toFixed(1);
        const sampleMs = Math.max((ulPoints[ulPoints.length - 1]?.ms ?? 0) + 1, Math.round(performance.now() - ulStart));
        ulPoints.push({ ms: sampleMs, mbps });
        const upSamples = [...ulPoints];
        setLive((prev) => ({ ...prev, up: rollingAverageMbps(upSamples) ?? mbps, upSamples }));
      } catch (err) {
        if (ctrl.signal.aborted) return;
        ulLastError = err instanceof Error ? err.message : tr("内网上传测速失败");
        break;
      }
    }
    if (ctrl.signal.aborted) return;

    const ulSucceeded = ulOkCount > 0 && ulBytes > 0;
    if (!dlSucceeded && !ulSucceeded) {
      const reason = dlLastError || ulLastError || tr("内网吞吐测速失败，未获取到有效样本");
      setLive(EMPTY_LIVE);
      setRunState({ stage: "idle", running: false, phaseText: "", errorMsg: reason });
      return;
    }

    const finalUp = ulSucceeded
      ? +((ulBytes * 8) / 1e6 / Math.max(0.2, (performance.now() - ulStart) / 1000)).toFixed(1)
      : null;
    if (!dlSucceeded || !ulSucceeded) {
      const partialReason = !dlSucceeded
        ? dlLastError || tr("内网下载测速失败")
        : ulLastError || tr("内网上传测速失败");
      setLive((prev) => ({
        ...prev,
        down: dlSucceeded ? finalDown : null,
        up: ulSucceeded ? finalUp : null,
        durationSec: elapsedSecondsSince(startedAt),
      }));
      setRunState({
        stage: "done",
        running: false,
        phaseText: !dlSucceeded ? tr("仅上传完成") : tr("仅下载完成"),
        errorMsg: tr("{0}（未写入测速历史）", partialReason),
      });
      return;
    }

    setLive((prev) => ({ ...prev, down: finalDown, up: finalUp, durationSec: elapsedSecondsSince(startedAt) }));
    setRunState((prev) => ({ ...prev, stage: "done", phaseText: tr("已完成"), errorMsg: null }));
    await addSpeedHistory({
      type: "lan",
      downMbps: finalDown,
      upMbps: finalUp,
      // The browser cannot tell how much of a failed chunk was sent.
      ...(dlLastError || ulLastError ? {} : { downBytes: dlBytes, upBytes: ulBytes }),
      latencyMs: avgPing,
      jitterMs: jitter,
      target: tr("内网直连"),
      source: "browser-lan",
      downSamples: dlPoints,
      upSamples: ulPoints,
    });
    await reloadHistory();
  } catch (e) {
    if (!ctrl.signal.aborted) {
      setLive(EMPTY_LIVE);
      setRunState({
        stage: "idle",
        running: false,
        phaseText: "",
        errorMsg: e instanceof Error ? e.message : tr("内网测速失败"),
      });
    }
  } finally {
    if (abortRef.current === ctrl) {
      abortRef.current = null;
      setRunState((prev) => ({ ...prev, running: false }));
    }
  }
}

export function useSpeedTestRunner({
  mode,
  wanId = "",
  onRunningChange,
}: {
  mode: SpeedMode;
  wanId?: string;
  onRunningChange?: (running: boolean) => void;
}) {
  const [runState, setRunState] = useState<RunState>({ stage: "idle", running: false, phaseText: "", errorMsg: null });
  const [live, setLive] = useState<LiveMeasurements>(EMPTY_LIVE);
  const [historyState, setHistoryState] = useState<{ items: LiveSpeedHistoryItem[]; loading: boolean; error: boolean }>({
    items: [],
    loading: true,
    error: false,
  });

  const historyRequest = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const streamRef = useRef<HttpEventSourceHandle | null>(null);

  useEffect(() => { onRunningChange?.(runState.running); }, [runState.running, onRunningChange]);
  useEffect(() => () => { onRunningChange?.(false); }, [onRunningChange]);

  const reloadHistory = useCallback(async () => {
    const request = ++historyRequest.current;
    setHistoryState((prev) => ({ ...prev, loading: true }));
    const res = await fetchSpeedHistory();
    if (request !== historyRequest.current) return;
    setHistoryState((prev) => ({ items: res.ok && res.items ? res.items : prev.items, loading: false, error: !res.ok }));
  }, []);

  useEffect(() => { void reloadHistory(); }, [reloadHistory]);

  const resetMeasurements = useCallback(() => {
    setLive(EMPTY_LIVE);
    setRunState({ stage: "idle", running: false, phaseText: "", errorMsg: null });
  }, []);

  const stopTest = useCallback((silent = false) => {
    abortRef.current?.abort();
    abortRef.current = null;
    streamRef.current?.close();
    streamRef.current = null;
    setLive(EMPTY_LIVE);
    setRunState((prev) => ({ ...prev, running: false, stage: "idle", phaseText: silent ? "" : tr("已停止测速") }));
  }, []);

  useEffect(() => () => { abortRef.current?.abort(); streamRef.current?.close(); }, []);

  const previousMode = useRef(mode);
  useLayoutEffect(() => {
    if (previousMode.current === mode) return;
    previousMode.current = mode;
    stopTest(true);
    setRunState((prev) => ({ ...prev, errorMsg: null }));
  }, [mode, stopTest]);

  const startTest = useCallback(() => {
    const startedAt = nowMs();
    const cb: StreamCallbacks = { startedAt, streamRef, setLive, setRunState, reloadHistory };
    if (mode === "wan") {
      stopTest(true);
      setLive(EMPTY_LIVE);
      setRunState({ running: true, stage: "ping", errorMsg: null, phaseText: tr("连接公网测速节点…") });
      openWanSpeedStream(wanId, cb);
    } else {
      stopTest(true);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLive(EMPTY_LIVE);
      setRunState({ running: true, stage: "ping", errorMsg: null, phaseText: tr("探测内网延迟…") });
      void executeLanSpeedTest(startedAt, ctrl, abortRef, setLive, setRunState, reloadHistory);
    }
  }, [mode, wanId, stopTest, reloadHistory]);

  return {
    stage: runState.stage,
    running: runState.running,
    phaseText: runState.phaseText,
    errorMsg: runState.errorMsg,
    liveDown: live.down,
    liveUp: live.up,
    livePing: live.ping,
    liveJitter: live.jitter,
    durationSec: live.durationSec,
    downSamples: live.downSamples,
    upSamples: live.upSamples,
    history: historyState.items,
    historyLoading: historyState.loading,
    historyError: historyState.error,
    reloadHistory,
    startTest,
    stopTest,
    resetMeasurements,
  };
}
