/**
 * Canonical URL router for HomeLab Console.
 * Every module and sub-tab is reflected in the URL pathname + search params and pushed
 * to browser history so Back/Forward and direct links work consistently across all pages.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { safeLocalGet, safeLocalSet, safeSessionGet, safeSessionSet } from "../lib/storage.ts";
import type { V5Module } from "../components/v5/ConsoleShell";

export type ClientView = "overview" | "domains" | "events" | "live";

export interface AppRoute {
  module: V5Module;
  tab: string;
  clientId: string | null;
  clientView?: ClientView;
  /** The device a timeline page is about. */
  policyMac: string;
  /** The built-in feature open on the plugins page. */
  builtin?: string;
}

const VALID_MODULES: readonly V5Module[] = [
  "overview",
  "topology",
  "clients",
  "hardware",
  "timeline",
  "proxy",
  "plugins",
  "dns",
  "speed",
  "policy",
  "console",
  "settings",
];

const VALID_TABS: Record<V5Module, readonly string[]> = {
  overview: ["dashboard"],
  topology: ["flow", "floorplan"],
  hardware: ["ports", "radio"],
  clients: ["list"],
  timeline: ["main"],
  proxy: ["overview", "policy", "flows"],
  plugins: ["main", "market"],
  dns: ["filter", "lists", "resolver", "log"],
  speed: ["main"],
  policy: ["rules", "firewall"],
  console: ["main"],
  settings: ["general", "wan", "lan", "login", "ai", "notifications", "maintenance", "about"],
};

/** The first tab of a page is the one it opens on. */
const DEFAULT_TABS = Object.fromEntries(
  Object.entries(VALID_TABS).map(([mod, tabs]) => [mod, tabs[0]]),
) as Record<V5Module, string>;

const ROUTE_STORAGE_KEY = "hl-route-v6";

export function normalizeTab(mod: V5Module, rawTab?: string | null): string {
  // Update moved into About; Policy merged Device Control into Rules Table.
  if (mod === "settings" && rawTab === "update") return "about";
  if (mod === "policy" && rawTab === "device") return "rules";
  const allowed = VALID_TABS[mod];
  if (rawTab && allowed.includes(rawTab)) return rawTab;
  return DEFAULT_TABS[mod];
}

function normalizeClientView(view: string | null | undefined): ClientView | undefined {
  return view === "domains" || view === "events" || view === "live" ? view : undefined;
}

