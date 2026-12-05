import { canShowPublicStreetAddress } from "@shared/inventory/publicListingPublication";
import { fairHousingConcern } from "@shared/rgeWhatsAppReplyPolicy";
import { getAppOrigin } from "../urlOrigins";
import { resolveSheetsPublicFlyer, sheetsPublicSlug } from "./googleSheetsPublicShare";
import { listInventorySources, resolvePublicShareListing } from "./inventoryDb";

export async function resolvePublicFlyerShowing(workspace: string, reference: string) {
  let url: URL;
  try { url = new URL(reference); } catch { return; }
  const configuredOrigins = [getAppOrigin(), process.env.RAILWAY_PUBLIC_DOMAIN && `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`];
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !configuredOrigins.includes(url.origin)) return;
  const identifier = /^\/share\/listings\/([a-z0-9_-]{1,200})$/iu.exec(url.pathname)?.[1];
  if (!identifier) return;

  let property: { id: string; label: string | null } | undefined;
  if (sheetsPublicSlug.test(identifier)) {
    const flyer = await resolveSheetsPublicFlyer(identifier, url.origin);
    if (flyer?.userId === workspace) {
      property = { id: flyer.listingId, label: flyer.listing.title || flyer.listing.addressLine1 || flyer.listing.city };
    }
  } else {
    const listing = await resolvePublicShareListing(identifier);
    if (listing?.userId !== workspace || listing.status !== "active") return;
    const source = (await listInventorySources(workspace)).find(value => value.id === listing.sourceId);
    const lastSync = source?.lastSyncAt?.getTime();
    const now = Date.now();
    if (!source?.isActive || source.connectionStatus !== "connected" || source.lastSyncStatus !== "success" ||
        lastSync == null || lastSync > now || now - lastSync >= 12 * 60 * 60_000) return;
    property = { id: listing.id, label: (canShowPublicStreetAddress(listing.listingCompliance) && listing.addressLine1) || listing.city };
  }

  if (!property) return;
  const label = property.label?.trim();
  return { id: property.id, label: label && !fairHousingConcern(label) && /^[\p{L}\p{M}\p{N} .,’'’#-]{1,160}$/u.test(label) ? label : undefined };
}
