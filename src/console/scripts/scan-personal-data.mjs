#!/usr/bin/env node
// Repeatable scanner for personal/household data leaks and accidentally committed keys.
// Reports file path, line number, and finding category without printing raw values.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(ROOT, "../..");

const SCAN_DIRS = ["mock", "demo", "src", "public", "package", "scripts"];
const EXTRA_DOCS = [path.join(REPO_ROOT, "docs", "界面差异清单.md")];
const TEXT_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|html|css|svg|md)$/i;

const MAC_RE = /\b(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}\b/g;
const PERSONAL_SUBNET_RE = /\b192\.168\.5\.\w+\b/g;
const REAL_IPV6_PREFIX_RE = /\b(?:240[0-9a-f]|2001:(?!db8\b))[0-9a-f:]*(?:::[0-9a-f]*\/\d+|:[0-9a-f]{1,4}:[0-9a-f]{1,4})/gi;
const REAL_ISP_COMBO_RE = /\b(?:AS4134|AS4837|AS9808)\b|联通副线|电信主线/g;
const PRIVATE_KEY_RE = /rpkg-v1-seed\s+[0-9a-f]{64}|-----BEGIN (?:OPENSSH |RSA |EC )?PRIVATE KEY-----/i;
const IPV4_RE = /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g;

function isAllowedIpv4(ip, relPath) {
  // Loopback, unspecified, broadcast, subnet masks
  if (/^(?:0\.0\.0\.0|127\.|255\.255\.)/.test(ip)) return true;
  // RFC 5737 documentation ranges
  if (/^(?:192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/.test(ip)) return true;
  // RFC 1918 private ranges (excluding personal 192.168.5.x checked separately)
  if (/^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(ip)) return !ip.startsWith("192.168.5.");
  // RFC 6598 CGNAT & RFC 2544 benchmarking / Fake-IP
  if (/^(?:100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|198\.1[89]\.)/.test(ip)) return true;
  // Well-known public DNS resolvers
  if (/^(?:1\.1\.1\.1|1\.0\.0\.1|8\.8\.8\.8|8\.8\.4\.4|9\.9\.9\.9|1\.12\.12\.12|114\.114\.114\.114|119\.29\.29\.29|180\.76\.76\.76|223\.5\.5\.5|223\.6\.6\.6)$/.test(ip)) {
    return true;
  }
  // SVG path numbers in icon/chart files (not actual IP addresses)
  if (relPath === "src/components/v5/DomainBrandIcon.tsx" || relPath === "src/components/v5/primitives/Charts.tsx" || relPath === "src/features/proxy/PolicyGroupIcon.tsx") {
    return true;
  }
  return false;
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "release" || entry.name === ".keys") {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile() && TEXT_EXT.test(entry.name)) out.push(full);
  }
  return out;
}

export function scanPersonalData() {
  const files = [];
  for (const d of SCAN_DIRS) walkFiles(path.join(ROOT, d), files);
  for (const extra of EXTRA_DOCS) {
    if (fs.existsSync(extra)) files.push(extra);
  }

  const findings = [];
  for (const full of files) {
    const rel = path.relative(ROOT, full).replace(/\\/g, "/");
    // Skip this scanner's own rule definitions.
    if (rel === "scripts/scan-personal-data.mjs") continue;

    const text = fs.readFileSync(full, "utf8");
    const lines = text.split(/\r?\n/);

    lines.forEach((line, idx) => {
      const lineNo = idx + 1;

      if (PRIVATE_KEY_RE.test(line)) {
        findings.push({ file: rel, line: lineNo, kind: "private-key-material" });
      }
      if (PERSONAL_SUBNET_RE.test(line)) {
        findings.push({ file: rel, line: lineNo, kind: "personal-lan-subnet" });
      }
      PERSONAL_SUBNET_RE.lastIndex = 0;

      for (const m of line.matchAll(MAC_RE)) {
        const normalized = m[0].toLowerCase().replaceAll("-", ":");
        if (!normalized.startsWith("02:00:00:")) {
          findings.push({ file: rel, line: lineNo, kind: "non-doc-mac-address" });
        }
      }

      if (REAL_IPV6_PREFIX_RE.test(line)) {
        findings.push({ file: rel, line: lineNo, kind: "non-doc-ipv6-prefix" });
      }
      REAL_IPV6_PREFIX_RE.lastIndex = 0;

      if (REAL_ISP_COMBO_RE.test(line)) {
        findings.push({ file: rel, line: lineNo, kind: "real-isp-or-asn-fixture" });
      }
      REAL_ISP_COMBO_RE.lastIndex = 0;

      for (const m of line.matchAll(IPV4_RE)) {
        if (!isAllowedIpv4(m[0], rel)) {
          findings.push({ file: rel, line: lineNo, kind: "unexpected-public-ipv4" });
        }
      }
    });
  }

  // Also ensure no stray key/pem files exist outside .keys/
  for (const d of SCAN_DIRS) {
    const base = path.join(ROOT, d);
    if (!fs.existsSync(base)) continue;
    const stack = [base];
    while (stack.length) {
      const cur = stack.pop();
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (/\.(key|pem|p12|keystore)$/i.test(entry.name)) {
          findings.push({
            file: path.relative(ROOT, full).replace(/\\/g, "/"),
            line: 0,
            kind: "unignored-key-file",
          });
        }
      }
    }
  }

  return { scannedFiles: files.length, findings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { scannedFiles, findings } = scanPersonalData();
  if (findings.length > 0) {
    console.error(`Personal data scan FAILED: ${findings.length} finding(s) across ${scannedFiles} file(s):`);
    for (const f of findings) {
      console.error(`  - ${f.file}${f.line ? `:${f.line}` : ""} [${f.kind}]`);
    }
    process.exit(1);
  }
  console.log(`Personal data scan PASS (${scannedFiles} files checked, 0 findings).`);
}
