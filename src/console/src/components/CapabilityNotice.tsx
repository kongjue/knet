import type { ReactNode } from "react";
import { tr } from "../i18n/index.ts";
import {
  defaultReasonMessage,
  reasonKind,
  refreshCapabilities,
  type CapabilityEntry,
} from "../engine/capabilities.ts";
import { Button } from "./ui/Primitives";
import { Banner } from "../features/zte/ui";

interface CapabilityNoticeProps {
  entry: CapabilityEntry;
  /** Optional action button for setup/password/retry states. */
  action?: ReactNode;
  /** Custom retry handler; defaults to refreshing /api/v1/capabilities. */
  onRetry?: () => void;
  /** Suppress rendering for specific reasons when the page already renders dedicated controls. */
  ignoreReasons?: readonly string[];
}

/**
 * Renders contract 1.0 disabled capability explanations & entry points:
 * - not_enabled / not_installed / stopped: message + setup/start/install action
 * - needs_password / wrong_password: stock admin password guidance
 * - starting / not_checked: preparing notice (never says unsupported)
 * - error: message + retry button
 * - unknown reason: renders message according to state
 */
export function CapabilityNotice({ entry, action, onRetry, ignoreReasons }: CapabilityNoticeProps) {
  if (entry.state !== "disabled") return null;
  if (entry.reason && ignoreReasons?.includes(entry.reason)) return null;

  const kind = reasonKind(entry.reason);
  const message = defaultReasonMessage(entry);
  const tone: "warn" | "bad" = kind === "error" || entry.reason === "wrong_password" ? "bad" : "warn";

  const showRetry = kind === "error" || kind === "preparing";
  const handleRetry = onRetry ?? (() => void refreshCapabilities());

  return (
    <Banner tone={tone}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {kind === "preparing" && !/准备|prepar/i.test(message)
            ? tr("正在准备：{0}", message)
            : message || tr("该功能当前不可用")}
        </span>
        <span className="flex shrink-0 flex-wrap items-center gap-2">
          {action}
          {showRetry && (
            <Button onClick={handleRetry}>
              {kind === "preparing" ? tr("刷新") : tr("重试")}
            </Button>
          )}
        </span>
      </div>
    </Banner>
  );
}
