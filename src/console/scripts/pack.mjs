#!/usr/bin/env node
// Cross-platform (Windows & Linux) packager for the knet-console kind:"page" .kpkg bundle.
// Pipeline: build -> inject <meta name="console-ui"> -> stage plugin dir -> rpkg lint/pack/verify.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(ROOT, "../..");
const MANIFEST_PATH = path.join(ROOT, "package", "manifest.json");
const DIST_DIR = path.join(ROOT, "dist");
const RELEASE_DIR = path.join(ROOT, "release");
const STAGE_DIR = path.join(RELEASE_DIR, "stage");
const DEFAULT_KEY_DIR = path.join(ROOT, ".keys");
const DEFAULT_KEY_PATH = path.join(DEFAULT_KEY_DIR, "knet-console-dev.key");
const DEFAULT_PUB_PATH = path.join(DEFAULT_KEY_DIR, "knet-console-dev.pub");

const KEY_PREFIX = "rpkg-v1-seed ";
const PUB_PREFIX = "rpkg-v1-public ";
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export function injectConsoleMeta(html, manifest) {
  const value = `${manifest.id}@${manifest.version}+${manifest.revision}`;
  const tag = `<meta name="console-ui" content="${value}" />`;
  const existingRe = /<meta\s+[^>]*name=["']console-ui["'][^>]*>/i;
  if (existingRe.test(html)) {
    return html.replace(existingRe, tag);
  }
  const charsetRe = /(<meta\s+charset=["'][^"']+["']\s*\/?>)/i;
  if (charsetRe.test(html)) {
    return html.replace(charsetRe, `$1\n    ${tag}`);
  }
  const headRe = /(<head[^>]*>)/i;
  if (headRe.test(html)) {
    return html.replace(headRe, `$1\n    ${tag}`);
  }
  throw new Error("index.html is missing <head>; cannot inject console-ui meta tag");
}

export function verifyRootAssetPaths(html) {
  const assetRefs = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/gi)].map((m) => m[1]);
  const hasRootAssets = assetRefs.some((ref) => ref.startsWith("/assets/"));
  if (!hasRootAssets) {
    throw new Error("Built index.html does not reference any root-relative /assets/ bundle");
  }
  const badRelative = assetRefs.filter((ref) => /^\.\.?\//.test(ref));
  if (badRelative.length > 0) {
    throw new Error(`Built index.html contains non-root relative asset paths: ${badRelative.join(", ")}`);
  }
  return assetRefs;
}

export function derivePublicKeyFromSeedFile(keyPath) {
  const raw = fs.readFileSync(keyPath, "utf8").trim();
  const hex = raw.startsWith(KEY_PREFIX) ? raw.slice(KEY_PREFIX.length).trim() : raw;
  const seed = Buffer.from(hex, "hex");
  if (seed.length !== 32) {
    throw new Error(`Invalid Ed25519 signing seed in ${keyPath} (expected 32 bytes)`);
  }
  const privKey = crypto.createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
  const spki = crypto.createPublicKey(privKey).export({ format: "der", type: "spki" });
  const rawPub = spki.subarray(spki.length - 32);
  return `${PUB_PREFIX}${rawPub.toString("hex")}\n`;
}

