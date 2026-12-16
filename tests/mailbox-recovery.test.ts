import { test } from "node:test";
import assert from "node:assert/strict";
import { mayReconnectMailbox } from "../server/emailChannel/reconnect";

test("renew only the originally selected mailbox with unambiguous provider ownership", () => {
  const row = {
    id: "a",
    workspaceUserId: "w",
    provider: "gmail",
    providerAccountId: "one",
    emailAddress: "mail@example.test",
  };
  assert.ok(mayReconnectMailbox("a", [row], row));
  assert.ok(!mayReconnectMailbox(undefined, [row], row));
  assert.ok(!mayReconnectMailbox("a", [], row));
  assert.ok(!mayReconnectMailbox("a", [row, row], row));
  for (const patch of [
    { id: "b" },
    { workspaceUserId: "other" },
    { providerAccountId: "two" },
    { emailAddress: "different@example.test" },
  ]) {
    assert.ok(!mayReconnectMailbox("a", [{ ...row, ...patch }], row));
  }
});
