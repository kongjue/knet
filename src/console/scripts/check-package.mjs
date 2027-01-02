#!/usr/bin/env node
// Repeatable end-to-end check: personal data scan + build + .kpkg pack & verify.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanPersonalData } from "./scan-personal-data.mjs";
import { pack } from "./pack.mjs";

const __filename = fileURLToPath(import.meta.url);

function main() {
  const { scannedFiles, findings } = scanPersonalData();
  if (findings.length > 0) {
    console.error(`FAIL: personal data scan found ${findings.length} issue(s):`);
    for (const f of findings) {
      console.error(`  - ${f.file}${f.line ? `:${f.line}` : ""} [${f.kind}]`);
    }
    process.exit(1);
  }
  console.log(`PASS: personal data scan (${scannedFiles} files checked)`);

  const summary = pack(process.argv.slice(2));
  if (summary.stageOnly && summary.lintValid) {
    console.log("PASS: unsigned stage lint only. No archive created or signature verified.");
    return;
  }
  if (!summary.lintValid || summary.signatureStatus !== "verified") {
    throw new Error("Package lint or signature verification did not pass");
  }
  console.log("PASS: .kpkg build, lint, pack and verify succeeded.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    main();
  } catch (err) {
    console.error(`check-package.mjs error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
