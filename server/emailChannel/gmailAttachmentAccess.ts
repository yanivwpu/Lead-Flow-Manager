import type { EmailMailbox, EmailMessageDetail } from "@shared/schema";
import { GmailEmailProvider, GMAIL_ATTACHMENT_METADATA_VERSION } from "./gmailProvider";
import { getEmailMailboxById, getPrimaryEmailMailbox, updateEmailAttachmentMetadata } from "./mailboxStore";
import { getValidMailboxAccessToken } from "./oauth";

const metadataKey = "x-whachat-attachment-metadata-version";
const gmail = new GmailEmailProvider();

type AttachmentMessage = {
  channelAccountId: string;
  externalMessageId: string;
};
type Detail = Pick<EmailMessageDetail, "messageId" | "rfcMessageId" | "providerThreadId" | "selectedHeaders">;

export function matchesGmailAttachmentMessage(
  message: AttachmentMessage, detail: Detail,
  remote: { id: string; threadId: string; rfcMessageId: string | null },
): boolean {
  return remote.id === message.externalMessageId &&
    !!detail.providerThreadId && remote.threadId === detail.providerThreadId &&
    !!detail.rfcMessageId && remote.rfcMessageId?.trim() === detail.rfcMessageId.trim();
}

async function resolveMailbox(workspaceUserId: string, message: AttachmentMessage) {
  const original = await getEmailMailboxById(message.channelAccountId);
  if (original) return original.workspaceUserId === workspaceUserId ? { mailbox: original, historical: false } : null;
  const current = await getPrimaryEmailMailbox(workspaceUserId);
  if (!current || current.workspaceUserId !== workspaceUserId || current.provider !== "gmail") return null;
  return { mailbox: current, historical: true };
}

async function readMetadata(mailbox: EmailMailbox, message: AttachmentMessage, detail: Detail) {
  if (mailbox.provider !== "gmail") return null;
  const { accessToken } = await getValidMailboxAccessToken(mailbox.id);
  const remote = await gmail.getAttachmentMetadata(accessToken, message.externalMessageId);
  if (!remote || !matchesGmailAttachmentMessage(message, detail, remote)) return null;
  return remote;
}

/** Historical messages keep their original conversation. Gmail must prove the
 * active workspace mailbox can still read the exact message before attachment access. */
export async function resolveEmailAttachmentMailbox(
  workspaceUserId: string, message: AttachmentMessage, detail: Detail,
) {
  const resolved = await resolveMailbox(workspaceUserId, message);
  if (!resolved) return null;
  if (resolved.historical) {
    const verified = await readMetadata(resolved.mailbox, message, detail).catch(() => null);
    if (!verified) return null;
    return { mailbox: resolved.mailbox, verifiedAttachments: verified.attachments };
  }
  return { mailbox: resolved.mailbox, verifiedAttachments: undefined };
}

/** Repair old attachment manifests without fetching file bytes or changing message bodies. */
export async function refreshGmailAttachmentMetadata(
  workspaceUserId: string, message: AttachmentMessage, detail: Detail,
) {
  const headers = detail.selectedHeaders as Record<string, unknown> | null;
  if (headers?.[metadataKey] === GMAIL_ATTACHMENT_METADATA_VERSION) return null;
  const resolved = await resolveMailbox(workspaceUserId, message);
  if (!resolved) return null;
  const remote = await readMetadata(resolved.mailbox, message, detail);
  if (!remote) return null;
  await updateEmailAttachmentMetadata(detail.messageId, remote.attachments, {
    [metadataKey]: GMAIL_ATTACHMENT_METADATA_VERSION,
  });
  console.log(JSON.stringify({
    tag: "[GmailAttachmentMetadata]",
    event: "refreshed",
    historical: resolved.historical,
    attachmentCount: remote.attachments.length,
    regularCount: remote.attachments.filter(attachment => !attachment.isInline).length,
    pdfCount: remote.attachments.filter(attachment => attachment.mimeType?.toLowerCase() === "application/pdf").length,
  }));
  return remote.attachments;
}
