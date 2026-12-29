import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The base revokes approval when the interface bytes change, a rollback included.
// Without a fresh trial the refresh the dialog asks for lands on the rescue page.
test("interface rollback on the update page starts a trial of the restored version", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/features/settings/update/UpdatePanel.tsx"), "utf8");
  const start = src.indexOf('"ui-rollback",');
  assert.ok(start > 0, "ui-rollback action not found");
  const block = src.slice(start, src.indexOf('tr("界面已退回上一版")', start));
  assert.match(block, /await rollbackRpkg\(uiItem\.id\)/);
  assert.match(block, /await beginUiTrial\(/);
});
