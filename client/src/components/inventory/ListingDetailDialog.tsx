import { useTranslation } from "react-i18next";
import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Home, Link2, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { fetchInventoryMatchDraft } from "@/lib/inventoryDraftApi";
import type { CopilotComposerInsert } from "@/lib/copilotComposerInsert";
import {
  buildListingComposerMessage,
  listingComposerDraftIncludesRequiredDetails,
} from "@shared/inventory/inventoryComposerDraft";
import {
  extractListingShareSegmentFromUrl,
  pickPrimaryPhotoUrl,
} from "@shared/inventory/listingViewUrl";
import {
  getShareListingButtonState,
  shouldShowPreviewFlyerButton,
} from "@shared/inventory/listingDetailDialogActions";
import { formatInventoryBedsBaths, formatInventoryPrice, localizedInventoryMatchExplanation } from "./inventoryMatchRecommendation";
import type { InventoryMatchListingSummary } from "@shared/inventory/inventoryMatchTypes";

/** Replace stale UUID share links in API draft text when a slug is available. */
function rewriteComposerDraftListingShareUrl(
  text: string,
  listingId: string,
  publicSlug: string | null | undefined,
  slugViewUrl: string,
): string {
  if (!publicSlug?.trim()) return text;
  const uuidSharePattern = new RegExp(
    `https?://[^\\s]*/share/listings/${listingId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[/?#\\s]|$)`,
    "gi",
  );
  return text.replace(uuidSharePattern, slugViewUrl);
}

function toPriceListingSummary(
  listing?: InventoryMatchListingSummary | ListingDetail["listing"] | null,
): InventoryMatchListingSummary | null {
  if (!listing) return null;
  const beds =
    typeof listing.beds === "string" ? parseFloat(listing.beds) || null : listing.beds ?? null;
  const baths =
    typeof listing.baths === "string" ? parseFloat(listing.baths) || null : listing.baths ?? null;
  return {
    id: listing.id ?? "",
    providerListingId: "providerListingId" in listing ? listing.providerListingId : listing.id,
    status: listing.status ?? "active",
    city: listing.city ?? null,
    state: "state" in listing ? listing.state ?? null : null,
    addressLine1: listing.addressLine1 ?? null,
    priceCents: listing.priceCents ?? null,
    currency: listing.currency,
    beds,
    baths,
    propertyType: listing.propertyType ?? null,
    listingUrl: listing.listingUrl ?? null,
    thumbnailUrl: "thumbnailUrl" in listing ? listing.thumbnailUrl ?? null : null,
  };
}

type ListingDetail = {
  shareUrl?: string;
  listing: {
    id: string;
    city: string | null;
    state: string | null;
    addressLine1: string | null;
    priceCents: number | null;
    currency?: string | null;
    beds: string | number | null;
    baths: string | number | null;
    propertyType: string | null;
    description: string | null;
    listingUrl: string | null;
    publicSlug?: string | null;
    photos: { url: string; order?: number }[];
    status: string;
  };
  directShare?: {
    allowed: boolean;
    blockedReason: string | null;
  };
};

export type ListingDetailDialogProps = {
  contactId: string;
  listingId: string | null;
  fallback: InventoryMatchListingSummary | null;
  matchReasons?: string[];
  directShareAllowed?: boolean;
  opportunityType?: "new_listing" | "price_reduced";
  priceReductionLabel?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInsertComposerDraft?: (draft: CopilotComposerInsert) => boolean;
  contactFirstName?: string;
};

