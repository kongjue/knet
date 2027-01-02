import type { SpeedSample } from "../../engine/liveAdapter";

/** Measure completed chunks only. Time-based sampling bounds the JSON history size even on fast links. */
export async function measureLanUpload(
  signal: AbortSignal,
  send: (worker: number, body: Uint8Array<ArrayBuffer>, signal: AbortSignal) => Promise<void>,
  onSample: (samples: SpeedSample[]) => void,
  clock = () => performance.now(),
) {
  const budget = 3000;
  const payload = new Uint8Array(2 * 1024 * 1024);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const start = clock();
  const samples: SpeedSample[] = [];
  let bytes = 0;
  let lastCompleted = start;
  let sampledAt = start;
  let sampledBytes = 0;
  let failure: Error | undefined;
  const sample = (final = false) => {
    const elapsed = lastCompleted - sampledAt;
    if (bytes === sampledBytes || elapsed <= 0 || (!final && elapsed < 200)) return;
    const ms = Math.round(lastCompleted - start);
    if (ms <= (samples.at(-1)?.ms ?? 0)) return;
    const mbps = (bytes - sampledBytes) * 8 / (1000 * elapsed);
    samples.push({ ms, mbps: +mbps.toFixed(1) });
    sampledAt = lastCompleted;
    sampledBytes = bytes;
    onSample([...samples]);
  };
  const worker = async (index: number) => {
    while (!controller.signal.aborted && clock() - start < budget) {
      try {
        await send(index, payload, controller.signal);
      } catch (err) {
        if (!controller.signal.aborted) {
          failure = err instanceof Error ? err : new Error(String(err));
          cancel();
        }
        return;
      }
      if (controller.signal.aborted) return;
      bytes += payload.byteLength;
      lastCompleted = clock();
      sample();
    }
  };

  if (signal.aborted) cancel();
  signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, budget + 800);
  try {
    await Promise.all([worker(0), worker(1), worker(2)]);
    if (!signal.aborted) sample(true);
    return {
      bytes, samples, failure,
      truncated: controller.signal.aborted,
      mbps: bytes ? +(bytes * 8 / 1000 / Math.max(200, lastCompleted - start)).toFixed(1) : null,
    };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}
