import test from "node:test";
import assert from "node:assert/strict";
import { builtinMock } from "../mock/builtin.mjs";

test("AI tool visibility respects write, update, individual disable and revocation", async () => {
  const initial = await builtinMock("ai", "GET");
  assert.equal(initial.allow_update, false);
  assert.equal(initial.allow_write, false);
  assert.equal(initial.tools.length, new Set(initial.tools.map(t => t.name)).size);
  assert.deepEqual([initial.tool_count, initial.read_tools, initial.write_tools, initial.update_tools], [42, 23, 19, 3]);
  const patch = body => builtinMock("ai", "PATCH", body);
  for (const allow_write of [false, true]) {
    for (const allow_update of [false, true]) {
      const status = await patch({ allow_write, allow_update });
      const enabled = name => status.tools.find(t => t.name === name)?.enabled;
      for (const name of ["update_status", "console_status", "device_policy_status"])
        assert.equal(enabled(name), true, name);
      for (const name of ["device_policy_set", "device_policy_clear", "device_policy_override", "console_reset"])
        assert.equal(enabled(name), allow_write, name);
      assert.equal(enabled("update_check"), allow_update);
      for (const name of ["update_apply", "update_rollback"])
        assert.equal(enabled(name), allow_update && allow_write, name);
    }
  }
  const denied = await patch({ disabled_tools: ["update_apply"] });
  assert.equal(denied.tools.find(t => t.name === "update_apply").enabled, false);
  const revoked = await builtinMock("ai/token", "DELETE");
  assert.equal(revoked.allow_update, false);
  assert.equal(revoked.enabled, false);
  assert.equal(revoked.configured, false);
});
