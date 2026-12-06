import { inboxReadHeaders, rememberInboxValidator } from "./inboxConditionalRead";
import type { InboxConversationPage } from "@shared/inboxConversationRows";

export type CachedInboxConversationPage = InboxConversationPage & { validator: string | null };

export class InboxPageUnavailable extends Error {}

export async function readInboxPage(
  { mine, after, contactId, diagnostics }: { mine: boolean; after?: string; contactId?: string; diagnostics: boolean },
  signal: AbortSignal,
  previous?: CachedInboxConversationPage,
): Promise<CachedInboxConversationPage> {
  const params = new URLSearchParams();
  if (mine) params.set("mine", "true");
  if (after) params.set("after", after);
  if (contactId) params.set("contactId", contactId);
  if (previous) rememberInboxValidator(previous, previous.validator);
  const headers = inboxReadHeaders(previous, diagnostics);
  // During rolling deploys, older servers still use this header to enforce the pilot.
  headers.set("X-CRM-Inbox-Pilot", "1");
  let response: Response;
  try {
    response = await fetch(`/api/inbox/rows?${params}`, { headers, signal, cache: "no-store", credentials: "include" });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new InboxPageUnavailable("Inbox rows unavailable");
  }
  if (response.status === 304 && previous && headers.has("If-None-Match")) return previous;
  if (response.status === 404 || response.status >= 500) throw new InboxPageUnavailable("Inbox rows unavailable");
  if (!response.ok) throw new Error(`Inbox rows request failed (${response.status})`);
  const page = await response.json().catch(() => null);
  if (!page || !Array.isArray(page.rows) || page.rows.length > 30 ||
      !(page.nextCursor === null || (typeof page.nextCursor === "string" && page.nextCursor !== after)) ||
      page.rows.some((row: Record<string, unknown> | null) => !row || typeof row.contactId !== "string" ||
        typeof row.contactName !== "string" || typeof row.unreadCount !== "number" || typeof row.channel !== "string")) {
    throw new InboxPageUnavailable("Inbox rows response has an unsupported shape");
  }
  return { ...page, validator: response.headers.get("ETag") };
}
