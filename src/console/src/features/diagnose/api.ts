import { tr } from "../../i18n";
import { zteMessage } from "../../engine/zteApi";

export type Status = "ok" | "bad" | "warn" | "skip" | "running";
export interface Check {
  id: string;
  status: Status;
  summary: string;
  value?: string;
}
export interface Report {
  device?: string;
  host: string;
  overall: "ok" | "warn" | "bad";
  verdict: { cause: string; title: string; detail: string; actions: { label: string; route: string }[] };
  checks: Check[];
}

// The bridge supplies the session and CSRF header. A single cancellable POST
// streams completed measurements followed by the ordinary JSON report.
export async function diagnose(device: string, target: string, signal: AbortSignal, update: (c: Check) => void): Promise<Report> {
  const res = await fetch("/api/v1/diagnose", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify({ device, target }),
  });
  if (res.status === 401 || res.status === 403) throw new Error(tr("请重新登录后再试"));
  if (!res.ok) throw new Error(tr(zteMessage(await res.json().catch(() => null)) || "检查失败，请稍后重试"));
  if (!res.body) throw new Error(tr("没有收到检查结果"));
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split("\n");
      pending = done ? "" : lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const data = JSON.parse(line);
        if (data.error) throw new Error(tr(zteMessage(data)));
        if (data.verdict && Array.isArray(data.checks)) return data;
        if (data.id) update(data);
      }
      if (done) throw new Error(tr("没有收到检查结果"));
    }
  } finally {
    reader.releaseLock();
  }
}
