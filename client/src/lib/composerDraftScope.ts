/**
 * Per-contact (+ channel account) composer draft isolation.
 * Prevents AI/manual drafts from leaking across inbox contact switches.
 */

export type ComposerDraftSource =
  | "suggest_reply"
  | "auto_ai"
  | "manual"
  | "local_storage"
  | "websocket"
  | "copilot";

export type ComposerDraftMeta = {
  contactId?: string | null;
  conversationId?: string | null;
  source?: ComposerDraftSource;
};

const draftByScope = new Map<string, { text: string; source: ComposerDraftSource }>();

export function buildComposerDraftScopeKey(
  contactId: string,
  channelAccountId?: string | null,
  channel?: string | null,
): string {
  const account = (channelAccountId || channel || "default").trim() || "default";
  return `${contactId}::${account}`;
}

export function shouldApplyComposerDraft(params: {
  activeContactId: string | null | undefined;
  activeConversationId?: string | null;
  draftContactId?: string | null;
  draftConversationId?: string | null;
}): boolean {
  const activeContactId = params.activeContactId?.trim() || null;
  if (!activeContactId) return false;

  const draftContactId = params.draftContactId?.trim() || null;
  if (draftContactId && draftContactId !== activeContactId) return false;

  const activeConversationId = params.activeConversationId?.trim() || null;
  const draftConversationId = params.draftConversationId?.trim() || null;
  if (draftConversationId && activeConversationId && draftConversationId !== activeConversationId) {
    return false;
  }

  return true;
}

export function saveComposerDraft(scopeKey: string, text: string, source: ComposerDraftSource = "manual"): void {
  const trimmed = text.trim();
  if (!scopeKey) return;
  if (!trimmed) {
    draftByScope.delete(scopeKey);
    return;
  }
  draftByScope.set(scopeKey, { text, source });
}

export function isGeneratedComposerDraft(source: ComposerDraftSource): boolean {
  return source === "suggest_reply" || source === "auto_ai" || source === "copilot";
}

export function loadComposerDraft(scopeKey: string, allowGenerated = true): string {
  if (!allowGenerated && invalidateAiComposerDraft(scopeKey)) return "";
  return draftByScope.get(scopeKey)?.text ?? "";
}

export function clearComposerDraft(scopeKey: string, source: ComposerDraftSource = "manual"): void {
  if (!scopeKey) return;
  draftByScope.delete(scopeKey);
}

export function invalidateAiComposerDraft(scopeKey: string): boolean {
  const draft = draftByScope.get(scopeKey);
  if (!draft || !isGeneratedComposerDraft(draft.source)) return false;
  return draftByScope.delete(scopeKey);
}

/** Test helper — reset in-memory draft store. */
export function resetComposerDraftStoreForTests(): void {
  draftByScope.clear();
}
