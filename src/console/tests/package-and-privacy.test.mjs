import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { injectConsoleMeta, verifyRootAssetPaths } from "../scripts/pack.mjs";
import { scanPersonalData } from "../scripts/scan-personal-data.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("vite.config.ts builds to local src/console/dist and never writes to ../src/zteplus/web/dist", () => {
  const cfg = fs.readFileSync(path.join(ROOT, "vite.config.ts"), "utf8");
  assert.doesNotMatch(cfg, /src\/zteplus\/web\/dist/);
  assert.match(cfg, /outDir:\s*["']dist["']/);
});

test("package/manifest.json conforms to console-contract 1.0 page plugin spec", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package", "manifest.json"), "utf8"));
  assert.equal(manifest.format, 1);
  assert.equal(manifest.id, "knet-console");
  assert.equal(manifest.name, "KNet Console");
  assert.equal(manifest.version, JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version);
  assert.equal(manifest.revision, 1);
  assert.equal(manifest.kind, "page");
  assert.equal(manifest.arch, "any");
  assert.deepEqual(manifest.console, { contract_major: 1, min_minor: 0 });
  assert.ok(manifest.web_ui && typeof manifest.web_ui.static_dir === "string" && manifest.web_ui.static_dir.length > 0);
  assert.equal(manifest.web_ui.title, "KNet Console");
});

test("packaged notices preserve the upstream MIT license and runtime attributions", () => {
  const license = fs.readFileSync(path.join(ROOT, "LICENSE"));
  assert.equal(createHash("sha256").update(license).digest("hex"),
    "10a4dfbb85f4e6ccd1a020a51f4ca196a8a1169c523d032a1f4b636015e1e593");
  const notice = fs.readFileSync(path.join(ROOT, "NOTICE.md"), "utf8");
  assert.match(notice, /a8f47577803451fc0c06c89adb47c60551927747/);
  assert.match(notice, /e0ee0992efc6865684d2b0898bb89e41a5b47949/);
  const require = createRequire(import.meta.url);
  for (const [name, from] of [["react"], ["react-dom"], ["kubai-icons-react"],
    ["scheduler", "react-dom"], ["kubai-icons", "kubai-icons-react"]]) {
    const resolve = from ? createRequire(require.resolve(from + "/package.json")) : require;
    const dir = path.dirname(resolve.resolve(name + "/package.json"));
    assert.ok(notice.includes(fs.readFileSync(path.join(dir, "LICENSE"), "utf8").trim()), name);
  }
  assert.ok(notice.includes(fs.readFileSync(path.join(ROOT, "vendor/liquid-glass/LICENSE"), "utf8").trim()));
});

test("injectConsoleMeta writes console-ui meta tag cleanly and verifyRootAssetPaths enforces root /assets/", () => {
  const sampleHtml = '<!doctype html><html><head><meta charset="UTF-8" /><script type="module" src="/assets/index-abc.js"></script></head><body></body></html>';
  const manifest = { id: "knet-console", version: "0.8.0", revision: 1 };
  const injected = injectConsoleMeta(sampleHtml, manifest);
  assert.match(injected, /<meta name="console-ui" content="knet-console@0\.8\.0\+1" \/>/);
  // Idempotent on second call
  const reinjected = injectConsoleMeta(injected, manifest);
  assert.equal((reinjected.match(/name="console-ui"/g) || []).length, 1);

  assert.doesNotThrow(() => verifyRootAssetPaths(injected));
  assert.throws(() => verifyRootAssetPaths('<script src="./assets/index.js"></script>'));
});

test("personal data scan passes with zero findings", () => {
  const { findings } = scanPersonalData();
  assert.deepEqual(findings, []);
});

test("KNet Console product name and knet-shell cache prefix are consistent", () => {
  const productTs = fs.readFileSync(path.join(ROOT, "src", "config", "product.ts"), "utf8");
  assert.match(productTs, /PRODUCT_NAME\s*=\s*"KNet Console"/);
  assert.match(productTs, /PRODUCT_PACKAGE_ID\s*=\s*"knet-console"/);

  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /<title>KNet Console<\/title>/);
  assert.match(html, /name="apple-mobile-web-app-title" content="KNet Console"/);

  for (const mf of ["manifest.json", "manifest-en.json"]) {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, "public", mf), "utf8"));
    assert.equal(data.name, "KNet Console");
    assert.equal(data.short_name, "KNet Console");
  }

  const sw = fs.readFileSync(path.join(ROOT, "public", "sw.js"), "utf8");
  assert.match(sw, /CACHE_PREFIX\s*=\s*"knet-shell-"/);
  assert.match(sw, /homelab-shell-/);

  const mark = fs.readFileSync(path.join(ROOT, "src", "components", "v5", "KNetMark.tsx"), "utf8");
  assert.match(mark, /export function KNetMark/);
  const forms = fs.readFileSync(path.join(ROOT, "src", "components", "v5", "primitives", "FormPrimitives.tsx"), "utf8");
  assert.doesNotMatch(forms, /HomeLabBrandH/);
});