function parseArgs(argv) {
  const opts = {
    skipBuild: false,
    stageOnly: false,
    key: "",
    pub: "",
    rpkg: "",
    go: "",
    out: "",
    format: "tar.gz",
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--skip-build") opts.skipBuild = true;
    else if (a === "--stage-only") opts.stageOnly = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--key") opts.key = argv[++i] ?? "";
    else if (a === "--pub") opts.pub = argv[++i] ?? "";
    else if (a === "--rpkg") opts.rpkg = argv[++i] ?? "";
    else if (a === "--go") opts.go = argv[++i] ?? "";
    else if (a === "--out") opts.out = argv[++i] ?? "";
    else if (a === "--format") opts.format = argv[++i] ?? "tar.gz";
    else if (a === "-h" || a === "--help") {
      console.log(`Usage: node scripts/pack.mjs [options]

Options:
  --skip-build          Skip pnpm build and reuse src/console/dist
  --stage-only          Stage and lint only, without loading keys or producing an archive
  --key <path>          Ed25519 signing seed file (overrides RPKG_SIGNING_KEY)
  --pub <path>          Optional Ed25519 public key file (auto-derived if omitted)
  --rpkg <path>         Prebuilt rpkg executable (overrides RPKG_BIN)
  --go <path>           Go binary used to build src/zteplus/cmd/rpkg (overrides GO_BIN)
  --out <path>          Output .kpkg path (.rpkg also accepted; default: release/<id>-<version>.kpkg)
  --format <fmt>        Archive format: tar.gz (default) or tar
  --json                Print final summary as JSON
`);
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  return opts;
}

function runCmd(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    ...options,
  });
  if (res.error) {
    throw new Error(`Failed to run ${cmd}: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const detail = options.capture ? `\n${res.stdout || ""}\n${res.stderr || ""}`.trim() : "";
    throw new Error(`Command exited with code ${res.status}: ${cmd} ${args.join(" ")}${detail ? "\n" + detail : ""}`);
  }
  return res;
}

function findGoBinary(explicit) {
  const cands = [
    explicit,
    process.env.GO_BIN,
    process.platform === "win32" ? "go.exe" : "go",
    ...(process.platform === "win32"
      ? [
          "C:\\Program Files\\Go\\bin\\go.exe",
          "C:\\Go\\bin\\go.exe",
          path.join(process.env.LOCALAPPDATA || "", "Programs", "Go", "bin", "go.exe"),
        ]
      : ["/usr/local/go/bin/go", "/usr/bin/go"]),
  ].filter(Boolean);

  for (const cand of cands) {
    if (path.isAbsolute(cand) && !fs.existsSync(cand)) continue;
    const probe = spawnSync(cand, ["version"], { encoding: "utf8", stdio: "pipe" });
    if (!probe.error && probe.status === 0) return cand;
  }
  return null;
}

function resolveRpkgBinary(opts) {
  const explicit = opts.rpkg || process.env.RPKG_BIN;
  if (explicit) {
    const resolved = path.resolve(explicit);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Configured rpkg binary does not exist: ${resolved}`);
    }
    return { bin: resolved, source: "explicit" };
  }

  const rpkgSrcDir = path.join(REPO_ROOT, "src", "zteplus");
  const rpkgCmdDir = path.join(rpkgSrcDir, "cmd", "rpkg");
  if (!fs.existsSync(rpkgCmdDir)) {
    throw new Error(
      `Cannot find rpkg source at ${rpkgCmdDir}. Pass --rpkg <path> or set RPKG_BIN when building outside zteplus.`,
    );
  }

  const goBin = findGoBinary(opts.go);
  if (!goBin) {
    throw new Error("Go toolchain not found. Install Go or pass --rpkg <path> / --go <path>.");
  }

  const binDir = path.join(RELEASE_DIR, ".bin");
  fs.mkdirSync(binDir, { recursive: true });
  const exeName = process.platform === "win32" ? "rpkg.exe" : "rpkg";
  const builtBin = path.join(binDir, exeName);

  runCmd(goBin, ["build", "-o", builtBin, "./cmd/rpkg"], {
    cwd: rpkgSrcDir,
    capture: true,
  });
  return { bin: builtBin, source: rpkgCmdDir };
}