export function parseRouteFromUrl(pathname: string, search: string, hash: string): AppRoute | null {
  const params = new URLSearchParams(search);
  const clientId = params.get("client") || null;
  const policyMac = (params.get("mac") || "").toUpperCase();
  const rawTab = params.get("tab");

  if (clientId) {
    const clientView = normalizeClientView(params.get("view"));
    return { module: "clients", tab: "list", clientId, policyMac: "", ...(clientView && { clientView }) };
  }

  // Primary clean pathname: /overview, /clients, /hardware, /proxy, etc.
  let seg = pathname.replace(/^\/+|\/+$/g, "").split("/")[0]?.toLowerCase() ?? "";
  if (seg === "tools" && rawTab === "dns") seg = "dns";
  if (seg === "docker") seg = "plugins"; // the page's address in the original console
  // Legacy standalone module routes mapped to their consolidated homes.
  if (seg === "firewall") {
    return { module: "policy", tab: "firewall", clientId: null, policyMac };
  }
  if (seg === "diagnose" || seg === "tools") {
    return { module: "settings", tab: "maintenance", clientId: null, policyMac };
  }
  if (VALID_MODULES.includes(seg as V5Module)) {
    const mod = seg as V5Module;
    // The connection log used to be a tab of the clients page.
    if (mod === "clients" && rawTab === "events") {
      return { module: "timeline", tab: DEFAULT_TABS.timeline, clientId: null, policyMac };
    }
    if (mod === "plugins") {
      const b = params.get("builtin") || undefined;
      if (b === "ipv6" || b === "security") return { module: "policy", tab: "firewall", clientId: null, policyMac };
      if (b === "ai") return { module: "settings", tab: "ai", clientId: null, policyMac };
      if (b === "doctor" || b === "vendors") return { module: "settings", tab: "maintenance", clientId: null, policyMac };
      if (b === "dns") return { module: "dns", tab: DEFAULT_TABS.dns, clientId: null, policyMac };
      if (b === "proxy") return { module: "proxy", tab: DEFAULT_TABS.proxy, clientId: null, policyMac };
      return { module: mod, tab: normalizeTab(mod, rawTab), clientId: null, policyMac, ...(b ? { builtin: b } : {}) };
    }
    return { module: mod, tab: normalizeTab(mod, rawTab), clientId: null, policyMac };
  }

  // Legacy hash shortcuts (#proxy, #/hardware, #console, #network, #firewall, #diagnose, #tools)
  const hashSeg = hash.replace(/^#\/?/, "").toLowerCase();
  if (hashSeg) {
    if (hashSeg === "firewall") {
      return { module: "policy", tab: "firewall", clientId: null, policyMac };
    }
    if (hashSeg === "diagnose" || hashSeg === "tools") {
      return { module: "settings", tab: "maintenance", clientId: null, policyMac };
    }
    const mapped: V5Module | null =
      hashSeg === "network"
        ? "overview"
        : VALID_MODULES.includes(hashSeg as V5Module)
          ? (hashSeg as V5Module)
          : null;
    if (mapped) {
      return { module: mapped, tab: normalizeTab(mapped, rawTab), clientId: null, policyMac };
    }
  }

  return null;
}

export function buildRouteUrl(route: AppRoute): string {
  const params = new URLSearchParams();
  if (route.tab && route.tab !== DEFAULT_TABS[route.module]) {
    params.set("tab", route.tab);
  }
  if (route.module === "clients" && route.clientId) {
    params.set("client", route.clientId);
    const clientView = normalizeClientView(route.clientView);
    if (clientView) params.set("view", clientView);
  }
  if (
    (route.module === "timeline" ||
      route.module === "policy" ||
      (route.module === "settings" && route.tab === "maintenance")) &&
    route.policyMac
  ) {
    params.set("mac", route.policyMac);
  }
  if (route.module === "plugins" && route.builtin) {
    params.set("builtin", route.builtin);
  }
  const qs = params.toString();
  const basePath = route.module === "overview" && !qs ? "/" : `/${route.module}`;
  return qs ? `${basePath}?${qs}` : basePath;
}

function readSavedRoute(): AppRoute {
  const raw = safeLocalGet(ROUTE_STORAGE_KEY);
  if (raw) {
    try {
      const obj = JSON.parse(raw) as Partial<AppRoute>;
      if (obj.module && VALID_MODULES.includes(obj.module)) {
        return {
          module: obj.module,
          tab: normalizeTab(obj.module, obj.tab),
          clientId: null,
          policyMac: "",
        };
      }
    } catch (err) {
      console.warn("[router] invalid saved route JSON:", err);
    }
  }
  return { module: "overview", tab: DEFAULT_TABS.overview, clientId: null, policyMac: "" };
}

function saveRoute(route: AppRoute): void {
  safeLocalSet(ROUTE_STORAGE_KEY, JSON.stringify({ module: route.module, tab: route.tab }));
}

export function resolveInitialRoute(): AppRoute {
  if (typeof window === "undefined") {
    return { module: "overview", tab: DEFAULT_TABS.overview, clientId: null, policyMac: "" };
  }
  const fromUrl = parseRouteFromUrl(window.location.pathname, window.location.search, window.location.hash);
  return fromUrl ?? readSavedRoute();
}

/** What a reload keeps from its history entry: where it was opened from. */
export function stateAfterReload(state: unknown, route: AppRoute) {
  const from = (state as { hlFrom?: string } | null)?.hlFrom;
  return { hlRoute: route, ...(from ? { hlFrom: from } : {}) };
}

export function routesEqual(a: AppRoute, b: AppRoute): boolean {
  return (
    a.module === b.module &&
    a.tab === b.tab &&
    a.clientId === b.clientId &&
    normalizeClientView(a.clientView) === normalizeClientView(b.clientView) &&
    a.policyMac === b.policyMac &&
    (a.builtin ?? "") === (b.builtin ?? "")
  );
}

export function useRouter() {
  const [route, setRoute] = useState<AppRoute>(() => resolveInitialRoute());
  const routeRef = useRef<AppRoute>(route);
  routeRef.current = route;
  const depthRef = useRef(0);

  // Anchor initial history entry and listen to browser Back/Forward
  useEffect(() => {
    if (typeof window === "undefined") return;
    const initial = routeRef.current;
    saveRoute(initial);
    try {
      window.history.replaceState(stateAfterReload(window.history.state, initial), "", buildRouteUrl(initial));
    } catch (err) {
      console.warn("[router] history.replaceState unavailable:", err);
    }

    const onPop = (e: PopStateEvent) => {
      const urlRoute = parseRouteFromUrl(window.location.pathname, window.location.search, window.location.hash);
      const stateRoute =
        e.state && typeof e.state === "object" && (e.state as { hlRoute?: AppRoute }).hlRoute
          ? (e.state as { hlRoute: AppRoute }).hlRoute
          : urlRoute ?? {
              module: "overview" as V5Module,
              tab: DEFAULT_TABS.overview,
              clientId: null,
              policyMac: "",
            };
      if (VALID_MODULES.includes(stateRoute.module)) {
        const clientView = stateRoute.module === "clients" && stateRoute.clientId
          ? normalizeClientView(urlRoute?.clientId === stateRoute.clientId ? urlRoute.clientView : stateRoute.clientView)
          : undefined;
        const normalized: AppRoute = {
          module: stateRoute.module,
          tab: normalizeTab(stateRoute.module, stateRoute.tab),
          clientId: stateRoute.clientId || null,
          ...(clientView && { clientView }),
          policyMac: stateRoute.policyMac || "",
          ...(stateRoute.module === "plugins" && stateRoute.builtin ? { builtin: stateRoute.builtin } : {}),
        };
        routeRef.current = normalized;
        saveRoute(normalized);
        setRoute(normalized);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Per-route scroll restoration (resets dock baseline cleanly)
  const routeKey = route.clientId
    ? `client:${route.clientId}`
    : `${route.module}:${route.tab}`;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedY = Number(safeSessionGet(`hl-scroll:${routeKey}`));
    const restoreFrame = window.requestAnimationFrame(() => {
      window.scrollTo({ top: Number.isFinite(savedY) ? Math.max(0, savedY) : 0, behavior: "instant" });
      window.dispatchEvent(new Event("homelab:scroll-restored"));
    });
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        safeSessionSet(`hl-scroll:${routeKey}`, String(Math.round(window.scrollY)));
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(restoreFrame);
      window.removeEventListener("scroll", onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [routeKey]);

  const navigate = useCallback(
    (
      next: Partial<AppRoute> & { module?: V5Module },
      opts: { replace?: boolean } = {},
    ) => {
      const prev = routeRef.current;
      const mod = next.module ?? prev.module;
      const tab =
        next.tab !== undefined
          ? normalizeTab(mod, next.tab)
          : mod === prev.module
            ? prev.tab
            : DEFAULT_TABS[mod];
      const clientId = next.clientId !== undefined
        ? next.clientId
        : mod === "clients" && next.module === undefined ? prev.clientId : null;
      const clientView = mod === "clients" && clientId
        ? normalizeClientView(next.clientView ?? (next.clientId === undefined ? prev.clientView : undefined))
        : undefined;
      const target: AppRoute = {
        module: mod,
        tab,
        clientId,
        ...(clientView && { clientView }),
        policyMac: next.policyMac !== undefined ? next.policyMac.toUpperCase() : "",
        ...(mod === "plugins" && next.builtin ? { builtin: next.builtin } : {}),
      };
      if (routesEqual(prev, target)) return;

      routeRef.current = target;
      saveRoute(target);
      setRoute(target);

      if (typeof window !== "undefined") {
        try {
          const href = buildRouteUrl(target);
          if (opts.replace) {
            const state = next.clientView === undefined
              ? { hlRoute: target }
              : stateAfterReload(window.history.state, target);
            window.history.replaceState(state, "", href);
          } else {
            depthRef.current += 1;
            window.history.pushState({ hlRoute: target, hlFrom: `${prev.module}:${prev.tab}` }, "", href);
          }
        } catch (err) {
          console.warn("[router] history update unavailable:", err);
        }
      }
    },
    [],
  );

  const selectModule = useCallback(
    (mod: V5Module, tab?: string, builtin?: string) => {
      navigate({ module: mod, tab: tab ?? DEFAULT_TABS[mod], clientId: null, builtin });
    },
    [navigate],
  );

  const selectTab = useCallback(
    (tab: string) => {
      navigate({ tab, clientId: null });
    },
    [navigate],
  );

  const openClient = useCallback(
    (clientId: string) => {
      navigate({ module: "clients", tab: "list", clientId });
    },
    [navigate],
  );

  const selectClientView = useCallback(
    (clientView: ClientView) => {
      navigate({ clientView }, { replace: true });
    },
    [navigate],
  );

  const closeClient = useCallback(() => {
    if (depthRef.current > 0 && typeof window !== "undefined") {
      depthRef.current -= 1;
      window.history.back();
      return;
    }
    navigate({ module: "clients", tab: "list", clientId: null }, { replace: true });
  }, [navigate]);

  const openTimeline = useCallback(
    (mac = "") => {
      navigate({ module: "timeline", policyMac: mac, clientId: null });
    },
    [navigate],
  );

  return {
    route,
    routeKey,
    navigate,
    selectModule,
    selectTab,
    openClient,
    selectClientView,
    closeClient,
    openTimeline,
  };
}
