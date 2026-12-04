import assert from "node:assert/strict";
import test from "node:test";
import { inboxConversationRowsPage, parseInboxRowCursor } from "../shared/inboxConversationRows";
import type { InboxItem } from "../shared/schema";

test("Inbox row projection bounds previews and pages through equal timestamps without leaking details", () => {
  const source = Array.from({ length: 65 }, (_, i) => ({
    contact: { id: `contact-${i}`, name: "Contact", avatar: "data:image/jpeg;base64,large-inline-avatar", notes: "private notes", customFields: { internal: "detail" } },
    conversation: { id: `thread-${String(i).padStart(2, "0")}`, aiControl: { internal: "detail" } },
    channel: "email",
    lastMessage: "x".repeat(3000),
    lastMessageAt: new Date("2026-01-01"),
    unreadCount: 2,
    contactUnreadTotal: 3,
  })) as unknown as InboxItem[];
  const first = inboxConversationRowsPage(source, null);
  const second = inboxConversationRowsPage(source, parseInboxRowCursor(first.nextCursor));
  const third = inboxConversationRowsPage(source, parseInboxRowCursor(second.nextCursor));
  assert.deepEqual([first.rows.length, second.rows.length, third.rows.length], [30, 30, 5]);
  assert.equal(third.nextCursor, null);
  const rows = [...first.rows, ...second.rows, ...third.rows];
  assert.deepEqual(rows.map(row => row.id), source.map(item => item.conversation.id));
  assert.equal(rows[0].lastMessage.length, 240);
  assert.equal(rows[0].unreadCount, 2);
  assert.equal(rows[0].contactUnreadTotal, 3);
  assert.doesNotMatch(JSON.stringify(first), /private notes|aiControl|customFields|large-inline-avatar/);
  assert.ok(JSON.stringify(first).length < JSON.stringify(source.slice(0, 30)).length / 4);
  assert.equal(parseInboxRowCursor("invalid"), null);
});