function runFrontendBuild() {
  const isWin = process.platform === "win32";
  const res = spawnSync(isWin ? "pnpm.cmd" : "pnpm", ["run", "build"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: isWin,
  });
  if (res.error || res.status !== 0) {
    throw new Error(`Frontend build failed (exit=${res.status ?? "error"})`);
  }
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

function ensureSigningKey(opts, rpkgBin) {
  const envKey = process.env.RPKG_SIGNING_KEY || process.env.KNET_SIGNING_KEY || process.env.HOMELAB_SIGNING_KEY || "";
  const explicitKey = opts.key || envKey;
  let keyPath = explicitKey ? path.resolve(explicitKey) : DEFAULT_KEY_PATH;
  let pubPath = opts.pub ? path.resolve(opts.pub) : "";
  let keyMode = explicitKey ? (opts.key ? "cli" : "env") : "default-gitignored";

  if (!explicitKey) {
    fs.mkdirSync(DEFAULT_KEY_DIR, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(keyPath)) {
      runCmd(rpkgBin, ["keygen", "-key", keyPath, "-pub", DEFAULT_PUB_PATH], { capture: true });
    }
    if (!pubPath) pubPath = DEFAULT_PUB_PATH;
  } else if (!fs.existsSync(keyPath)) {
    throw new Error(`Signing key file does not exist: ${keyPath}`);
  }

  if (!pubPath || !fs.existsSync(pubPath)) {
    fs.mkdirSync(RELEASE_DIR, { recursive: true });
    pubPath = path.join(RELEASE_DIR, ".verify-pub.tmp");
    fs.writeFileSync(pubPath, derivePublicKeyFromSeedFile(keyPath), "utf8");
  }

  return { keyPath, pubPath, keyMode };
}

/** Our packages end in .kpkg; .rpkg has the same format and is still accepted. */
export function resolveOutPath(out, manifest) {
  if (!out) return path.join(RELEASE_DIR, `${manifest.id}-${manifest.version}.kpkg`);
  if (!/\.[kr]pkg$/i.test(out)) throw new Error(`--out must end in .kpkg (or .rpkg): ${out}`);
  return path.resolve(out);
}

export function pack(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const manifestRaw = fs.readFileSync(MANIFEST_PATH, "utf8");
  const manifest = JSON.parse(manifestRaw);
  const outPkg = resolveOutPath(opts.out, manifest);

  if (manifest.kind !== "page") {
    throw new Error(`Expected manifest.kind="page", got ${JSON.stringify(manifest.kind)}`);
  }
  const staticDir = manifest.web_ui?.static_dir;
  if (!staticDir) {
    throw new Error("manifest.json must declare web_ui.static_dir");
  }
  if (!manifest.console || manifest.console.contract_major < 1 || manifest.console.min_minor < 0) {
    throw new Error("manifest.json must declare a valid console contract field");
  }

  const licensePath = path.join(ROOT, "LICENSE");
  const noticePath = path.join(ROOT, "NOTICE.md");
  for (const required of [licensePath, noticePath]) {
    if (!fs.existsSync(required)) {
      throw new Error(`Required legal/notice file missing: ${required}`);
    }
  }

  if (!opts.skipBuild) {
    runFrontendBuild();
  }

  const builtIndex = path.join(DIST_DIR, "index.html");
  if (!fs.existsSync(builtIndex)) {
    throw new Error(`Missing built index.html at ${builtIndex}. Run without --skip-build first.`);
  }

  const rawHtml = fs.readFileSync(builtIndex, "utf8");
  verifyRootAssetPaths(rawHtml);
  const injectedHtml = injectConsoleMeta(rawHtml, manifest);

  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  fs.mkdirSync(STAGE_DIR, { recursive: true });

  fs.copyFileSync(MANIFEST_PATH, path.join(STAGE_DIR, "manifest.json"));
  fs.copyFileSync(licensePath, path.join(STAGE_DIR, "LICENSE"));
  fs.copyFileSync(noticePath, path.join(STAGE_DIR, "NOTICE.md"));

  const stagedSiteDir = path.join(STAGE_DIR, staticDir);
  copyDirRecursive(DIST_DIR, stagedSiteDir);
  fs.writeFileSync(path.join(stagedSiteDir, "index.html"), injectedHtml, "utf8");

  const { bin: rpkgBin, source: rpkgSource } = resolveRpkgBinary(opts);

  const lintOut = runCmd(rpkgBin, ["lint", "-format", opts.format, "-dir", STAGE_DIR], { capture: true }).stdout;
  const lintReport = JSON.parse(lintOut);
  if (lintReport.valid !== true) throw new Error("rpkg lint failed");
  if (opts.stageOnly) {
    const result = { stageOnly: true, stageDir: STAGE_DIR, lintValid: true, signatureStatus: "not_checked" };
    console.log(opts.json ? JSON.stringify(result) : "Staged and linted without signing: " + STAGE_DIR);
    return result;
  }
  const { keyPath, pubPath, keyMode } = ensureSigningKey(opts, rpkgBin);

  fs.mkdirSync(path.dirname(outPkg), { recursive: true });

  const packOut = runCmd(
    rpkgBin,
    ["pack", "-format", opts.format, "-dir", STAGE_DIR, "-key", keyPath, "-out", outPkg],
    { capture: true },
  ).stdout;
  const packReport = JSON.parse(packOut);

  const verifyOut = runCmd(rpkgBin, ["verify", "-in", outPkg, "-pub", pubPath], { capture: true }).stdout;
  const verifyReport = JSON.parse(verifyOut);

  if (verifyReport.signature_status !== "verified") {
    throw new Error(`Signature verification failed: ${verifyReport.signature_status}`);
  }
  const filesSet = new Set((verifyReport.files || []).map((f) => f.path));
  for (const mustHave of ["manifest.json", "LICENSE", "NOTICE.md", `${staticDir}/index.html`]) {
    if (!filesSet.has(mustHave)) {
      throw new Error(`Packed .kpkg is missing required entry: ${mustHave}`);
    }
  }

  const consoleRecognized = Boolean(
    verifyReport.manifest?.console &&
      verifyReport.manifest.console.contract_major === manifest.console.contract_major &&
      verifyReport.manifest.console.min_minor === manifest.console.min_minor,
  );

  const pkgBytes = fs.statSync(outPkg).size;
  const sha256 = verifyReport.package_sha256;
  const sumsPath = path.join(path.dirname(outPkg), "SHA256SUMS.txt");
  fs.writeFileSync(sumsPath, `${sha256}  ${path.basename(outPkg)}\n`, "utf8");

  const summary = {
    outputPath: outPkg,
    sumsPath,
    stageDir: STAGE_DIR,
    rpkgSource,
    keyMode,
    id: verifyReport.manifest.id,
    version: verifyReport.manifest.version,
    revision: verifyReport.manifest.revision,
    kind: verifyReport.manifest.kind,
    arch: verifyReport.manifest.arch,
    consoleMeta: `${manifest.id}@${manifest.version}+${manifest.revision}`,
    consoleRecognizedByRpkg: consoleRecognized,
    consoleSpec: verifyReport.manifest.console ?? null,
    format: opts.format,
    packageBytes: pkgBytes,
    expandedBytes: verifyReport.expanded_bytes,
    estimatedDiskBytes: verifyReport.estimated_disk_bytes,
    fileCount: verifyReport.files.length,
    sha256,
    signatureStatus: verifyReport.signature_status,
    publisher: verifyReport.publisher,
    warnings: verifyReport.warnings || [],
    lintValid: Boolean(lintReport.valid),
    packSha256: packReport.package_sha256,
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`=== ${summary.id} .kpkg BUILD & VERIFY SUMMARY ===`);
    console.log(`Output          : ${summary.outputPath}`);
    console.log(`ID / Version    : ${summary.consoleMeta} (kind=${summary.kind}, arch=${summary.arch})`);
    console.log(
      `Console Field   : ${summary.consoleRecognizedByRpkg ? JSON.stringify(summary.consoleSpec) : "NOT recognized by current rpkg binary"}`,
    );
    console.log(`rpkg Tool       : ${summary.rpkgSource}`);
    console.log(`Signing Key     : ${summary.keyMode}`);
    console.log(`Package Size    : ${summary.packageBytes.toLocaleString()} bytes (${(summary.packageBytes / 1024).toFixed(1)} KiB)`);
    console.log(`Expanded Size   : ${summary.expandedBytes.toLocaleString()} bytes (${(summary.expandedBytes / 1024).toFixed(1)} KiB)`);
    console.log(`Archive Files   : ${summary.fileCount}`);
    console.log(`Signature       : ${summary.signatureStatus} (publisher=${summary.publisher})`);
    console.log(`SHA-256         : ${summary.sha256}`);
  }

  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    pack();
  } catch (err) {
    console.error(`pack.mjs error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
