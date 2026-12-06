import { useCallback, useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { CopilotComposerInsert } from "@/lib/copilotComposerInsert";

type AttachedRecommendation = Extract<CopilotComposerInsert, object>;
type Outreach = {
  listingId: string;
  contactId: string;
  attemptId: string;
  title: string;
  attachment: string;
  note: string;
};

export function usePropertyOutreach(contactId: string | null, selectedConversationId: string | null, onError: () => void) {
  const queryClient = useQueryClient();
  const [attached, setAttached] = useState<Outreach>();
  useEffect(() => setAttached(undefined), [contactId, selectedConversationId]);
  const active = attached?.contactId === contactId ? attached : undefined;
  const send = useMutation({
    mutationFn: (input: Outreach & { conversationId: string }) =>
      apiRequest("POST", `/api/contacts/${input.contactId}/inventory-matches/review`, {
        listingIds: [input.listingId],
        outreach: { conversationId: input.conversationId, attemptId: input.attemptId, note: input.note, attachment: input.attachment },
      }),
    onSuccess: (_result, input) => {
      setAttached(current => current?.attemptId === input.attemptId ? undefined : current);
      void queryClient.invalidateQueries({ queryKey: ["/api/conversations", input.conversationId, "messages"] });
      void queryClient.invalidateQueries({ queryKey: [`/api/contacts/${input.contactId}/inventory-matches/review`] });
      void queryClient.invalidateQueries({ queryKey: ["/api/inventory/draft"] });
    },
    onError,
  });

  const attach = useCallback((draft: AttachedRecommendation) => {
    if (!contactId || !draft.approvedProperty || !draft.listingId || send.isPending) return false;
    setAttached({
      ...draft.approvedProperty, listingId: draft.listingId, contactId,
      attemptId: crypto.randomUUID(), note: draft.text,
    });
    return true;
  }, [contactId, send.isPending]);
  const cancel = useCallback(() => setAttached(undefined), []);

  return {
    composer: active && {
      ...active,
      pending: send.isPending,
      onChange: (note: string) => setAttached(current => current?.attemptId === active.attemptId ? { ...current, note } : current),
      onCancel: cancel,
    },
    attach,
    cancel,
    send(conversationId: string) {
      if (active && !send.isPending) send.mutate({ ...active, conversationId });
    },
    isSending: send.isPending,
  };
}