export function ListingDetailDialog({
  contactId,
  listingId,
  fallback,
  matchReasons = [],
  directShareAllowed,
  opportunityType,
  priceReductionLabel,
  open,
  onOpenChange,
  onInsertComposerDraft,
  contactFirstName,
}: ListingDetailDialogProps) {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const sheets = fallback?.sheets;
  const canLoadListing = !sheets || directShareAllowed === true;
  const draftKey = open && listingId ? `${contactId}:${listingId}:${matchReasons.join("|")}:${opportunityType ?? ""}` : "";

  const { data: fetchedListingData, isLoading: listingLoading } = useQuery({
    queryKey: ["/api/inventory/listings", listingId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/inventory/listings/${listingId}`);
      return res.json() as Promise<ListingDetail>;
    },
    enabled: open && !!listingId && canLoadListing,
    staleTime: 60_000,
  });

  const {
    data: fetchedDraftData,
    isLoading: draftLoading,
    isError: draftError,
    refetch: refetchDraft,
  } = useQuery({
    queryKey: ["/api/inventory/draft", draftKey],
    queryFn: () =>
      fetchInventoryMatchDraft({
        contactId,
        listingId: listingId!,
        reasons: matchReasons,
        opportunityType,
        priceReductionLabel,
      }),
    enabled: open && !!listingId && !!contactId && !!draftKey && canLoadListing,
    staleTime: 120_000,
    retry: 1,
  });

  const listingData = canLoadListing ? fetchedListingData : undefined;
  const draftData = canLoadListing ? fetchedDraftData : undefined;
  const listing = listingData?.listing;
  const directShare = listingData?.directShare;
  const photo = listing?.photos?.[0]?.url ?? fallback?.thumbnailUrl ?? null;
  const city = listing?.city ?? fallback?.city;
  const state = listing?.state ?? fallback?.state;
  const priceCents = listing?.priceCents ?? fallback?.priceCents ?? null;
  const beds = listing?.beds != null ? Number(listing.beds) : fallback?.beds;
  const baths = listing?.baths != null ? Number(listing.baths) : fallback?.baths;
  const listingUrl = listing?.listingUrl ?? fallback?.listingUrl ?? null;
  const propertyType = listing?.propertyType ?? fallback?.propertyType ?? null;
  const description = listing?.description ?? null;

  const listingPhotos = listing?.photos ?? null;
  const primaryPhotoUrl =
    draftData?.primaryPhotoUrl ??
    pickPrimaryPhotoUrl(listingPhotos ?? undefined, fallback?.thumbnailUrl ?? null);

  const resolveComposerDraft = useCallback((): {
    text: string;
    viewUrl: string | null;
    primaryPhotoUrl: string | null;
  } | null => {
    if (!listingId) return null;
    const serverViewUrl = draftData?.viewUrl?.trim() || null;
    const shareSlug =
      listing?.publicSlug?.trim() ||
      (serverViewUrl ? extractListingShareSegmentFromUrl(serverViewUrl) : null);
    const listingInput = {
      listingId,
      publicSlug: shareSlug,
      priceCents,
      beds: beds ?? null,
      baths: baths ?? null,
      city: city ?? null,
      state: state ?? null,
      propertyType,
      listingUrl,
      description,
      photos: listingPhotos ?? undefined,
      thumbnailUrl: fallback?.thumbnailUrl ?? null,
    };
    const fromApi = draftData?.composerDraft?.trim();
    if (fromApi) {
      const text =
        serverViewUrl && shareSlug
          ? rewriteComposerDraftListingShareUrl(fromApi, listingId, shareSlug, serverViewUrl)
          : fromApi;
      return {
        text,
        viewUrl: serverViewUrl,
        primaryPhotoUrl,
      };
    }
    const intro = draftData?.draft?.trim();
    const built = buildListingComposerMessage({
      listing: listingInput,
      contactFirstName,
      introDraft: intro,
      featureHints: draftData?.matchBullets ?? matchReasons,
      viewUrl: serverViewUrl,
    });
    return {
      text: built.text,
      viewUrl: built.viewUrl,
      primaryPhotoUrl: built.primaryPhotoUrl ?? primaryPhotoUrl,
    };
  }, [
    listingId,
    priceCents,
    beds,
    baths,
    city,
    state,
    propertyType,
    listingUrl,
    description,
    listingPhotos,
    fallback?.thumbnailUrl,
    listing?.publicSlug,
    draftData?.composerDraft,
    draftData?.viewUrl,
    draftData?.draft,
    draftData?.matchBullets,
    primaryPhotoUrl,
    contactFirstName,
    matchReasons,
  ]);

  const handleInsertDraft = useCallback(() => {
    const draft = resolveComposerDraft();
    if (!draft?.text || !listingId) return;
    if (directShare?.allowed && contactId) {
      const inserted = onInsertComposerDraft?.({
        text: t("rgeMatching.propertyOutreachIntro"),
        listingId,
        approvedProperty: true,
        preserveAiMode: true,
      });
      if (inserted) onOpenChange(false);
      else toast({ title: t("rgeMatching.insertError"), variant: "destructive" });
      return;
    }
    if (sheets) return;

    const includesRequired = listingComposerDraftIncludesRequiredDetails(draft.text, {
      listingId,
      priceCents,
      beds: beds ?? null,
      baths: baths ?? null,
      city: city ?? null,
      listingUrl,
    }, { viewUrl: draft.viewUrl });
    console.info(
      "[ListingComposerDraft]",
      JSON.stringify({
        contactId,
        listingId,
        hasPrice: priceCents != null,
        beds,
        baths,
        location: [city, state].filter(Boolean).join(", "),
        viewUrl: draft.viewUrl,
        hasPhoto: !!draft.primaryPhotoUrl,
        includesRequiredDetails: includesRequired,
        messageLength: draft.text.length,
      }),
    );

    const inserted =
      onInsertComposerDraft?.({
        text: draft.text,
        primaryPhotoUrl: draft.primaryPhotoUrl,
        listingId,
        preserveAiMode: true,
      }) ?? false;
    if (inserted) {
      toast({ title: t("rgeMatching.inserted"), duration: 2000 });
      onOpenChange(false);
    } else {
      toast({
        title: t("rgeMatching.insertError"),
        description: t("rgeMatching.insertHelp"),
        variant: "destructive",
        duration: 3000,
      });
    }
  }, [resolveComposerDraft, listingId, contactId, listing?.publicSlug, priceCents, beds, baths, city, state, listingUrl, onInsertComposerDraft, onOpenChange, toast, directShare?.allowed, sheets, t]);

  const showPreviewFlyer = sheets ? directShare?.allowed === true : shouldShowPreviewFlyerButton(listingId);
  const shareButton = getShareListingButtonState({
    listingId,
    directShare,
    directShareLoaded: !listingLoading || !!listingData,
  });
  const previewFlyerUrl = listingId ? `/api/inventory/listings/${listingId}/flyer-preview` : null;

  const handlePreviewFlyer = useCallback(() => {
    if (!previewFlyerUrl) return;
    window.open(previewFlyerUrl, "_blank", "noopener,noreferrer");
  }, [previewFlyerUrl]);

  const handleShareListing = useCallback(async () => {
    if (!listingId) return;
    try {
      if (listingData?.shareUrl) {
        await navigator.clipboard.writeText(listingData.shareUrl);
        toast({ title: t("rgeMatching.copied"), duration: 2000 });
        return;
      }
      const res = await apiRequest("POST", `/api/inventory/listings/${listingId}/share-link`);
      const data = (await res.json()) as { shareUrl?: string; error?: string };
      if (!res.ok || !data.shareUrl) {
        throw new Error(data.error ?? t("rgeMatching.shareUnavailable"));
      }
      await navigator.clipboard.writeText(data.shareUrl);
      toast({ title: t("rgeMatching.copied"), duration: 2000 });
    } catch (error) {
      toast({
        title: t("rgeMatching.shareUnavailable"),
        description: t("rgeMatching.shareHelp"),
        duration: 3000,
      });
    }
  }, [listingId, listingData?.shareUrl, toast, t]);

  const attributes = formatInventoryBedsBaths(beds ?? null, baths ?? null, t, i18n.language);
  const composerPreview = sheets && !draftData?.composerDraft ? null : resolveComposerDraft();
  const matchBullets = draftData?.matchBullets ?? matchReasons;
  const showDraftContent = !draftLoading && !!composerPreview?.text;
  const showDraftRetry = !draftLoading && draftError && !composerPreview?.text;
  const usingTemplateFallback = draftError && !!composerPreview?.text;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-0 overflow-hidden gap-0">
        <ScrollArea className="max-h-[min(85vh,640px)]">
          <div className="h-36 bg-gray-100">
            {photo ? (
              <img src={photo} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full items-center justify-center">
                <Home className="h-8 w-8 text-gray-300" />
              </div>
            )}
          </div>
          <div className="p-4 space-y-3">
            <DialogHeader className="space-y-1 text-start">
              <DialogTitle className="text-base">
                {sheets?.title || [city, state, sheets?.country].filter(Boolean).join(", ") || t("rgeMatching.listing")}
              </DialogTitle>
              <DialogDescription className="text-sm font-medium text-gray-900">
                {formatInventoryPrice(priceCents, (sheets ? fallback : toPriceListingSummary(listing ?? fallback)) ?? undefined, undefined, { t, language: i18n.language })}
              </DialogDescription>
            </DialogHeader>
            {attributes && (
              <p className="text-xs text-gray-600">{attributes}</p>
            )}
            {(listing?.addressLine1 ?? fallback?.addressLine1) && (
              <p className="text-xs text-gray-500">{listing?.addressLine1 ?? fallback?.addressLine1}</p>
            )}
            {sheets && (
              <p className="text-xs text-gray-500">{[sheets.postalCode, propertyType, t("rgeMatching.googleSheetsSource")].filter(Boolean).join(" · ")}</p>
            )}
            {listingLoading && !listing && (
              <p className="text-xs text-gray-400 flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" /> {t("rgeMatching.detailsLoading")}
              </p>
            )}
            {listing?.description && (
              <p className="text-xs text-gray-600 line-clamp-4 leading-relaxed" dir="auto">{listing.description}</p>
            )}

            {(showPreviewFlyer || shareButton.show) && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {showPreviewFlyer && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-[11px] font-medium text-gray-600 hover:text-gray-900"
                    onClick={handlePreviewFlyer}
                    data-testid="button-preview-flyer"
                  >
                    <ExternalLink className="me-1 h-3 w-3" aria-hidden />
                    {t("rgeMatching.previewFlyer")}
                  </Button>
                )}
                {shareButton.show && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-[11px] font-medium text-gray-600 hover:text-gray-900"
                    onClick={() => void handleShareListing()}
                    data-testid="button-share-listing"
                  >
                    <Link2 className="me-1 h-3 w-3" aria-hidden />
                    {t("rgeMatching.shareListing")}
                  </Button>
                )}
              </div>
            )}

            {(!sheets || directShare?.allowed) && contactId && listingId && (
              <div
                className="rounded-lg border border-violet-100 bg-violet-50/50 p-3 space-y-3"
                data-testid="listing-ai-recommendation"
              >
                <div className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-violet-500 shrink-0" aria-hidden />
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-violet-700">
                    {t("rgeMatching.recommendation")}
                  </p>
                </div>

                {draftLoading && (
                  <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {t("rgeMatching.draftLoading")}
                  </div>
                )}

                {showDraftRetry && (
                  <div className="space-y-2">
                    <p className="text-[11px] text-gray-500">{t("rgeMatching.draftError")}</p>
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void refetchDraft()}>
                      {t("rgeMatching.retry")}
                    </Button>
                  </div>
                )}

                {showDraftContent && (
                  <>
                    {usingTemplateFallback && (
                      <p className="text-[10px] text-gray-500">
                        {t("rgeMatching.templateFallback")}
                      </p>
                    )}
                    {matchBullets.length > 0 && (
                      <div>
                        <p className="text-[10px] font-medium text-gray-600 mb-1">
                          {t("rgeMatching.whyMatch")}
                        </p>
                        <ul className="space-y-0.5">
                          {matchBullets.map((bullet) => (
                            <li
                              key={bullet}
                              className="text-[11px] text-gray-700 leading-snug flex gap-1.5"
                            >
                              <span className="text-violet-400 shrink-0">•</span>
                              <span dir="auto">{localizedInventoryMatchExplanation(bullet, t)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div>
                      <p className="text-[10px] font-medium text-gray-600 mb-1">
                        {t("rgeMatching.messagePreview")}
                      </p>
                      <p className="text-[11px] text-gray-800 leading-relaxed whitespace-pre-wrap rounded-md bg-white/80 border border-violet-100/80 p-2.5" dir="auto">
                        {composerPreview.text}
                      </p>
                      {primaryPhotoUrl && (
                        <p className="text-[10px] text-gray-500 mt-1.5 leading-snug">
                          {t("rgeMatching.photoHelp")}
                        </p>
                      )}
                    </div>

                    <Button
                      size="sm"
                      className="h-8 w-full text-xs"
                      onClick={handleInsertDraft}
                      data-testid="button-insert-listing-draft"
                    >
                      {t("rgeMatching.insert")}
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
