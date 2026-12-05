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

test("database seek keeps email siblings, picks one chat, and excludes foreign workspace rows", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { inboxRecentRowKeysSql } = await import("../server/inboxRowKeys");
  const pg = new PGlite();
  try {
    await pg.exec(`
      CREATE TABLE contacts (id text, user_id text, assigned_to text, updated_at timestamp);
      CREATE TABLE conversations (id text, user_id text, contact_id text, channel text, last_message_at timestamp);
      INSERT INTO contacts VALUES ('a','owner','agent',null), ('b','owner',null,null), ('other','foreign','agent',null);
      INSERT INTO conversations VALUES
        ('a-chat-one','owner','a','sms','2026-12-01 00:00:00.123100'),
        ('a-chat-two','owner','a','whatsapp','2026-12-01 00:00:00.123200'),
        ('a-email-one','owner','a','email','2026-12-01 00:00:00.123200'),
        ('a-email-two','owner','a','email','2026-12-01 00:00:00.123300'),
        ('wrong-tenant','foreign','a','email','2026-12-02'),
        ('wrong-contact','foreign','other','email','2026-12-02');
    `);
    const db = drizzle(pg);
    const first = await db.execute(inboxRecentRowKeysSql("owner", undefined, null, 2));
    assert.deepEqual(first.rows.map(row => row.id), ["a-chat-two", "a-email-one"]);
    const after = { id: String(first.rows[1].id), time: Number(first.rows[1].time) };
    const second = await db.execute(inboxRecentRowKeysSql("owner", undefined, after, 2));
    assert.deepEqual(second.rows.map(row => row.id), ["a-email-two", "b"]);
    const mine = await db.execute(inboxRecentRowKeysSql("owner", "agent", null, 10));
    assert.deepEqual(mine.rows.map(row => row.id), ["a-chat-two", "a-email-one", "a-email-two"]);
  } finally {
    await pg.close();
  }
});
