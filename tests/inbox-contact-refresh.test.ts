import assert from "node:assert/strict";
import test from "node:test";
import { mergeInboxContactRefresh } from "../client/src/lib/inboxContactRefresh";

const row = (id: string, contactId: string, day: number, unreadCount = 0) => ({
  contact: { id: contactId }, conversation: { id }, unreadCount,
  lastMessageAt: new Date(Date.UTC(2026, 0, day)).toISOString(),
});

test("updates an existing contact without moving the unloaded boundary", () => {
  const first = row("x", "other", 3);
  const existing = row("y", "contact", 2);
  const boundary = row("z", "tail", 1);
  const newest = row("y", "contact", 4, 1);
  assert.deepEqual(mergeInboxContactRefresh([first, existing, boundary], [newest], "contact", true),
    [newest, first, boundary]);
});

test("requires refresh for membership, cross-contact or pagination changes", () => {
  const rows = [row("a", "one", 3), row("b", "two", 2)];
  assert.equal(mergeInboxContactRefresh(rows, [row("b", "two", 4)], "two", true), undefined);
  assert.equal(mergeInboxContactRefresh(rows, [row("d", "one", 4)], "one", false), undefined);
  assert.equal(mergeInboxContactRefresh(rows, [row("a", "two", 4)], "one", false), undefined);
  assert.equal(mergeInboxContactRefresh(rows, [], "one", false), undefined);
});
