import type { InboxItem } from "./schema";

const PREVIEW_LENGTH = 240;
export const INBOX_ROW_PAGE_SIZE = 30;

export function parseInboxRowCursor(value: unknown) {
  if (typeof value !== "string" || value.length > 512) return null;
  const [time, id, extra] = value.split(":");
  if (!/^-?\d{1,15}$/.test(time) || !/^[a-zA-Z0-9_-]{1,160}$/.test(id ?? "") || extra !== undefined) return null;
  return { time: Number(time), id };
}

function rowPosition(item: InboxItem) {
  return { time: item.lastMessageAt?.getTime() || 0, id: item.conversation?.id ?? item.contact.id };
}

function compare(a: ReturnType<typeof rowPosition>, b: ReturnType<typeof rowPosition>) {
  return b.time - a.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function inboxConversationRowsPage(items: InboxItem[], after: ReturnType<typeof parseInboxRowCursor>) {
  const sorted = items.map(item => ({ item, position: rowPosition(item) }))
    .filter(({ position }) => !after || compare(position, after) > 0)
    .sort((a, b) => compare(a.position, b.position));
  const page = sorted.slice(0, INBOX_ROW_PAGE_SIZE);
  const last = page.at(-1)?.position;
  return {
    rows: page.map(({ item, position }) => ({
      id: position.id,
      contactId: item.contact.id,
      conversationId: item.conversation?.id ?? null,
      name: item.formIdentity?.displayName ?? item.contact.name,
      // Some channel avatars are stored as inline base64 images. Keep those out of list JSON.
      avatar: item.contact.avatar && item.contact.avatar.length <= 2048 &&
        !item.contact.avatar.startsWith("data:") ? item.contact.avatar : null,
      channel: item.channel,
      status: item.conversation?.status ?? null,
      subject: item.formIdentity?.subjectLine ?? item.conversation?.subject ?? null,
      assignedTo: item.contact.assignedTo,
      tag: item.contact.tag,
      pipelineStage: item.contact.pipelineStage,
      customStageId: item.contact.pipelineCustomStageId,
      lastMessage: item.lastMessage.slice(0, PREVIEW_LENGTH),
      lastMessageAt: item.lastMessageAt,
      lastMessageDirection: item.conversation?.lastMessageDirection ?? null,
      unreadCount: item.unreadCount,
      contactUnreadTotal: item.contactUnreadTotal ?? item.unreadCount,
    })),
    nextCursor: last && sorted.length > page.length ? `${last.time}:${last.id}` : null,
  };
}
