// Stages pre-gzipped KNet Console assets from src/console/dist into
// src/zteplus/web/console_dist for -tags embed_console single-binary builds.
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { injectConsoleMeta, verifyRootAssetPaths } from '../src/console/scripts/pack.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const distDir = join(root, 'src/console/dist');
const outDir = join(root, 'src/zteplus/web/console_dist');

function walkFiles(dir, base = dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, base, acc);
    } else if (st.isFile()) {
      const rel = relative(base, full).split(sep).join('/');
      if (rel.endsWith('.map')) continue;
      acc.push({ full, rel });
    }
  }
  return acc;
}

const versions = JSON.parse(readFileSync(join(root, 'versions.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(root, 'src/console/package/manifest.json'), 'utf8'));

if (versions.console !== manifest.version) {
  throw new Error(
    `Version mismatch: versions.json console=${versions.console} != manifest.json version=${manifest.version}`,
  );
}

const files = walkFiles(distDir).sort((a, b) => a.rel.localeCompare(b.rel));
if (!files.some((f) => f.rel === 'index.html')) {
  throw new Error('src/console/dist/index.html not found; build src/console first');
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const filesMeta = {};
const overallHash = createHash('sha256');
let totalRaw = 0;
let totalGzip = 0;

for (const { full, rel } of files) {
  let raw = readFileSync(full);
  if (rel === 'index.html') {
    const html = injectConsoleMeta(raw.toString('utf8'), manifest);
    verifyRootAssetPaths(html);
    raw = Buffer.from(html, 'utf8');
  }
  const sha = createHash('sha256').update(raw).digest('hex');
  // Deterministic mtime=0 gzip header so builds are reproducible.
  const gz = gzipSync(raw, { level: 9, mtime: 0 });
  const dst = join(outDir, rel + '.gz');
  mkdirSync(dirname(dst), { recursive: true });
  writeFileSync(dst, gz);

  filesMeta[rel] = {
    sha256: sha,
    size: raw.length,
    gzip_size: gz.length,
  };
  overallHash.update(`${rel}:${sha}\n`);
  totalRaw += raw.length;
  totalGzip += gz.length;
}

const meta = {
  id: manifest.id || 'knet-console',
  version: manifest.version,
  revision: Number(manifest.revision) || 1,
  sha256: overallHash.digest('hex'),
  files: filesMeta,
};

writeFileSync(join(outDir, 'console-meta.json'), JSON.stringify(meta, null, 2) + '\n');

const kb = (n) => `${(n / 1024).toFixed(1)} KiB`;
console.log(
  `Staged embedded console ${meta.id}@${meta.version}+${meta.revision}: ${files.length} files, raw ${kb(totalRaw)} -> gzip ${kb(totalGzip)}`,
);
