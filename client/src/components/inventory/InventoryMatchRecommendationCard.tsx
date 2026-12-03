import { useTranslation } from "react-i18next";
import { useCallback, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Eye, Heart, Home, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { InventoryMatchResult } from "@shared/inventory/inventoryMatchTypes";
import { apiRequest } from "@/lib/queryClient";
import { scheduleInventoryMatchesRefetch } from "@/lib/inventoryMatchesQuery";
import { ListingDetailDialog } from "@/components/inventory/ListingDetailDialog";
import {
  RecommendationCard,
  type RecommendationCardLayout,
} from "@/components/recommendations/RecommendationCard";
import {
  mapInventoryMatchToRecommendation,
  localizedInventoryMatchReason,
} from "@/components/inventory/inventoryMatchRecommendation";
import type { CopilotComposerInsert } from "@/lib/copilotComposerInsert";

interface InventoryMatchRecommendationCardProps {
  contactId: string;
  contactFirstName?: string;
  match: InventoryMatchResult;
  saved: boolean;
  imagePriority?: boolean;
  onSavedChange: () => void;
  onInsertComposerDraft?: (draft: CopilotComposerInsert) => boolean;
  layout?: RecommendationCardLayout;
}

export function InventoryMatchRecommendationCard({
  contactId,
  contactFirstName,
  match,
  saved,
  imagePriority = false,
  onSavedChange,
  onInsertComposerDraft,
  layout = "modal",
}: InventoryMatchRecommendationCardProps) {
  const { t: inboxText, i18n } = useTranslation();
  const [detailOpen, setDetailOpen] = useState(false);
  const queryClient = useQueryClient();
  const recommendation = mapInventoryMatchToRecommendation(match, inboxText, i18n.language);
  const isSidebar = layout === "sidebar";

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (saved) {
        await apiRequest(
          "DELETE",
          `/api/contacts/${contactId}/inventory-matches/saved/${match.listingId}`,
        );
        return { saved: false };
      }
      await apiRequest("POST", `/api/contacts/${contactId}/inventory-matches/saved`, {
        listingId: match.listingId,
        score: match.score,
        reasons: match.reasons,
      });
      return { saved: true };
    },
    onSuccess: () => {
      scheduleInventoryMatchesRefetch(queryClient, contactId, { debounceMs: 400 });
      onSavedChange();
    },
  });

  const viewListing = useCallback(() => {
    setDetailOpen(true);
  }, []);

  return (
    <>
      <RecommendationCard
        layout={layout}
        testId={`inventory-match-${match.listingId}`}
        image={{
          src: recommendation.imageSrc,
          priority: imagePriority,
          onClick: viewListing,
          ariaLabel: inboxText("inboxUi.viewListing"),
          fallback: (
            <Home
              className={cn("text-gray-300", isSidebar ? "h-8 w-8" : "h-6 w-6")}
              aria-hidden
            />
          ),
        }}
        title={recommendation.title}
        subtitle={layout === "modal" ? recommendation.subtitle : null}
        primaryValue={recommendation.primaryValue}
        attributes={recommendation.attributes}
        score={recommendation.score}
        matchReasons={recommendation.matchReasons}
        formatMatchReason={(reason) => localizedInventoryMatchReason(reason, inboxText)}
        actions={[
          {
            id: "view",
            icon: <Eye className="h-3.5 w-3.5" />,
            label: inboxText("inboxUi.viewListing"),
            onClick: viewListing,
            testId: `button-view-listing-${match.listingId}`,
          },
          ...(match.listing.sheets ? [] : [{
            id: "save",
            icon: saveMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Heart className={cn("h-3.5 w-3.5", saved && "fill-rose-500 text-rose-500")} />
            ),
            label: saved ? inboxText("rgeMatching.removeSaved") : inboxText("inboxUi.saveToBuyerShortlist"),
            onClick: () => saveMutation.mutate(),
            disabled: saveMutation.isPending,
            active: saved,
            testId: `button-save-match-${match.listingId}`,
          }]),
        ]}
      />

      {saveMutation.isError && <p role="alert" className="text-xs text-red-600">{inboxText("rgeMatching.saveMatchError")}</p>}

      <ListingDetailDialog
        contactId={contactId}
        listingId={match.listingId}
        fallback={match.listing}
        matchReasons={match.reasons}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        onInsertComposerDraft={onInsertComposerDraft}
        contactFirstName={contactFirstName}
      />
    </>
  );
}
