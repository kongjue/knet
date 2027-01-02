import { isKnownProxyPluginId } from "../proxy/api";

export const BUILTIN_HIDDEN_ID = "dualwan-ipv6";
export const RUNTIME_BOX_ID = "zteplus-box";

/** Known system console UI package IDs (current and historical compatible IDs). */
export const KNOWN_SYSTEM_CONSOLE_IDS = new Set(["knet-console", "homelab-ui"]);

/** Known system console UI repositories excluded from ordinary plugin market browsing. */
export const KNOWN_SYSTEM_CONSOLE_REPOS = new Set(["kongjue/knet", "kongjue/knet-console"]);

export interface PluginLike {
  id: string;
  manifest: {
    id?: string;
    kind?: string;
    console?: { contract_major: number; min_minor: number } | null;
    provides?: Array<{ capability?: string; adapter?: string }>;
  };
}

/**
 * Semantically identifies system console UI packages (knet-console, legacy
 * homelab-ui, active/trial console UI, or any page package declaring the
 * system console replacement contract). Does NOT match ordinary third-party
 * `kind: "page"` plugins that lack `manifest.console`.
 */
export function isSystemConsolePackage(
  p: PluginLike,
  activeConsoleIds?: ReadonlySet<string>,
): boolean {
  const id = (p.id || p.manifest?.id || "").trim().toLowerCase();
  if (KNOWN_SYSTEM_CONSOLE_IDS.has(id)) return true;
  if (activeConsoleIds && (activeConsoleIds.has(p.id) || activeConsoleIds.has(id))) return true;
  return p.manifest?.kind === "page" && Boolean(p.manifest?.console);
}

/** Identifies the real proxy plugin (KNet Proxy / legacy zteclash or any plugin providing capability "proxy"). */
export function isProxyPluginItem(p: PluginLike, activeProxyId?: string): boolean {
  const id = (p.id || p.manifest?.id || "").trim();
  if (isKnownProxyPluginId(id)) return true;
  if (activeProxyId && id === activeProxyId) return true;
  return Boolean(p.manifest?.provides?.some((prov) => prov.capability === "proxy"));
}

/**
 * Filters the raw /api/v1/rpkg list for the Plugins page installed table and
 * running/total counters:
 * - Excludes built-in features (dualwan-ipv6), shared runtime (zteplus-box),
 *   and system console UI packages (managed in System Update / Rescue).
 * - Keeps real proxy plugins (zteclash) AND ordinary third-party `page` plugins.
 */
export function filterInstalledPlugins<T extends PluginLike>(
  all: readonly T[],
  activeConsoleIds?: ReadonlySet<string>,
): T[] {
  return all.filter((p) => {
    if (p.id === BUILTIN_HIDDEN_ID || p.id === RUNTIME_BOX_ID) return false;
    if (isSystemConsolePackage(p, activeConsoleIds)) return false;
    return true;
  });
}

/** Filters known system console UI repositories out of ordinary Plugin Market search results. */
export function filterMarketRepos<T extends { full_name: string }>(repos: readonly T[]): T[] {
  return repos.filter((r) => !KNOWN_SYSTEM_CONSOLE_REPOS.has(r.full_name.trim().toLowerCase()));
}
