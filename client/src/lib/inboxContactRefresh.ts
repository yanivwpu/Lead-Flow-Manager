import { inboxRowKey } from "@shared/inboxRowModel";

type RefreshRow = {
  contact: { id: string };
  conversation?: { id?: string | null } | null;
  lastMessageAt: string | null;
};

function compareRows(a: RefreshRow, b: RefreshRow) {
  const dateOrder = (Date.parse(b.lastMessageAt ?? "") || 0) - (Date.parse(a.lastMessageAt ?? "") || 0);
  const left = inboxRowKey(a);
  const right = inboxRowKey(b);
  return dateOrder || (left < right ? -1 : left > right ? 1 : 0);
}

/** Replace only when the response preserves row identities and the paging boundary. */
export function mergeInboxContactRefresh<T extends RefreshRow>(
  current: T[], incoming: T[], contactId: string, hasMore: boolean,
): T[] | undefined {
  const affected = current.filter(row => row.contact.id === contactId);
  const byKey = new Map(incoming.map(row => [inboxRowKey(row), row]));
  if (affected.length === 0 || incoming.some(row => row.contact.id !== contactId) ||
      affected.length !== incoming.length || byKey.size !== incoming.length ||
      affected.some(row => !byKey.has(inboxRowKey(row)))) return;

  const merged = current.map(row => row.contact.id === contactId ? byKey.get(inboxRowKey(row))! : row)
    .sort(compareRows);
  if (hasMore && compareRows(current.at(-1)!, merged.at(-1)!) !== 0) return;
  return merged;
}
