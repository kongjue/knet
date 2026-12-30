import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolveOutPath } from "../scripts/pack.mjs";
import { isPackageName, PACKAGE_ACCEPT } from "../src/features/plugins/packageName.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("package names: .kpkg and .rpkg in any case are accepted, others are rejected", () => {
  for (const name of ["knet-console-0.8.0.kpkg", "zteclash-1.0-arm64.rpkg", "A.KPKG", "b.RPKG", "c.Kpkg"]) {
    assert.equal(isPackageName(name), true, name);
  }
  for (const name of ["zteplus.xz", "a.pkg", "a.zip", "a.kpkg.zip", "kpkg", "a.kpkgx", "a.xpkg", ""]) {
    assert.equal(isPackageName(name), false, name);
  }
  assert.deepEqual(PACKAGE_ACCEPT.split(","), [".kpkg", ".rpkg"]);
});

test("pack --out defaults to .kpkg and rejects other extensions", () => {
  const manifest = { id: "knet-console", version: "0.8.0" };
  assert.match(resolveOutPath("", manifest), /knet-console-0\.8\.0\.kpkg$/);
  assert.equal(resolveOutPath("out/a.kpkg", manifest), path.resolve("out/a.kpkg"));
  assert.equal(resolveOutPath("out/a.RPKG", manifest), path.resolve("out/a.RPKG"));
  assert.throws(() => resolveOutPath("out/a.zip", manifest), /\.kpkg/);
});

test("update and plugin UI reuse centralized packageName helper", () => {
  const updatePanel = fs.readFileSync(path.join(ROOT, "src/features/settings/update/UpdatePanel.tsx"), "utf8");
  const updateApi = fs.readFileSync(path.join(ROOT, "src/features/settings/update/api.ts"), "utf8");
  const pluginActions = fs.readFileSync(path.join(ROOT, "src/features/plugins/PluginActions.tsx"), "utf8");
  const pluginsView = fs.readFileSync(path.join(ROOT, "src/features/plugins/PluginsView.tsx"), "utf8");
  assert.match(updatePanel, /accept=\{PACKAGE_ACCEPT \+ ",\.xz"\}/);
  assert.match(pluginsView, /accept=\{PACKAGE_ACCEPT \+ ",\.xz"\}/);
  assert.match(updateApi, /isPackageName\(lower\)/);
  assert.match(pluginActions, /isPackageName\(a\.name\)/);
  assert.doesNotMatch(updateApi, /\.endsWith\(["']\.rpkg["']\)/);
  assert.doesNotMatch(pluginActions, /\.endsWith\(["']\.rpkg["']\)/);
});
