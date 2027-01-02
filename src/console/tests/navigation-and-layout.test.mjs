import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseRouteFromUrl, buildRouteUrl, normalizeTab } from "../src/hooks/useRouter.ts";
import { BUILTIN_IDS } from "../src/features/plugins/builtin/meta.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("desktop sidebar aligns with HomeLab OS 5+5+1 structure", () => {
  const shell = fs.readFileSync(path.join(ROOT, "src/components/v5/ConsoleShell.tsx"), "utf8");
  const primaryBlock = shell.slice(shell.indexOf("const RAIL_PRIMARY"), shell.indexOf("const RAIL_SERVICES"));
  const servicesBlock = shell.slice(shell.indexOf("const RAIL_SERVICES"), shell.indexOf("const MOBILE_DOCK_TABS"));

  const primaryIds = [...primaryBlock.matchAll(/\{\s*id:\s*"([^"]+)"/g)].map((m) => m[1]);
  const serviceIds = [...servicesBlock.matchAll(/\{\s*id:\s*"([^"]+)"/g)].map((m) => m[1]);

  assert.deepEqual(primaryIds, ["overview", "topology", "clients", "hardware", "timeline"]);
  assert.deepEqual(serviceIds, ["proxy", "dns", "policy", "speed", "plugins"]);
});

test("plugins built-in list keeps only real extension/integration tools", () => {
  assert.deepEqual([...BUILTIN_IDS], ["sidestore", "wol", "ha"]);
});

test("legacy URLs and deep links redirect cleanly to consolidated homes", () => {
  assert.deepEqual(parseRouteFromUrl("/firewall", "", ""), {
    module: "policy",
    tab: "firewall",
    clientId: null,
    policyMac: "",
  });

  assert.deepEqual(parseRouteFromUrl("/diagnose", "?mac=aa:bb:cc:dd:ee:ff", ""), {
    module: "settings",
    tab: "maintenance",
    clientId: null,
    policyMac: "AA:BB:CC:DD:EE:FF",
  });

  assert.deepEqual(parseRouteFromUrl("/tools", "", ""), {
    module: "settings",
    tab: "maintenance",
    clientId: null,
    policyMac: "",
  });

  assert.equal(normalizeTab("settings", "update"), "about");
  assert.deepEqual(parseRouteFromUrl("/settings", "?tab=update", ""), {
    module: "settings",
    tab: "about",
    clientId: null,
    policyMac: "",
  });

  // Legacy plugin ?builtin= deep links
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=ipv6", "")?.module, "policy");
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=ipv6", "")?.tab, "firewall");
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=security", "")?.module, "policy");
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=security", "")?.tab, "firewall");
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=ai", "")?.module, "settings");
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=ai", "")?.tab, "ai");
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=doctor", "")?.module, "settings");
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=doctor", "")?.tab, "maintenance");
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=vendors", "")?.module, "settings");
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=vendors", "")?.tab, "maintenance");
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=dns", "")?.module, "dns");
  assert.equal(parseRouteFromUrl("/plugins", "?builtin=proxy", "")?.module, "proxy");

  // Device MAC preserved on Settings -> maintenance URL
  assert.equal(
    buildRouteUrl({
      module: "settings",
      tab: "maintenance",
      clientId: null,
      policyMac: "AA:BB:CC:DD:EE:FF",
    }),
    "/settings?tab=maintenance&mac=AA%3ABB%3ACC%3ADD%3AEE%3AFF",
  );
});

test("Settings hosts AI Assistant, Maintenance, About+Update, and collapsed License disclosure", () => {
  const settings = fs.readFileSync(path.join(ROOT, "src/components/v5/SettingsV5.tsx"), "utf8");
  const firewall = fs.readFileSync(path.join(ROOT, "src/features/firewall/FirewallPage.tsx"), "utf8");

  // AI & Maintenance moved into Settings
  assert.match(settings, /id:\s*"ai"/);
  assert.match(settings, /id:\s*"maintenance"/);
  assert.match(settings, /<AISettingsSection \/>/);
  assert.match(settings, /<MaintenanceSettingsSection/);

  // Update merged into About; no standalone update section
  assert.doesNotMatch(settings, /id:\s*"update"/);
  assert.doesNotMatch(settings, /activeSection === "update"/);
  assert.match(settings, /activeSection === "about"[\s\S]*<UpdatePanel\b/);

  // Licenses & Attributions collapsed by default
  assert.match(settings, /useState\(false\)/);
  assert.match(settings, /aria-expanded=\{licensesOpen\}/);
  assert.match(settings, /\{licensesOpen && \(/);

  // FirewallPage embeds IPv6 suffix allow & Security check directly
  assert.match(firewall, /<IPv6Panel/);
  assert.match(firewall, /<SecurityPanel/);
  assert.match(settings, /<UpdatePanel showSnapshots=\{false\} \/>/);
});

test("Hardware omits port device distribution, Clients sort has single chevron, and Policy has no duplicate device tab", () => {
  const hardware = fs.readFileSync(path.join(ROOT, "src/components/v5/HardwareV5.tsx"), "utf8");
  const clientsList = fs.readFileSync(path.join(ROOT, "src/features/clients/ClientListView.tsx"), "utf8");
  const policyPage = fs.readFileSync(path.join(ROOT, "src/features/policy/PolicyPage.tsx"), "utf8");
  const clientDetail = fs.readFileSync(path.join(ROOT, "src/features/clients/ClientDetail.tsx"), "utf8");

  assert.doesNotMatch(hardware, /网口设备分布/);
  assert.match(clientsList, /aria-label=\{tr\("终端排序"\)\}[\s\S]{0,220}!bg-none/);
  assert.doesNotMatch(policyPage, /id:\s*"device"/);
  assert.equal(normalizeTab("policy", "device"), "rules");
  assert.match(clientDetail, /查看策略总表 →/);

  const settings = fs.readFileSync(path.join(ROOT, "src/components/v5/SettingsV5.tsx"), "utf8");
  const proxyTab = fs.readFileSync(path.join(ROOT, "src/features/proxy/ProxyOverviewTab.tsx"), "utf8");
  const charts = fs.readFileSync(path.join(ROOT, "src/components/v5/primitives/Charts.tsx"), "utf8");
  assert.doesNotMatch(settings, /\["ZTEClash"/);
  assert.doesNotMatch(proxyTab, /代理分流总开关/);
  assert.match(charts, /case "openai":/);

  // Plugins module exposes Market as a top tab beside Plugins Management
  const appSrc = fs.readFileSync(path.join(ROOT, "src/App.tsx"), "utf8");
  assert.match(appSrc, /plugins:\s*\[\s*\{\s*id:\s*"main"[\s\S]*?id:\s*"market"/);
  assert.deepEqual(parseRouteFromUrl("/plugins", "?tab=market", ""), {
    module: "plugins",
    tab: "market",
    clientId: null,
    policyMac: "",
  });
});
