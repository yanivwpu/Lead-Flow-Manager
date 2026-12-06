import { renderPublicNeighborhoodMap, publicNeighborhoodMapCss, publicNeighborhoodMapScript } from "./publicNeighborhoodMap";
import { publicRealEstateLanguage, publicRealEstateLocale, publicRealEstateText, type publicRealEstateCopy } from "./publicRealEstateLocale";
import { agentPageNavigationCss, agentPageNavigationScript } from "./publicAgentPageNavigation";
import { neighborhoodTitle } from "./neighborhoodPages";
import { neighborhoodGuidePhotoId, parseNeighborhoodPhotoMarker } from "./neighborhoodGuideBlocks";
import type { PublicAgentPageRenderInput, AgentPageListingCard } from "./agentPageTypes";
import { listingTypeChipClass } from "./agentPageEmbed";
import { normalizePropertyTypeForFilter } from "./publicAgentPageBrowse";
import { publicAgentContactFieldsHtml, publicAgentPhoneHref } from "./publicAgentContact";

const BRAND_GREEN = "#059669";
const BRAND_GREEN_DARK = "#047857";
/** Warm cream — matches AffordablePompano embed parent pages */
const EMBED_CREAM_BG = "#f6f1ea";
const EMBED_BORDER = "#e8ddd0";
const EMBED_BORDER_SOFT = "#ebe0d4";
const EMBED_MUTED = "#8a7f72";
const EMBED_CHIP_BG = "#faf7f2";

/** Matches public listing flyer share control */
const LISTING_SHARE_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>';

function renderListingShareButton(card: AgentPageListingCard, text: PublicText): string {
  return `<button type="button" class="card-share-btn icon-btn" data-action="share" data-listing-id="${escapeHtml(card.id)}" data-share-url="${escapeHtml(card.shareUrl)}" aria-label="${text("Share listing")}" title="${text("Share listing")}">${LISTING_SHARE_ICON_SVG}</button>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderAvatar(data: PublicAgentPageRenderInput): string {
  if (data.avatarUrl) {
    return `<img class="agent-avatar" src="${escapeHtml(data.avatarUrl)}" alt="" />`;
  }
  const initial = escapeHtml(data.displayName.charAt(0).toUpperCase() || "A");
  return `<div class="agent-avatar placeholder">${initial}</div>`;
}

function renderLogo(data: PublicAgentPageRenderInput): string {
  if (!data.companyLogo) return "";
  return `<img class="agent-logo" src="${escapeHtml(data.companyLogo)}" alt="" />`;
}

const SOCIAL_ICON_SVG = {
  website:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 010 18M12 3a15 15 0 000 18"/></svg>',
  facebook:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5 22v-8h2.7l.4-3.1h-3.1V9.1c0-.9.2-1.5 1.5-1.5H17V4.8c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H8.2v3.1h2.6v8h2.7z"/></svg>',
  instagram:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>',
  linkedin:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.5 8.5h3v11h-3v-11zm1.5-5a1.75 1.75 0 110 3.5 1.75 1.75 0 010-3.5zM10 8.5h2.9v1.5h.1c.4-.8 1.4-1.7 2.9-1.7 3.1 0 3.7 2 3.7 4.6V19.5h-3v-5.2c0-1.2 0-2.8-1.7-2.8-1.7 0-2 1.3-2 2.7v5.3h-3V8.5z"/></svg>',
  youtube:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.6 7.2a2.5 2.5 0 00-1.8-1.8C18 5 12 5 12 5s-6 0-7.8.4A2.5 2.5 0 002.4 7.2 26 26 0 002 12a26 26 0 00.4 4.8 2.5 2.5 0 001.8 1.8C6 19 12 19 12 19s6 0 7.8-.4a2.5 2.5 0 001.8-1.8A26 26 0 0022 12a26 26 0 00-.4-4.8zM10 15.5v-7l6 3.5-6 3.5z"/></svg>',
} as const;

function renderBrokerageBlock(data: PublicAgentPageRenderInput): string {
  const logo = renderLogo(data);
  if (!logo) return "";
  return `<div class="agent-brokerage-block">${logo}</div>`;
}

function renderSocialLinks(data: PublicAgentPageRenderInput): string {
  const { socialLinks } = data;
  const items: string[] = [];
  const add = (url: string, label: string, icon: keyof typeof SOCIAL_ICON_SVG) => {
    if (!url) return;
    items.push(
      `<a class="agent-social-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(label)}">${SOCIAL_ICON_SVG[icon]}</a>`,
    );
  };
  add(socialLinks.websiteUrl, "Website", "website");
  add(socialLinks.facebookUrl, "Facebook", "facebook");
  add(socialLinks.instagramUrl, "Instagram", "instagram");
  add(socialLinks.linkedinUrl, "LinkedIn", "linkedin");
  add(socialLinks.youtubeUrl, "YouTube", "youtube");
  if (items.length === 0) return "";
  return `<div class="agent-social">${items.join("")}</div>`;
}

function renderProfileColumn(data: PublicAgentPageRenderInput): string {
  return `<div class="agent-profile-col">${renderAvatar(data)}${renderBrokerageBlock(data)}${renderSocialLinks(data)}</div>`;
}

function renderMarketArea(data: PublicAgentPageRenderInput, text: PublicText): string {
  if (!data.marketArea?.trim()) return "";
  const areas = data.marketArea
    .split(/[,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (areas.length === 0) return "";
  const chips = areas
    .map((area) => `<span class="market-chip">${escapeHtml(area)}</span>`)
    .join("");
  return `<div class="agent-market"><span class="agent-market-label">${text("Market area")}</span><div class="agent-market-chips">${chips}</div></div>`;
}

function listingCardHtml(card: AgentPageListingCard, index: number, embedMode: boolean, language: unknown): string {
  const text = realEstateText(language);
  const addressLine = card.street
    ? `<p class="card-address" dir="auto">${escapeHtml(card.street)}</p>`
    : "";
  const locale = publicRealEstateLocale(language);
  const number = new Intl.NumberFormat(locale);
  const currency = card.currency && /^[A-Z]{3}$/.test(card.currency) ? card.currency : "USD";
  const price = card.priceCents == null ? text("Price on request")
    : language === "en" && currency === "USD" ? card.price
    : new Intl.NumberFormat(locale, { style: "currency", currency }).format(card.priceCents / 100);
  const displayPrice = card.listingLabel === "FOR RENT" && card.priceCents != null && (language !== "en" || currency !== "USD")
    ? text("{price}/mo", { price }) : price;
  const meta = language === "en" ? [card.beds, card.baths, card.sqft].filter(Boolean).join(" · ") : [
    card.bedsNum == null ? card.beds : text("{count} Beds", { count: number.format(card.bedsNum) }),
    card.bathsNum == null ? card.baths : text("{count} Baths", { count: number.format(card.bathsNum) }),
    card.sqftNum == null ? card.sqft : text("{amount} Sq Ft", { amount: number.format(card.sqftNum) }),
  ].filter(Boolean).join(" · ");
  const img = card.imageUrl
    ? `<img src="${escapeHtml(card.imageUrl)}" alt="" loading="lazy" />`
    : `<div class="card-img-placeholder">${text("No photo")}</div>`;
  const propertyType = normalizePropertyTypeForFilter(card.propertyType, card.propertySubtype);

  const scheduleBtn = embedMode
    ? ""
    : `<button type="button" class="btn btn-sm btn-outline" data-action="schedule" data-listing-id="${escapeHtml(card.id)}">${text("Schedule Showing")}</button>`;

  const cardActions = embedMode
    ? `<div class="card-actions card-actions-embed">
        <a class="btn btn-sm btn-primary btn-embed-action" href="${escapeHtml(card.shareUrl)}" target="_blank" rel="noopener noreferrer" data-action="listing_view" data-listing-id="${escapeHtml(card.id)}">${text("View Listing")}</a>
        <button type="button" class="btn btn-sm btn-outline btn-embed-action" data-action="ask_about" data-listing-id="${escapeHtml(card.id)}">${text("Ask About This")}</button>
        ${renderListingShareButton(card, text)}
      </div>`
    : `<div class="card-actions">
        <a class="btn btn-sm btn-primary" href="${escapeHtml(card.shareUrl)}" target="_blank" rel="noopener noreferrer" data-action="listing_view" data-listing-id="${escapeHtml(card.id)}">${text("View Listing")}</a>
        <button type="button" class="btn btn-sm btn-outline" data-action="ask_about" data-listing-id="${escapeHtml(card.id)}">${text("Ask About This")}</button>
        ${scheduleBtn}
        ${renderListingShareButton(card, text)}
      </div>`;

  return `<article class="listing-card${embedMode ? " listing-card-embed" : ""}" data-id="${escapeHtml(card.id)}"${card.street && card.publicMapPoint ? ` data-map-point="${escapeHtml(JSON.stringify(card.publicMapPoint))}"` : ""} data-label="${escapeHtml(card.listingLabel)}" data-status="${escapeHtml(card.status)}" data-city-state="${escapeHtml(card.cityState)}" data-sort-index="${index}" data-price-cents="${card.priceCents ?? ""}" data-beds="${card.bedsNum ?? ""}" data-baths="${card.bathsNum ?? ""}" data-sqft="${card.sqftNum ?? ""}" data-property-type="${escapeHtml(propertyType)}" data-share-url="${escapeHtml(card.shareUrl)}" data-full-address="${escapeHtml(card.fullAddress)}" data-meta-summary="${escapeHtml(language === "en" && currency === "USD" ? card.metaSummary : [displayPrice, meta].filter(Boolean).join(" · "))}">
    <a class="card-img-link" href="${escapeHtml(card.shareUrl)}" target="_blank" rel="noopener noreferrer" data-action="listing_view" data-listing-id="${escapeHtml(card.id)}">${img}</a>
    <div class="card-body">
      <div class="card-top">
        <span class="card-price">${escapeHtml(displayPrice)}</span>
        <span class="card-status">${escapeHtml(card.status === "Active" || card.status === "Coming Soon" ? text(card.status) : card.status)}</span>
      </div>
      ${addressLine}
      <p class="card-city" dir="auto">${escapeHtml(card.cityState)}</p>
      ${meta ? `<p class="card-meta">${escapeHtml(meta)}</p>` : ""}
      ${cardActions}
    </div>
  </article>`;
}

export type AgentPageListingCardRenderOptions = {
  embedMode?: boolean;
  publicLanguage?: string;
};

export function renderAgentPageListingCards(
  cards: AgentPageListingCard[],
  startIndex = 0,
  options: AgentPageListingCardRenderOptions = {},
): string {
  const embedMode = options.embedMode === true;
  return cards.map((card, index) => listingCardHtml(card, startIndex + index, embedMode, publicRealEstateLanguage(options.publicLanguage))).join("");
}

/**
 * Public neighborhood inventory uses the same compliance-safe Agent Page cards,
 * but only after an exact official polygon match. Historical samples are owner-
 * preview only, never silently represented as current MLS availability.
 */
function renderNeighborhoodProperties(data: PublicAgentPageRenderInput, language: string): string {
  const text = realEstateText(language);
  const neighborhood = data.neighborhood;
  if (!neighborhood) return "";
  const listings = data.neighborhoodListings;
  const publicMode = !neighborhood.preview;
  const authorizedMode = publicMode ? listings?.mode === "public"
    : listings?.mode === "owner_preview";
  const matched = (listings?.boundaryStatus === "verified" || listings?.boundaryStatus === "custom") && authorizedMode;
  const customArea = listings?.boundaryStatus === "custom";
  const sales = matched && listings ? listings.sale : [];
  const rentals = matched && listings ? listings.rent : [];
  const title = escapeHtml(neighborhood.name);
  const statusText = !listings || !matched
    ? listings?.boundaryStatus === "unavailable"
      ? text("The verified neighborhood map is temporarily unavailable. Local properties cannot be shown right now.")
      : text("Neighborhood property matching requires a verified local boundary. Contact the agent for available properties.")
    : listings.hasOlderMatchingInventory && publicMode
      ? text("Some previously synced properties are not shown because their current MLS availability cannot be verified.")
      : !publicMode && listings.hasOlderMatchingInventory
        ? text("Private test: these are previously synced listings, not verified current availability. Do not share as active properties.")
        : customArea
          ? text("Properties are matched to an agent-defined custom area, not an official neighborhood boundary, and checked against MLS display permissions.")
          : text("Properties are matched by verified neighborhood boundaries and MLS display permissions.");
  const filtersHtml = matched && publicMode ? `<form id="neighborhood-filters" class="neighborhood-filters" aria-label="${text("Filter neighborhood homes")}">
      <label>${text("Property type")}
        <select name="propertyType"><option value="">${text("All types")}</option><option value="house">${text("House")}</option><option value="condo">${text("Condo")}</option><option value="townhouse">${text("Townhouse")}</option><option value="multi_family">${text("Multi-family")}</option><option value="land">${text("Land")}</option><option value="other">${text("Other")}</option></select>
      </label>
      <label>${text("Bedrooms")}
        <select name="minBeds"><option value="">${text("Any")}</option><option value="1">1+</option><option value="2">2+</option><option value="3">3+</option><option value="4">4+</option><option value="5">5+</option></select>
      </label>
      <label>${text("Bathrooms")}
        <select name="minBaths"><option value="">${text("Any")}</option><option value="1">1+</option><option value="2">2+</option><option value="3">3+</option><option value="4">4+</option></select>
      </label>
      <label>${text("Min price")}
        <input type="number" name="minPrice" min="0" step="100" placeholder="${text("Any")}" inputmode="numeric" />
      </label>
      <label>${text("Max price")}
        <input type="number" name="maxPrice" min="0" step="100" placeholder="${text("Any")}" inputmode="numeric" />
      </label>
      <label>${text("Sort by")}
        <select name="sort"><option value="newest">${text("Newest")}</option><option value="price_asc">${text("Price: low to high")}</option><option value="price_desc">${text("Price: high to low")}</option></select>
      </label>
      <div class="neighborhood-filter-actions">
        <button type="submit" class="btn btn-sm btn-primary">${text("Apply filters")}</button>
        <button type="button" id="neighborhood-filters-reset" class="btn btn-sm btn-outline">${text("Reset")}</button>
      </div>
    </form>` : "";
  const group = (groupTitle: string, category: "sale" | "rent", cards: AgentPageListingCard[]) => {
    const total = category === "sale" ? listings?.totalSale ?? cards.length : listings?.totalRent ?? cards.length;
    const more = category === "sale" ? listings?.hasMoreSale : listings?.hasMoreRent;
    const summary = total > 0 ? formatBrowseResultsSummary(cards.length, total, language) : text("0 listings");
    return `<section class="neighborhood-property-group" id="homes-${category}" aria-labelledby="neighborhood-${category}-heading"
        data-loaded="${cards.length}" data-total="${total}">
      <div class="neighborhood-property-group-header">
        <h3 id="neighborhood-${category}-heading">${groupTitle}</h3>
        <span class="neighborhood-property-number" id="neighborhood-${category}-count" aria-live="polite">${escapeHtml(summary)}</span>
      </div>
      <div class="listings-grid neighborhood-property-grid" id="neighborhood-${category}-grid">
        ${cards.length ? renderAgentPageListingCards(cards, 0, { publicLanguage: language }) :
          `<div class="neighborhood-property-empty">${category === "sale" ? text("No verified for-sale listings are available to show. Ask the agent about the latest options.") : text("No verified rental listings are available to show. Ask the agent about the latest options.")}</div>`}
      </div>
      ${matched && publicMode ? `<button type="button" class="btn btn-sm btn-outline neighborhood-load-more" id="neighborhood-${category}-more"${more ? "" : " hidden"}>${category === "sale" ? text("Load more homes for sale") : text("Load more rentals")}</button>` : ""}
    </section>`;
  };
  return `<section id="neighborhood-properties" class="neighborhood-properties" aria-labelledby="neighborhood-property-title">
    <div class="neighborhood-guide-section-label">${text("EXPLORE THE NEIGHBORHOOD")}</div>
    <h2 id="neighborhood-property-title">${text("Homes in {name}", { name: title })}</h2>
    <div class="neighborhood-property-jump">
      <a href="#homes-sale">${text("Homes for Sale")}</a>
      <a href="#homes-rent">${text("Homes for Rent")}</a>
    </div>
    <p class="neighborhood-property-status"${!matched || listings?.hasOlderMatchingInventory ? ' role="status"' : ""}>${escapeHtml(statusText)}</p>
    ${customArea ? `<p class="neighborhood-property-status">${text("Area drawn by this agent; it is not an official municipal neighborhood boundary.")}</p>` : ""}
    ${filtersHtml}
    ${listings?.candidateLimitReached ? `<p class="neighborhood-property-cap-note">${text("Search results are limited to currently scanned inventory; counts may be incomplete. Ask the agent for more options.")}</p>` : ""}
    <div id="listings-grid" class="neighborhood-property-sections"${neighborhood.preview ? " inert" : ""}>
      ${group(text("Homes for Sale"), "sale", sales)}
      ${group(text("Homes for Rent"), "rent", rentals)}
    </div>
  </section>`;
}

export function buildPublicAgentPageNotFoundHtml(): string {
  const text = realEstateText("en");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><meta name="robots" content="noindex, nofollow" /><title>${text("Agent not found")}</title></head><body style="font-family:system-ui,sans-serif;text-align:center;padding:4rem"><h1>${text("Page not found")}</h1><p>${text("This agent page is not available.")}</p></body></html>`;
}

/** Matches SiteFooter / Sidebar: green rounded square with white W. */
function renderWhachatLogoMark(): string {
  return `<span class="whachat-logo-mark" aria-hidden="true">W</span>`;
}

export function formatBrowseResultsSummary(loaded: number, total: number, language?: string): string {
  if (total <= 0) return "";
  const text = realEstateText(language);
  const number = new Intl.NumberFormat(publicRealEstateLocale(language));
  if (loaded < total) return text("Showing {loaded} of {total} listings", { loaded: number.format(loaded), total: number.format(total) });
  return total === 1 ? text("1 listing found") : text("{total} listings found", { total: number.format(total) });
}

function renderAgentNavigation(data: PublicAgentPageRenderInput, text: PublicText): string {
  if (!data.agentPageUrl || data.embedMode || data.neighborhood?.preview) return "";
  const home = escapeHtml(data.agentPageUrl);
  const neighborhoodLinks = data.neighborhoodLinks ?? [];
  const currentNeighborhood = neighborhoodLinks.some(({ url }) => url === data.canonicalUrl);
  const items = `<ul class="agent-nav-items">
    <li><a href="${home}"${data.neighborhood ? "" : ' aria-current="page"'}>${text("Home")}</a></li>
    <li><a href="${data.neighborhood ? "#neighborhood-properties" : "#agent-properties"}">${text("Properties")}</a></li>
    ${neighborhoodLinks.length ? `<li><details class="agent-nav-disclosure"${currentNeighborhood ? " data-current-section" : ""}>
      <summary>${text("Neighborhoods")}</summary>
      <ul class="agent-nav-submenu">${neighborhoodLinks.map(({ url, title }) =>
        `<li><a href="${escapeHtml(url)}"${url === data.canonicalUrl ? ' aria-current="page"' : ""}>${escapeHtml(title)}</a></li>`
      ).join("")}</ul>
    </details></li>` : ""}
    <li><a href="#agent-contact" data-agent-nav-contact>${text("Contact")}</a></li>
  </ul>`;

  return `<div class="agent-site-nav" id="agent-site-nav">
    <nav class="agent-nav-inline" aria-label="${text("Agent navigation")}">${items}</nav>
    <button type="button" class="agent-menu-toggle" id="agent-menu-toggle" aria-controls="agent-menu-drawer" aria-expanded="false">
      <span class="agent-menu-icon" aria-hidden="true"></span> Menu
    </button>
    <dialog class="agent-menu-drawer" id="agent-menu-drawer" aria-labelledby="agent-menu-title">
      <div class="agent-menu-drawer-body">
        <div class="agent-drawer-heading">
          <strong id="agent-menu-title">${text("Navigation")}</strong>
          <button type="button" id="agent-menu-close" autofocus>${text("Close menu")}</button>
        </div>
        <nav aria-label="${text("Agent navigation")}">${items}</nav>
      </div>
    </dialog>
  </div>`;
}

type PublicText = (key: keyof typeof publicRealEstateCopy, values?: Record<string, string | number>) => string;

function realEstateText(language: unknown): PublicText {
  return (key, values) => publicRealEstateText(language, key, values);
}

export function buildPublicAgentPageHtml(data: PublicAgentPageRenderInput): string {
  const language = publicRealEstateLanguage(data.neighborhood ? data.neighborhood.publicLanguage : data.publicLanguage);
  const text = realEstateText(language);
  const slug = data.agentPageSlug || "";
  const bioHtml = data.bio
    ? `<p class="agent-bio">${escapeHtml(data.bio)}</p>`
    : "";
  const marketHtml = renderMarketArea(data, text);
  const homeWorthBtn = data.showHomeValueCta
    ? `<button type="button" class="btn btn-outline" id="btn-home-worth">${text("What's My Home Worth?")}</button>`
    : "";

  const phoneHref = publicAgentPhoneHref(data.publicPhone);
  const contactMode = data.neighborhood ? "form"
    : data.preferredLeadCapture === "phone" && phoneHref ? "phone"
    : data.preferredLeadCapture === "webchat" && data.widgetEnabled ? "chat" : "form";
  const primaryContactLabel = contactMode === "phone" ? text("Call agent")
    : contactMode === "chat" ? text("Let's Chat")
    : data.neighborhood || data.preferredLeadCapture === "email" ? text("Contact Agent") : text("Send a message");
  const phoneLink = phoneHref
    ? `<a class="agent-heading-phone" href="${escapeHtml(phoneHref)}">${escapeHtml(data.publicPhone)}</a>` : "";

  const embedMode = data.embedMode === true;
  const hideChat = embedMode && data.hideChat === true;
  const cards = renderAgentPageListingCards(data.listings, 0, { embedMode, publicLanguage: language });
  const showEmptyInventory = data.browseTotal === 0;
  const browseResultsSummary = formatBrowseResultsSummary(data.listings.length, data.browseTotal, language);
  const browseRemaining = data.browseHasMore ? Math.max(0, data.browseTotal - data.listings.length) : 0;
  const chatWidgetClass =
    !hideChat && data.widgetEnabled ? "chat-widget enabled" : "chat-widget";
  const initialListingType = data.initialListingType ?? "all";
  const primaryMarket = data.marketArea.split(/[;,]/)[0].trim();
  const neighborhood = data.neighborhood;
  const locationTitle = neighborhood ? escapeHtml(neighborhoodTitle(neighborhood)) : "";
  // Agent-authored local information and photos only: never generate unsupported local claims.
  const guidePhotos = (neighborhood?.photos ?? []).slice(0, 6);
  const guideParagraphs = neighborhood?.content.trim()
    ? neighborhood.content.trim().split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean)
    : [];
  const guideTitle = neighborhood ? escapeHtml(neighborhood.name) : "";
  const guideSubtitle = neighborhood ? escapeHtml(`${neighborhood.city}, ${neighborhood.state}`) : "";
  const guideHero = guidePhotos[0];
  // Only saved neighborhood photo IDs can become inline images. This prevents
  // arbitrary article Markdown or HTML from injecting external image URLs.
  const inlineGuidePhotoMarkers = new Set<string>();
  // Match the editor's small inline formatting vocabulary while escaping every
  // character supplied by the agent. Never render arbitrary HTML from content.
  function guideInlineHtml(value: string): string {
    return value.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g).map((part) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4)
        return `<strong>${escapeHtml(part.slice(2, -2))}</strong>`;
      if (part.startsWith("*") && part.endsWith("*") && part.length > 2)
        return `<em>${escapeHtml(part.slice(1, -1))}</em>`;
      return escapeHtml(part);
    }).join("");
  }
  const guideEditorialHtml = guideParagraphs.map((text) => {
    const reference = parseNeighborhoodPhotoMarker(text);
    if (reference) {
      // Only trusted page-uploaded photos are renderable. Width is restricted
      // to a validated percentage, never raw agent-authored CSS.
      const photo = guidePhotos.find((candidate) => neighborhoodGuidePhotoId(candidate.url) === reference.id);
      if (!photo) return "";
      inlineGuidePhotoMarkers.add(reference.id);
      return `<figure class="neighborhood-guide-inline-photo" style="width:${reference.width}%"><img src="${escapeHtml(photo.url)}"
        alt="${escapeHtml(photo.alt)}" loading="lazy" decoding="async" />
        <figcaption>${escapeHtml(photo.alt)}</figcaption></figure>`;
    }
    // Unknown or expired photo tokens never appear as visible user text.
    if (/^\[\[photo:/i.test(text)) return "";
    return text.startsWith("## ") && text.length <= 84
      ? `<h3 class="neighborhood-guide-subheading">${guideInlineHtml(text.slice(3).trim())}</h3>`
      : `<p dir="auto">${guideInlineHtml(text)}</p>`;
  }).join("");
  const galleryGuidePhotos = guidePhotos.slice(1).filter((photo) =>
    !inlineGuidePhotoMarkers.has(neighborhoodGuidePhotoId(photo.url) ?? ""));

  const neighborhoodMap = renderPublicNeighborhoodMap(data, text);
  const guideHtml = neighborhood ? `<article class="neighborhood-guide" aria-labelledby="local-guide-title">
    <div class="neighborhood-guide-hero${guideHero ? " has-photo" : ""}">
      ${guideHero ? `<img class="neighborhood-guide-cover" src="${escapeHtml(guideHero.url)}"
        alt="${escapeHtml(guideHero.alt)}" loading="eager" fetchpriority="high" decoding="async" />` : ""}
      <div class="neighborhood-guide-hero-inner">
        <span class="neighborhood-guide-eyebrow">${text("NEIGHBORHOOD LOCAL GUIDE")}</span>
        <h1 id="local-guide-title">${text("Discover {name}", { name: guideTitle })}</h1>
        <p>${guideSubtitle}</p>
      </div>
    </div>
    <div class="neighborhood-guide-content">
      <aside class="neighborhood-agent-sidebar" id="agent-contact" aria-label="${text("Contact the local real estate agent")}">
        <div class="neighborhood-agent-card">
          <div class="neighborhood-guide-section-label">${text("YOUR LOCAL REAL ESTATE AGENT")}</div>
          <div class="neighborhood-agent-person">
            ${renderAvatar(data)}
            <div class="neighborhood-agent-person-info">
              <h2>${escapeHtml(data.displayName)}</h2>
              ${phoneLink}
              ${data.brokerageName ? `<p>${escapeHtml(data.brokerageName)}</p>` : ""}
            </div>
          </div>
          ${data.companyLogo ? `<div class="neighborhood-agent-logo">${renderLogo(data)}</div>` : ""}
          <p class="neighborhood-agent-intro">${text("Questions about buying, selling, or exploring {name}?", { name: guideTitle })}</p>
          <div class="cta-row neighborhood-agent-actions"${neighborhood.preview ? " inert" : ""}>
            <button type="button" class="btn btn-primary" id="btn-message">${text("Contact Agent")}</button>
            <button type="button" class="btn btn-outline" id="btn-schedule-header">${text("Schedule Showing")}</button>
            ${!neighborhood.preview && data.schedulingUrl ? `<a id="neighborhood-booking-link" class="btn btn-outline" style="display:none" href="${escapeHtml(data.schedulingUrl)}" target="_blank" rel="noopener">${text("Choose a time")}</a>` : ""}
            ${homeWorthBtn || `<button type="button" class="btn btn-outline" id="btn-home-worth">${text("Request a home valuation")}</button>`}
          </div>
          ${renderSocialLinks(data)}
        </div>
      </aside>
      <div class="neighborhood-guide-editorial">
        <div class="neighborhood-guide-section-label">${text("GET TO KNOW THE AREA")}</div>
        <h2>${text("Living in {name}", { name: guideTitle })}</h2>
        ${guideParagraphs.length ? guideEditorialHtml :
          neighborhood.preview ? `<p>${text("Add your own neighborhood insights to see how the guide will appear.")}</p>` : ""}
      </div>
      ${galleryGuidePhotos.length > 0 ? `<section class="neighborhood-guide-gallery" aria-labelledby="guide-gallery-title">
        <div class="neighborhood-guide-section-label">${text("PICTURE THE NEIGHBORHOOD")}</div>
        <h3 id="guide-gallery-title">${text("Around {name}", { name: guideTitle })}</h3>
        <div class="neighborhood-gallery-grid">${galleryGuidePhotos.map((photo) =>
          `<figure><img src="${escapeHtml(photo.url)}" alt="${escapeHtml(photo.alt)}" loading="lazy" decoding="async" />
          <figcaption>${escapeHtml(photo.alt)}</figcaption></figure>`).join("")}</div>
      </section>` : ""}

      ${neighborhoodMap}
      ${renderNeighborhoodProperties(data, language)}
      ${neighborhood.parentUrl ? `<p class="neighborhood-guide-back"><a href="${escapeHtml(neighborhood.parentUrl)}">${text("← Back to the Agent Page")}</a></p>` : ""}
    </div>
  </article>` : "";
  const pageTitle = neighborhood ? `${neighborhoodTitle(neighborhood)} | ${data.displayName}` : embedMode
    ? text("Property Listings")
    : `${data.displayName} | ${primaryMarket ? text("Real Estate Agent in {area}", { area: primaryMarket }) : text("Real Estate Agent")}`;
  const profileSummary = [
    data.brokerageName ? text("Meet {name} at {brokerage}.", { name: data.displayName, brokerage: data.brokerageName }) : text("Meet {name}.", { name: data.displayName }),
    primaryMarket ? text("Serving {area}.", { area: data.marketArea }) : "",
    data.bio || text("Contact the agent for help buying or selling a home."),
  ].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  const summary = neighborhood ? neighborhood.content.trim().replace(/\[\[photo:[a-f0-9-]{36}(?:\|\d{2,3})?\]\]/gi, " ").replace(/(^|\n)##\s+/g, "$1").replace(/\*+/g, "").replace(/\s+/g, " ").trim() : profileSummary;
  const description = summary.length > 160 ? `${summary.slice(0, 157).trimEnd()}…` : summary;
  const robots = embedMode ? "noindex, nofollow" : data.allowSearchIndexing && data.canonicalUrl
    ? "index, follow"
    : "noindex, follow";
  const bodyClass = [embedMode ? "embed-mode" : "", hideChat ? "hide-chat" : ""]
    .filter(Boolean)
    .join(" ");

  const navigationHtml = renderAgentNavigation(data, text);
  const agentHeaderHtml = embedMode
    ? ""
    : `<header class="agent-header">
      ${renderProfileColumn(data)}
      <div class="agent-info-col">
        <div class="agent-heading">
          ${neighborhood ? `<h1 class="agent-name">${locationTitle}</h1>
            <div class="agent-byline"><span>${escapeHtml(data.displayName)}</span>${phoneLink}</div>
            ${data.brokerageName ? `<p class="agent-heading-brokerage">${escapeHtml(data.brokerageName)}</p>` : ""}`
            : `<h1 class="agent-name">${escapeHtml(data.displayName)}</h1>${phoneLink}`}
        </div>
        ${bioHtml}
        ${marketHtml}
        <div class="cta-row"${navigationHtml ? ' id="agent-contact"' : ""}${neighborhood?.preview ? " inert" : ""}>
          ${contactMode === "phone" ? `<a class="btn btn-primary" id="btn-message" href="${escapeHtml(phoneHref!)}">${primaryContactLabel}</a>` : `<button type="button" class="btn btn-primary" id="btn-message">${primaryContactLabel}</button>`}
          ${data.schedulingUrl && !neighborhood ? `<a class="btn btn-outline" id="btn-schedule-header" href="${escapeHtml(data.schedulingUrl)}" target="_blank" rel="noopener">${text("Schedule Showing")}</a>` : `<button type="button" class="btn btn-outline" id="btn-schedule-header">${text("Schedule Showing")}</button>`}
          ${neighborhood && !neighborhood.preview && data.schedulingUrl ? `<a id="neighborhood-booking-link" class="btn btn-outline" style="display:none" href="${escapeHtml(data.schedulingUrl)}" target="_blank" rel="noopener">${text("Choose a time")}</a>` : ""}
          ${neighborhood && !homeWorthBtn ? `<button type="button" class="btn btn-outline" id="btn-home-worth">${text("Request a home valuation")}</button>` : homeWorthBtn}
        </div>
      </div>
    </header>`;

  return `<!DOCTYPE html>
<html lang="${language}" dir="${language === "he" ? "rtl" : "ltr"}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="${robots}" />
  <title>${escapeHtml(pageTitle)}</title>
  ${embedMode ? "" : `<meta name="description" content="${escapeHtml(description)}" />`}
  ${data.canonicalUrl ? `<link rel="canonical" href="${escapeHtml(data.canonicalUrl)}" />` : ""}
  <style>
    ${neighborhoodMap ? publicNeighborhoodMapCss : ""}
    :root { --brand: ${BRAND_GREEN}; --brand-dark: ${BRAND_GREEN_DARK}; --ink: #0f172a; --muted: #64748b; --border: #e2e8f0; --bg: #f8fafc; }
    * { box-sizing: border-box; }
    html { overflow-x: hidden; ${embedMode ? "" : "scrollbar-gutter: stable;"} }
    body { margin: 0; font-family: "Segoe UI", system-ui, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.5; overflow-x: hidden; }
    .wrap { max-width: 1100px; margin: 0 auto; padding: 20px 16px 48px; }
    .agent-header { display: grid; gap: 20px; background: #fff; border: 1px solid var(--border); border-radius: 16px; padding: 24px; margin-bottom: 10px; }
    @media (min-width: 640px) { .agent-header { grid-template-columns: auto 1fr; align-items: start; gap: 24px; } }
    .agent-profile-col { display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center; }
    @media (min-width: 640px) { .agent-profile-col { align-items: flex-start; text-align: start; } }
    .agent-avatar { width: 96px; height: 96px; border-radius: 50%; object-fit: cover; border: 3px solid #f1f5f9; flex-shrink: 0; }
    @media (min-width: 640px) { .agent-avatar { width: 120px; height: 120px; } }
    .agent-avatar.placeholder { display: flex; align-items: center; justify-content: center; background: #e2e8f0; font-size: 2rem; font-weight: 700; color: #475569; }
    @media (min-width: 640px) { .agent-avatar.placeholder { font-size: 2.25rem; } }
    .agent-brokerage-block { max-inline-size: 100%; }
    .agent-logo { display: block; inline-size: auto; block-size: auto; max-inline-size: min(100%, clamp(132px, 46vw, 160px)); max-block-size: 70px; object-fit: contain; }
    @media (min-width: 640px) { .agent-logo { max-inline-size: min(100%, 208px); max-block-size: 88px; } }
    .agent-name { margin: 0 0 4px; font-size: 1.75rem; font-weight: 800; }
    .agent-heading { margin-bottom: 10px; overflow-wrap: anywhere; }
    .agent-byline { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; font-weight: 600; }
    .agent-heading-phone { direction: ltr; unicode-bidi: isolate; color: var(--brand-dark); font-size: 0.9375rem; font-weight: 600; text-underline-offset: 3px; }
    .agent-heading-brokerage { color: var(--muted); margin: 2px 0 0; }
    .agent-bio { margin: 0 0 10px; color: #334155; font-size: 0.9375rem; }
    .agent-market { margin: 4px 0 12px; display: flex; flex-direction: column; gap: 8px; padding-inline-start: 4px; }
    .agent-market-label { font-size: 0.8125rem; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .agent-market-chips { display: flex; flex-wrap: wrap; gap: 6px 8px; padding-inline-start: 2px; }
    .market-chip { display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 999px; background: #f1f5f9; border: 1px solid var(--border); font-size: 0.8125rem; color: #334155; line-height: 1.3; }
    .agent-social { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; margin-top: 2px; }
    @media (min-width: 640px) { .agent-social { justify-content: flex-start; } }
    .agent-social-link { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); background: #fff; text-decoration: none; transition: border-color 0.15s, color 0.15s; }
    .agent-social-link:hover { border-color: #cbd5e1; color: var(--brand); }
    .agent-social-link svg { width: 16px; height: 16px; display: block; }
    .cta-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; padding: 10px 16px; border-radius: 8px; font-size: 0.875rem; font-weight: 600; text-decoration: none; cursor: pointer; border: 1px solid transparent; background: #fff; color: var(--ink); }
    .btn-primary { background: var(--brand); border-color: var(--brand); color: #fff; }
    .btn-primary:hover { background: var(--brand-dark); }
    .btn-outline { border-color: var(--border); }
    .btn-outline:hover { border-color: #cbd5e1; background: #f8fafc; }
    .btn-ghost { background: transparent; border-color: transparent; color: var(--muted); padding: 6px 10px; }
    .btn-sm { padding: 7px 12px; font-size: 0.8125rem; }
    .chip { padding: 6px 14px; border-radius: 999px; border: 1px solid var(--border); background: #fff; font-size: 0.8125rem; font-weight: 600; cursor: pointer; color: #475569; }
    .chip.active { background: var(--brand); border-color: var(--brand); color: #fff; }
    .listings-section { margin-top: 0; }
    .browse-wrap { margin-bottom: 8px; }
    .browse-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .listing-type-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; flex: 1; min-width: 0; }
    .browse-toggle-btn { flex-shrink: 0; }
    .browse-toggle-btn .toggle-label-mobile { display: none; }
    .browse-panel-backdrop { display: none; position: fixed; inset: 0; background: rgba(15,23,42,0.4); z-index: 85; }
    .browse-panel-backdrop.open { display: block; }
    .browse-panel { margin-bottom: 8px; padding: 12px; background: #fff; border: 1px solid var(--border); border-radius: 12px; }
    .browse-panel[hidden] { display: none !important; }
    .browse-panel-body { display: flex; flex-direction: column; gap: 8px; }
    .browse-panel-location label { display: flex; flex-direction: column; gap: 3px; font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
    .browse-panel-location input { padding: 7px 9px; border: 1px solid var(--border); border-radius: 8px; font: inherit; font-size: 0.8125rem; color: var(--ink); background: #fff; width: 100%; }
    .browse-panel-advanced { display: grid; gap: 8px; grid-template-columns: repeat(7, minmax(0, 1fr)); align-items: end; }
    .browse-panel-advanced label { display: flex; flex-direction: column; gap: 3px; font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); min-width: 0; }
    .browse-panel-advanced input, .browse-panel-advanced select { padding: 7px 9px; border: 1px solid var(--border); border-radius: 8px; font: inherit; font-size: 0.8125rem; color: var(--ink); background: #fff; min-width: 0; width: 100%; }
    .browse-panel-actions { display: none; margin-top: 10px; justify-content: flex-end; gap: 8px; }
    .browse-empty { padding: 16px; text-align: center; color: var(--muted); font-size: 0.875rem; display: none; margin-bottom: 8px; }
    .browse-empty.show { display: block; }
    .browse-results-count { margin: 4px 0 8px; font-size: 0.8125rem; color: var(--muted); }
    .browse-results-count:empty { display: none; }
    .browse-load-more-wrap { display: flex; flex-direction: column; align-items: center; gap: 6px; margin: 16px 0 8px; }
    .browse-load-more-wrap[hidden] { display: none !important; }
    .browse-remaining-count { margin: 0; font-size: 0.75rem; color: var(--muted); }
    .browse-remaining-count:empty { display: none; }
    .browse-back-to-top { font-size: 0.8125rem; color: var(--brand); text-decoration: none; }
    .browse-back-to-top:hover { text-decoration: underline; }
    .browse-back-to-top[hidden] { display: none !important; }
    @media (max-width: 1023px) {
      .browse-panel-advanced { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    }
    @media (max-width: 639px) {
      .browse-toggle-btn .toggle-label-desktop { display: none; }
      .browse-toggle-btn .toggle-label-mobile { display: inline; }
      .browse-panel { position: fixed; left: 0; right: 0; bottom: 0; z-index: 90; max-height: min(85vh, 560px); overflow-y: auto; margin: 0; border-radius: 16px 16px 0 0; box-shadow: 0 -8px 32px rgba(15,23,42,0.12); padding: 16px 16px 20px; }
      .browse-panel-advanced { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .browse-panel-actions { display: flex; }
      .browse-panel-title { display: block; font-size: 1rem; font-weight: 700; margin: 0 0 10px; }
    }
    @media (min-width: 640px) {
      .browse-panel-title { display: none; }
      .browse-panel-backdrop { display: none !important; }
    }
    .listings-grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); }
    .listing-card { background: #fff; border: 1px solid var(--border); border-radius: 12px; overflow: hidden; display: flex; flex-direction: column; }
    .listing-card[hidden] { display: none !important; }
    .card-img-link { display: block; aspect-ratio: 4/3; background: #e2e8f0; overflow: hidden; }
    .card-img-link img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .card-img-placeholder { height: 100%; display: flex; align-items: center; justify-content: center; color: var(--muted); font-size: 0.875rem; }
    .card-body { padding: 14px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
    .card-top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
    .card-price { font-size: 1.125rem; font-weight: 700; color: var(--brand); }
    .card-status { font-size: 0.6875rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); font-weight: 700; }
    .card-address { margin: 0; font-weight: 600; font-size: 0.9375rem; }
    .card-city, .card-meta { margin: 0; font-size: 0.8125rem; color: var(--muted); }
    .card-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; padding-top: 10px; }
    .card-share-btn.icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 32px;
      height: 32px;
      padding: 0;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: #fff;
      color: var(--muted);
      cursor: pointer;
      flex-shrink: 0;
    }
    .card-share-btn.icon-btn:hover { color: var(--ink); border-color: #cbd5e1; background: #f8fafc; }
    .card-share-btn.icon-btn svg { display: block; }
    .modal-listing-context { margin: 0 0 14px; padding: 12px 14px; background: #f8fafc; border: 1px solid var(--border); border-radius: 10px; }
    .modal-listing-label { margin: 0 0 4px; font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
    .modal-listing-address { margin: 0; font-size: 0.9375rem; font-weight: 600; color: var(--ink); }
    .modal-listing-meta { margin: 6px 0 0; font-size: 0.8125rem; color: var(--muted); }
    .empty-listings { padding: 32px; text-align: center; color: var(--muted); background: #fff; border: 1px dashed var(--border); border-radius: 12px; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.45); display: none; align-items: center; justify-content: center; z-index: 100; padding: 16px; }
    .modal-backdrop.open { display: flex; }
    .modal { background: #fff; border-radius: 12px; width: 100%; max-width: 420px; padding: 20px; box-shadow: 0 8px 32px rgba(15,23,42,0.15); }
    .modal h2 { margin: 0 0 12px; font-size: 1.125rem; }
    .modal-subtitle { margin: -4px 0 14px; font-size: 0.875rem; color: var(--muted); line-height: 1.45; }
    .modal-subtitle[hidden] { display: none !important; }
    .modal label { display: block; font-size: 0.8125rem; font-weight: 600; margin: 10px 0 4px; }
    .modal input, .modal textarea, .modal select { width: 100%; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; font: inherit; }
    .modal textarea { min-height: 80px; resize: vertical; }
    .modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
    .share-url-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.45); display: none; align-items: center; justify-content: center; z-index: 105; padding: 16px; }
    .share-url-backdrop.open { display: flex; }
    .share-url-dialog { background: #fff; border-radius: 12px; width: 100%; max-width: 420px; padding: 18px; box-shadow: 0 8px 32px rgba(15,23,42,0.15); }
    .share-url-dialog h2 { margin: 0 0 8px; font-size: 1rem; }
    .share-url-dialog p { margin: 0 0 10px; font-size: 0.8125rem; color: var(--muted); }
    .share-url-dialog input { width: 100%; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; font: inherit; font-size: 0.8125rem; color: var(--ink); background: #f8fafc; }
    .share-url-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
    .chat-widget { position: fixed; inset: 0; z-index: 110; pointer-events: none; }
    .chat-widget.open { pointer-events: none; }
    .chat-widget-scrim { display: none; position: fixed; inset: 0; background: rgba(15,23,42,0.08); pointer-events: auto; }
    .chat-widget.open:not(.minimized) .chat-panel { pointer-events: auto; }
    .chat-widget.enabled .chat-bubble { pointer-events: auto; }
    .chat-panel { position: fixed; bottom: 24px; inset-inline-end: 24px; z-index: 112; background: #fff; border-radius: 12px; width: min(400px, calc(100vw - 48px)); height: min(560px, calc(100vh - 48px)); max-height: 600px; box-shadow: 0 12px 40px rgba(15,23,42,0.18); border: 1px solid var(--border); display: none; flex-direction: column; overflow: hidden; }
    .chat-widget.open:not(.minimized) .chat-panel { display: flex; }
    .chat-panel-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px 10px 16px; border-bottom: 1px solid var(--border); font-weight: 600; font-size: 0.9375rem; background: #fff; flex-shrink: 0; }
    .chat-panel-header-actions { display: flex; align-items: center; gap: 2px; }
    .chat-panel-btn { border: none; background: transparent; font-size: 1.125rem; line-height: 1; cursor: pointer; color: var(--muted); padding: 6px 8px; border-radius: 6px; min-width: 32px; }
    .chat-panel-btn:hover { background: #f1f5f9; color: var(--ink); }
    .chat-panel iframe { flex: 1; width: 100%; border: none; min-height: 0; display: block; }
    .chat-bubble { position: fixed; bottom: 24px; inset-inline-end: 24px; z-index: 112; border: none; background: var(--brand); color: #fff; cursor: pointer; display: none; align-items: center; justify-content: center; padding: 12px 18px; border-radius: 999px; font: inherit; font-size: 0.875rem; font-weight: 600; box-shadow: 0 6px 20px rgba(5,150,105,0.35); transition: transform 0.15s, box-shadow 0.15s; }
    .chat-bubble:hover { transform: scale(1.02); box-shadow: 0 8px 24px rgba(5,150,105,0.4); }
    .chat-widget.enabled:not(.open) .chat-bubble,
    .chat-widget.enabled.minimized .chat-bubble { display: flex; }
    .chat-widget.open:not(.minimized) .chat-bubble { display: none; }
    @media (max-width: 639px) {
      .chat-widget.open:not(.minimized) .chat-widget-scrim { display: block; }
      .chat-widget.open:not(.minimized) .chat-panel { bottom: 0; inset-inline: 0; width: 100%; max-width: none; height: min(92vh, 600px); max-height: none; border-radius: 16px 16px 0 0; border-bottom: none; }
      .chat-bubble { bottom: 20px; inset-inline-end: 20px; }
    }
    .toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: var(--ink); color: #fff; padding: 10px 16px; border-radius: 8px; font-size: 0.875rem; opacity: 0; pointer-events: none; transition: opacity 0.2s; z-index: 200; }
    .toast.show { opacity: 1; }
    .site-footer { margin-top: 32px; text-align: center; font-size: 0.75rem; color: #94a3b8; }
    .site-footer-brand { display: inline-flex; align-items: center; gap: 6px; }
    .whachat-logo-mark { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; background: var(--brand); border-radius: 4px; color: #fff; font-weight: 700; font-size: 0.6875rem; line-height: 1; flex-shrink: 0; }
    body.embed-mode {
      --bg: ${EMBED_CREAM_BG};
      --border: ${EMBED_BORDER};
      --muted: ${EMBED_MUTED};
      background: ${EMBED_CREAM_BG};
    }
    body.embed-mode .wrap { max-width: 100%; padding: 12px 12px 16px; background: ${EMBED_CREAM_BG}; }
    body.embed-mode .listings-section { margin-top: 0; background: ${EMBED_CREAM_BG}; }
    body.embed-mode .browse-wrap { background: ${EMBED_CREAM_BG}; }
    body.embed-mode .browse-head { background: ${EMBED_CREAM_BG}; }
    body.embed-mode .browse-panel {
      background: ${EMBED_CREAM_BG};
      border-color: ${EMBED_BORDER};
      box-shadow: none;
    }
    body.embed-mode .chip {
      background: ${EMBED_CHIP_BG};
      border-color: ${EMBED_BORDER};
      color: #5c534a;
    }
    body.embed-mode .chip.active { background: var(--brand); border-color: var(--brand); color: #fff; }
    body.embed-mode .browse-panel-location input,
    body.embed-mode .browse-panel-advanced input,
    body.embed-mode .browse-panel-advanced select {
      background: #fff;
      border-color: ${EMBED_BORDER};
    }
    body.embed-mode .browse-results-count { color: ${EMBED_MUTED}; }
    body.embed-mode .browse-empty { background: ${EMBED_CHIP_BG}; border: 1px dashed ${EMBED_BORDER}; border-radius: 12px; }
    body.embed-mode .listings-grid { grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); gap: 12px; }
    body.embed-mode .listing-card {
      background: #fff;
      border-color: ${EMBED_BORDER_SOFT};
      box-shadow: 0 1px 4px rgba(72, 56, 40, 0.06);
    }
    body.embed-mode .listing-card-embed .card-img-link { aspect-ratio: 3/2; }
    body.embed-mode .listing-card-embed .card-body { padding: 10px 12px 12px; gap: 3px; }
    body.embed-mode .listing-card-embed .card-address { font-size: 0.875rem; margin: 0; }
    body.embed-mode .listing-card-embed .card-city,
    body.embed-mode .listing-card-embed .card-meta { font-size: 0.75rem; margin: 0; }
    body.embed-mode .card-actions-embed {
      display: flex;
      flex-wrap: nowrap;
      align-items: center;
      gap: 6px;
      margin-top: auto;
      padding-top: 8px;
    }
    body.embed-mode .card-actions-embed .btn-embed-action {
      flex: 1 1 0;
      min-width: 0;
      padding: 6px 8px;
      font-size: 0.6875rem;
      white-space: nowrap;
    }
    body.embed-mode .card-share-btn.icon-btn {
      width: 30px;
      height: 30px;
      border-color: ${EMBED_BORDER};
      background: ${EMBED_CHIP_BG};
    }
    body.embed-mode .card-share-btn.icon-btn:hover {
      color: var(--ink);
      border-color: #ddd2c4;
      background: #f0ebe3;
    }
    body.embed-mode .empty-listings {
      background: ${EMBED_CHIP_BG};
      border-color: ${EMBED_BORDER};
      color: ${EMBED_MUTED};
    }
    body.embed-mode .btn-outline {
      background: ${EMBED_CHIP_BG};
      border-color: ${EMBED_BORDER};
      color: #4a4238;
    }
    body.embed-mode .btn-outline:hover { background: #f0ebe3; border-color: #ddd2c4; }
    body.embed-mode .browse-load-more-wrap { background: ${EMBED_CREAM_BG}; }
    body.embed-mode .browse-remaining-count { color: ${EMBED_MUTED}; }
    body.embed-mode .site-footer { margin-top: 12px; color: #a39688; background: ${EMBED_CREAM_BG}; }
    body.embed-mode .modal-backdrop { padding: 12px; }
    @media (max-width: 639px) {
      body.embed-mode .browse-panel {
        background: ${EMBED_CHIP_BG};
        box-shadow: 0 -4px 24px rgba(72, 56, 40, 0.08);
      }
    }
    body.embed-mode.hide-chat .chat-widget,
    body.embed-mode.hide-chat .chat-bubble,
    body.embed-mode.hide-chat .chat-panel { display: none !important; visibility: hidden !important; pointer-events: none !important; }
    ${navigationHtml ? agentPageNavigationCss : ""}
    .agent-preview-banner { margin-bottom: 16px; padding: 12px 16px; border: 1px solid #bfdbfe; border-radius: 10px; background: #eff6ff; color: #1e3a8a; font-size: .875rem; overflow-wrap: anywhere; }
    .agent-preview-banner strong { display: block; margin-bottom: 3px; }
    /* Photo-first neighborhood guide; primary Agent Page remains unchanged. */
    .neighborhood-guide { overflow: clip; background: #fff; border: 1px solid var(--border);
      border-radius: 18px; margin-top: 14px; box-shadow: 0 5px 30px rgba(15,23,42,.035); }
    .neighborhood-guide-hero { position: relative; display: flex; align-items: end; min-height: 290px;
      overflow: hidden; background: linear-gradient(135deg, #0b5e4b, #02816b 55%, #0f766e); color: #fff; }
    .neighborhood-guide-hero.has-photo { min-height: 400px; }
    .neighborhood-guide-cover { position: absolute; inset: 0; width: 100%; height: 100%;
      object-fit: cover; object-position: center; }
    .neighborhood-guide-hero.has-photo:after { content: ""; position: absolute; inset: 0;
      background: linear-gradient(to top, rgba(5,24,24,.82), rgba(5,24,24,.12) 88%); }
    .neighborhood-guide-hero-inner { position: relative; z-index: 1; padding: 40px; max-width: 880px; }
    .neighborhood-guide-eyebrow { display: inline-flex; border: 1px solid rgba(255,255,255,.5);
      border-radius: 999px; padding: 5px 11px; letter-spacing: .12em; font-size: .72rem; font-weight: 800; }
    .neighborhood-guide-hero h1 { color: #fff; font-size: clamp(2rem, 4.5vw, 3.35rem);
      line-height: 1.12; margin: 14px 0 6px; letter-spacing: -.035em; }
    .neighborhood-guide-hero p { font-size: 1.05rem; opacity: .94; margin: 0; }
    .neighborhood-guide-content { display: flow-root; padding: 32px 34px 34px; }
    .neighborhood-guide-gallery, .neighborhood-guide-content > #neighborhood-map,
    .neighborhood-properties, .neighborhood-guide-back { clear: both; }
    .neighborhood-guide-section-label { font-size: .73rem; letter-spacing: .105em;
      font-weight: 800; color: #08735c; margin: 0 0 10px; }
    .neighborhood-guide h2 { color: #0f172a; font-size: clamp(1.3rem, 2vw, 1.7rem); margin: 0 0 18px; }
    .neighborhood-guide-editorial { padding: 4px 0 14px; }
    .neighborhood-guide-editorial p { font-size: 1rem; line-height: 1.85; color: #334155; margin: 0 0 20px; overflow-wrap: anywhere; }
    .neighborhood-guide-editorial .neighborhood-guide-subheading { font-size: 1.15rem; margin: 28px 0 10px; }
    .neighborhood-guide-inline-photo { margin: 26px auto; max-width: 100%; }
    @media (min-width: 861px) {
      .neighborhood-guide-inline-photo { display: flow-root; }
    }
    .neighborhood-guide-inline-photo img { display: block; width: 100%; max-height: 480px; object-fit: cover; border-radius: 12px; }
    .neighborhood-guide-inline-photo figcaption { margin-top: 8px; color: #64748b; font-size: .85rem; line-height: 1.5; }
    .neighborhood-guide-gallery { margin-top: 10px; padding-top: 26px; border-top: 1px solid var(--border); }
    .neighborhood-gallery-grid { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 14px; }
    .neighborhood-gallery-grid figure { overflow: hidden; margin: 0; border: 1px solid var(--border);
      border-radius: 12px; background: #f8fafc; }
    .neighborhood-gallery-grid img { display: block; width: 100%; height: 180px; object-fit: cover; }
    .neighborhood-gallery-grid figcaption { padding: 10px 13px; color: #475569; font-size: .8rem; }
    .neighborhood-agent-sidebar { float: inline-end; inline-size: 292px; margin-inline-start: 30px;
      margin-block-end: 24px; scroll-margin-top: 16px; }
    .neighborhood-agent-card { background: #fff; border: 1px solid #dbe5e7; border-radius: 16px;
      padding: 22px 18px; box-shadow: 0 8px 28px rgba(15,23,42,.08); }
    .neighborhood-agent-person { display: flex; align-items: center; gap: 12px; margin: 14px 0 12px; }
    .neighborhood-agent-person .agent-avatar { width: 66px; height: 66px; border-width: 2px; }
    .neighborhood-agent-person-info { min-width: 0; }
    .neighborhood-agent-person-info h2 { margin: 0 0 4px; font-size: 1.12rem; line-height: 1.25; }
    .neighborhood-agent-person-info p { font-size: .8rem; color: #64748b; margin: 4px 0 0; }
    .neighborhood-agent-person-info .agent-heading-phone { display: inline-block; font-size: .88rem; font-weight: 600; }
    .neighborhood-agent-logo { padding: 12px 0; border-bottom: 1px solid var(--border); }
    .neighborhood-agent-intro { font-size: .91rem; line-height: 1.55; color: #475569; margin: 14px 0; }
    .neighborhood-agent-actions { display: flex; flex-direction: column; align-items: stretch; gap: 9px; }
    .neighborhood-agent-actions .btn { width: 100%; min-height: 43px; justify-content: center; text-align: center; }
    .neighborhood-agent-card .agent-social { justify-content: center; margin-top: 14px; }
    .neighborhood-properties { margin-top: 32px; padding-top: 28px; border-top: 1px solid var(--border); scroll-margin-top: 24px; }
    .neighborhood-properties h2 { margin-bottom: 12px; }
    .neighborhood-property-jump { display: flex; gap: 10px; flex-wrap: wrap; margin: 8px 0 14px; }
    .neighborhood-property-jump a { border: 1px solid #d6e8e1; background: #effaf5; color: #06664f;
      border-radius: 999px; padding: 8px 15px; font-weight: 700; text-decoration: none; font-size: .9rem; }
    .neighborhood-property-jump a:hover,.neighborhood-property-jump a:focus-visible { background: #d8f4e6; }
    .neighborhood-property-status { font-size: .88rem; line-height: 1.5; color: #64748b; margin-bottom: 20px; }
    .neighborhood-property-sections { display: flex; flex-direction: column; gap: 28px; }
    .neighborhood-property-group { min-width: 0; scroll-margin-top: 18px; }
    .neighborhood-property-group-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; }
    .neighborhood-property-group h3 { font-size: 1.25rem; margin: 0; color: #0f172a; }
    .neighborhood-property-number { color: #64748b; font-size: .83rem; }
    /* Compact, single-line filter toolbar in the neighborhood content column.
       Narrow devices scroll the toolbar horizontally instead of stacking controls. */
    .neighborhood-filters { display: flex; flex-wrap: nowrap; align-items: flex-end; gap: 7px;
      width: 100%; max-width: 100%; min-width: 0; box-sizing: border-box;
      padding: 8px 0 12px; margin: 12px 0 18px;
      overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: thin;
      background: transparent; border: 0; border-bottom: 1px solid #dce9e4; border-radius: 0; }
    .neighborhood-filters label { display: flex; flex-direction: column; gap: 4px;
      flex: 1 1 72px; min-width: 66px; white-space: nowrap;
      font-size: .73rem; font-weight: 600; color: #334155; }
    .neighborhood-filters label:first-child { flex: 1.2 1 94px; min-width: 96px; }
    .neighborhood-filters label:nth-child(2), .neighborhood-filters label:nth-child(3) {
      flex: .65 1 58px; min-width: 57px; }
    .neighborhood-filters label:nth-child(4), .neighborhood-filters label:nth-child(5) {
      flex: .8 1 73px; min-width: 72px; }
    .neighborhood-filters label:nth-child(6) { flex: 1.1 1 99px; min-width: 96px; }
    .neighborhood-filters select, .neighborhood-filters input { box-sizing: border-box; min-width: 0; width: 100%;
      height: 35px; min-height: 35px; border: 1px solid #cbd5e1; border-radius: 7px;
      background: #fff; padding: 6px; font-size: .76rem; color: #0f172a; }
    .neighborhood-filters select:focus-visible, .neighborhood-filters input:focus-visible {
      outline: 2px solid #059669; outline-offset: 2px; }
    .neighborhood-filter-actions { flex: 0 0 auto; display: flex; align-items: flex-end; gap: 5px;
      white-space: nowrap; }
    .neighborhood-filter-actions .btn { min-height: 35px; padding: 6px 9px; font-size: .74rem;
      white-space: nowrap; }
    .neighborhood-load-more { margin: 16px 0 6px; }
    .neighborhood-load-more[hidden] { display: none; }
    .neighborhood-property-cap-note { color: #92400e; font-size: .82rem; }
    @media (max-width: 700px) {
      .neighborhood-filters { padding: 8px 0 12px; gap: 8px; }
      .neighborhood-filters label { flex-grow: 0; }
    }
    .neighborhood-property-grid { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 14px; }
    .neighborhood-property-grid .listing-card { min-width: 0; }
    .neighborhood-property-empty { grid-column: 1/-1; border: 1px dashed #dbe5e7;
      background: #f8fafc; border-radius: 12px; padding: 20px; color: #64748b; font-size: .9rem; }
    @media (max-width: 560px) {
      .neighborhood-property-grid { grid-template-columns: 1fr; }
    }
    .neighborhood-guide-back { margin: 22px 0 0; font-size: .9rem; }
    .neighborhood-guide-back a { color: #047857; text-underline-offset: 3px; }
    @media (max-width: 860px) {
      .neighborhood-guide-content { padding: 26px 22px; }
      .neighborhood-agent-sidebar { float: none; inline-size: auto; margin-inline-start: 0; }
      .neighborhood-agent-card { max-width: none; }
      .neighborhood-agent-actions { flex-direction: row; flex-wrap: wrap; }
      .neighborhood-agent-actions .btn { width: auto; flex: 1 1 180px; }
    }
    @media (max-width: 639px) {
      .neighborhood-guide-hero,.neighborhood-guide-hero.has-photo { min-height: 290px; }
      .neighborhood-guide-hero-inner { padding: 28px 20px; }
      .neighborhood-guide-content { padding: 20px 16px 28px; }
      .neighborhood-gallery-grid { grid-template-columns: 1fr; }
      .neighborhood-gallery-grid img { height: 230px; }
      .neighborhood-agent-card { padding: 20px 16px; }
      .neighborhood-agent-actions { flex-direction: column; }
      .neighborhood-agent-actions .btn { flex: initial; width: 100%; }
    }
  </style>
</head>
<body class="${bodyClass}">
  <div class="wrap">
    ${neighborhood?.preview ? `<aside class="agent-preview-banner" role="status">
      <strong>${text("Private preview — not published")}</strong>
      ${text("This page is visible only to its owner while previewing.")} ${neighborhood.parentUrl ? `${text("Public URL after publication:")} ${escapeHtml(`${neighborhood.parentUrl}/${neighborhood.slug}`)}` : text("A public link will be available when your Agent Page is enabled and this neighborhood is published.")}
    </aside>` : ""}
    ${navigationHtml}
    ${neighborhood ? "" : agentHeaderHtml}

    ${neighborhood ? guideHtml : `<section class="listings-section"${navigationHtml ? ' id="agent-properties" tabindex="-1"' : ""}>
      <div class="browse-wrap" id="browse-wrap">
        <div class="browse-head">
          <div class="listing-type-row">
            <button type="button" class="${listingTypeChipClass("all", initialListingType)}" data-filter="all">${text("All")}</button>
            <button type="button" class="${listingTypeChipClass("sale", initialListingType)}" data-filter="sale">${text("For Sale")}</button>
            <button type="button" class="${listingTypeChipClass("rent", initialListingType)}" data-filter="rent">${text("For Rent")}</button>
            <button type="button" class="${listingTypeChipClass("coming_soon", initialListingType)}" data-filter="coming_soon">${text("Coming Soon")}</button>
          </div>
          <button type="button" class="btn btn-sm btn-outline browse-toggle-btn" id="btn-toggle-filters" aria-expanded="false" aria-controls="browse-panel">
            <span class="toggle-label-desktop">${text("More Filters")}</span>
            <span class="toggle-label-mobile">${text("Filters")}</span>
          </button>
        </div>
        <p class="browse-results-count" id="browse-results-count">${browseResultsSummary}</p>
      </div>
      <div class="browse-panel-backdrop" id="browse-panel-backdrop" aria-hidden="true"></div>
      <div class="browse-panel" id="browse-panel" hidden>
        <p class="browse-panel-title">${text("Filters")}</p>
        <div class="browse-panel-body">
          <div class="browse-panel-location">
            <label>${text("Location")}
              <input type="text" id="filter-location" placeholder="${text("City, state, or ZIP")}" autocomplete="off" />
            </label>
          </div>
          <div class="browse-panel-advanced">
            <label>${text("Min price")} ($)
              <input type="number" id="filter-min-price" min="0" step="1000" placeholder="${text("Any")}" inputmode="numeric" />
            </label>
            <label>${text("Max price")} ($)
              <input type="number" id="filter-max-price" min="0" step="1000" placeholder="${text("Any")}" inputmode="numeric" />
            </label>
            <label>${text("Beds")}
              <select id="filter-beds">
                <option value="">${text("Any")}</option>
                <option value="1">1+</option>
                <option value="2">2+</option>
                <option value="3">3+</option>
                <option value="4">4+</option>
                <option value="5">5+</option>
              </select>
            </label>
            <label>${text("Baths")}
              <select id="filter-baths">
                <option value="">${text("Any")}</option>
                <option value="1">1+</option>
                <option value="2">2+</option>
                <option value="3">3+</option>
                <option value="4">4+</option>
              </select>
            </label>
            <label>${text("Property type")}
              <select id="filter-property-type">
                <option value="">${text("All types")}</option>
                <option value="house">${text("House")}</option>
                <option value="condo">${text("Condo")}</option>
                <option value="townhouse">${text("Townhouse")}</option>
                <option value="multi_family">${text("Multi-family")}</option>
                <option value="land">${text("Land")}</option>
                <option value="other">${text("Other")}</option>
              </select>
            </label>
            <label>${text("Min sq ft")}
              <input type="number" id="filter-min-sqft" min="0" step="100" placeholder="${text("Any")}" inputmode="numeric" />
            </label>
            <label>${text("Sort")}
              <select id="filter-sort">
                <option value="newest">${text("Newest")}</option>
                <option value="price_desc">${text("Price: high to low")}</option>
                <option value="price_asc">${text("Price: low to high")}</option>
              </select>
            </label>
          </div>
        </div>
        <div class="browse-panel-actions">
          <button type="button" class="btn btn-sm btn-outline" id="btn-filters-clear">${text("Clear")}</button>
          <button type="button" class="btn btn-sm btn-primary" id="btn-filters-apply">${text("Apply")}</button>
        </div>
      </div>
      <div class="browse-empty" id="browse-empty" hidden>${text("No listings match your filters.")}</div>
      <div class="listings-grid" id="listings-grid">
        ${showEmptyInventory ? `<div class="empty-listings">${text("No published listings yet.")}</div>` : cards}
      </div>
      <div class="browse-load-more-wrap" id="browse-load-more-wrap" ${data.browseHasMore ? "" : "hidden"}>
        <button type="button" class="btn btn-outline" id="btn-browse-load-more">${text("Load {count} more listings", { count: data.browsePageSize })}</button>
        <p class="browse-remaining-count" id="browse-remaining-count">${browseRemaining > 0 ? text("{count} remaining", { count: browseRemaining }) : ""}</p>
        <a href="#" class="browse-back-to-top" id="browse-back-to-top" hidden>${text("Back to top")}</a>
      </div>
    </section>`}
    <footer class="site-footer">
      <span class="site-footer-brand"><span>${text("Powered by")}</span>${renderWhachatLogoMark()}<span>WhachatCRM</span></span>
    </footer>
  </div>

  <div class="modal-backdrop" id="modal-backdrop" aria-hidden="true">
    <div class="modal" role="dialog" aria-modal="true">
      <h2 id="modal-title">${text("Contact")}</h2>
      <p id="modal-subtitle" class="modal-subtitle" hidden></p>
      <div id="modal-listing-context" class="modal-listing-context" hidden>
        <p class="modal-listing-label">${text("Property")}</p>
        <p class="modal-listing-address" id="modal-listing-address"></p>
        <p class="modal-listing-meta" id="modal-listing-meta"></p>
      </div>
      <form id="lead-form">
        <input type="hidden" name="intent" id="form-intent" value="message" />
        <input type="hidden" name="listingId" id="form-listing-id" value="" />
        <input type="hidden" name="listingUrl" id="form-listing-url" value="" disabled />
        <input type="hidden" name="source" id="form-source" value="" disabled />
        <input type="hidden" name="propertyAddress" id="form-listing-property-address" value="" disabled />
        ${publicAgentContactFieldsHtml(language)}
        <div id="message-field"><label>${text("Message")}<textarea name="message"></textarea></label></div>
        <div id="home-worth-fields" hidden>
          <label>${text("Property address")}<input name="propertyAddress" id="home-worth-property-address" disabled /></label>
          <label>${text("Timeline")}<input name="timeline" placeholder="${text("e.g. 30–60 days")}" /></label>
          <label>${text("Reason for selling")}<textarea name="reasonForSelling"></textarea></label>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="modal-cancel">${text("Cancel")}</button>
          <button type="submit" class="btn btn-primary">${text("Submit")}</button>
        </div>
      </form>
    </div>
  </div>
  ${hideChat
    ? ""
    : `<div class="${chatWidgetClass}" id="chat-widget" aria-hidden="true">
    <div class="chat-widget-scrim" id="chat-widget-scrim" aria-hidden="true"></div>
    <button type="button" class="chat-bubble" id="chat-bubble" aria-label="${text("Let's Chat")}">
      <span class="chat-bubble-label">${text("Let's Chat")}</span>
    </button>
    <div class="chat-panel" id="chat-panel" role="dialog" aria-modal="false" aria-label="${text("Web chat")}">
      <div class="chat-panel-header">
        <span>${text("Chat")}</span>
        <div class="chat-panel-header-actions">
          <button type="button" class="chat-panel-btn" id="chat-minimize" aria-label="${text("Minimize chat")}">−</button>
          <button type="button" class="chat-panel-btn" id="chat-close" aria-label="${text("Close chat")}">×</button>
        </div>
      </div>
      <iframe id="chat-iframe" title="${text("Web chat")}"></iframe>
    </div>
  </div>`}
  <div class="share-url-backdrop" id="share-url-backdrop" aria-hidden="true">
    <div class="share-url-dialog" role="dialog" aria-modal="true" aria-labelledby="share-url-title">
      <h2 id="share-url-title">${text("Copy listing link")}</h2>
      <p>${text("Select the link below and copy it to share this property.")}</p>
      <input type="text" id="share-url-input" dir="ltr" readonly aria-label="${text("Listing share URL")}" />
      <div class="share-url-dialog-actions">
        <button type="button" class="btn btn-outline" id="share-url-close">${text("Close")}</button>
        <button type="button" class="btn btn-primary" id="share-url-copy">${text("Copy link")}</button>
      </div>
    </div>
  </div>
  <div class="toast" id="toast" role="status"></div>

  <script type="application/json" id="page-config">${JSON.stringify({
    slug,
    neighborhood: neighborhood?.slug,
    preview: neighborhood?.preview,
    widgetPublicId: data.widgetPublicId,
    schedulingUrl: data.schedulingUrl,
    widgetEnabled: data.widgetEnabled,
    contactMode,
    chatPrefill: "Hi, I'd like to connect with you about real estate.",
    browseFilterDebug: process.env.NODE_ENV === "development",
    browsePageSize: data.browsePageSize,
    browseTotal: data.browseTotal,
    browseLoaded: data.listings.length,
    browseHasMore: data.browseHasMore,
    embedMode,
    hideChat,
    initialListingType,
  }).replace(/</g, "\\u003c")}</script>
  <script>
    (function () {
      var config = JSON.parse(document.getElementById("page-config").textContent || "{}");
      if (config.preview) return;
      var backdrop = document.getElementById("modal-backdrop");
      var form = document.getElementById("lead-form");
      var toast = document.getElementById("toast");
      var displayNumber = new Intl.NumberFormat(${JSON.stringify(publicRealEstateLocale(language))});
      function formatCopy(template, numbers) {
        return template.replace(/\\{(\\w+)\\}/g, function (token, key) {
          return numbers[key] == null ? token : displayNumber.format(numbers[key]);
        });
      }
      function resultsCopy(loaded, total) {
        return loaded < total
          ? formatCopy(${JSON.stringify(text("Showing {loaded} of {total} listings"))}, { loaded: loaded, total: total })
          : total === 1 ? ${JSON.stringify(text("1 listing found"))}
          : formatCopy(${JSON.stringify(text("{total} listings found"))}, { total: total });
      }

      function showToast(msg) {
        toast.textContent = msg;
        toast.classList.add("show");
        setTimeout(function () { toast.classList.remove("show"); }, 2600);
      }
      function initNeighborhoodBrowse() {
        var filterForm = document.getElementById("neighborhood-filters");
        if (!filterForm || !config.neighborhood) return;
        var sequence = 0;
        var pageSize = 9;
        function formValue(name) {
          var control = filterForm.elements.namedItem(name);
          return control ? String(control.value || "").trim() : "";
        }
        function buildNeighborhoodParams(kind, offset) {
          var params = new URLSearchParams();
          params.set("listingType", kind);
          params.set("offset", String(offset));
          params.set("limit", String(pageSize));
          ["propertyType", "minBeds", "minBaths", "minPrice", "maxPrice", "sort"].forEach(function (name) {
            var value = formValue(name);
            if (value) params.set(name, value);
          });
          return params;
        }
        function groupFor(kind) {
          return document.getElementById("homes-" + kind);
        }
        function setBusy(kind, busy) {
          var group = groupFor(kind);
          if (group) group.setAttribute("aria-busy", busy ? "true" : "false");
          var button = document.getElementById("neighborhood-" + kind + "-more");
          if (button) button.disabled = busy;
        }
        function displayGroup(kind, data, append) {
          var group = groupFor(kind);
          var gridEl = document.getElementById("neighborhood-" + kind + "-grid");
          var countEl = document.getElementById("neighborhood-" + kind + "-count");
          var button = document.getElementById("neighborhood-" + kind + "-more");
          if (!group || !gridEl) return;
          if (data.boundaryStatus !== "verified" && data.boundaryStatus !== "custom") {
            gridEl.innerHTML = "";
            var msg = document.createElement("div");
            msg.className = "neighborhood-property-empty";
            msg.textContent = ${JSON.stringify(text("Neighborhood area boundaries are temporarily unavailable. Contact the agent for current options."))};
            gridEl.appendChild(msg);
            group.dataset.loaded = "0";
            group.dataset.total = "0";
            if (countEl) countEl.textContent = ${JSON.stringify(text("Listings unavailable"))};
            if (button) button.hidden = true;
            return;
          }
          if (append) {
            var oldEmpty = gridEl.querySelector(".neighborhood-property-empty");
            if (oldEmpty) oldEmpty.remove();
            if (data.html) gridEl.insertAdjacentHTML("beforeend", data.html);
          } else {
            gridEl.innerHTML = data.html || "";
          }
          var loaded = (append ? Number(group.dataset.loaded || 0) : 0) + (data.listings || []).length;
          var total = Number(data.total || 0);
          group.dataset.loaded = String(loaded);
          group.dataset.total = String(total);
          if (!loaded) {
            var empty = document.createElement("div");
            empty.className = "neighborhood-property-empty";
            empty.textContent = kind === "rent"
              ? ${JSON.stringify(text("No verified rental homes match these filters. Ask the agent for other options."))}
              : ${JSON.stringify(text("No verified for-sale homes match these filters. Ask the agent for other options."))};
            gridEl.appendChild(empty);
          }
          if (countEl) {
            countEl.textContent = data.candidateLimitReached
              ? formatCopy(${JSON.stringify(text("Showing {loaded} of at least {total} scanned matches"))}, { loaded: loaded, total: total })
              : total === 0 ? ${JSON.stringify(text("0 listings"))} : resultsCopy(loaded, total);
          }
          if (button) button.hidden = !data.hasMore || data.candidateLimitReached && loaded >= total;
          var notice = document.querySelector(".neighborhood-property-status");
          if (notice && data.hasOlderMatchingInventory) {
            notice.textContent = ${JSON.stringify(text("Older MLS inventory is excluded until the feed is refreshed. Ask the agent for current options."))};
          }
        }
        function request(kind, append) {
          var group = groupFor(kind);
          var offset = append && group ? Number(group.dataset.loaded || 0) : 0;
          var url = "/api/public/agents/" + encodeURIComponent(config.slug)
            + "/neighborhoods/" + encodeURIComponent(config.neighborhood) + "/listings?"
            + buildNeighborhoodParams(kind, offset).toString();
          return fetch(url).then(function (response) {
            return response.json().then(function (body) {
              if (!response.ok) throw new Error(body.error || "Could not load neighborhood homes");
              return { kind: kind, data: body, append: append };
            });
          });
        }
        function run(appendKind) {
          var min = formValue("minPrice");
          var max = formValue("maxPrice");
          if (min && max && Number(min) > Number(max)) {
            showToast(${JSON.stringify(text("Minimum price must not exceed maximum price"))});
            return;
          }
          var seq = ++sequence;
          var categories = appendKind ? [appendKind] : ["sale", "rent"];
          // A newer filter request invalidates the older one. Clear both old busy states first.
          ["sale", "rent"].forEach(function (kind) { setBusy(kind, false); });
          categories.forEach(function (kind) { setBusy(kind, true); });
          Promise.all(categories.map(function (kind) { return request(kind, Boolean(appendKind)); }))
            .then(function (results) {
              if (seq !== sequence) return;
              results.forEach(function (result) {
                displayGroup(result.kind, result.data, result.append);
              });
            })
            .catch(function (error) {
              if (seq === sequence) showToast(${language === "en" ? "error.message || " : ""}${JSON.stringify(text("Neighborhood listings unavailable"))});
            })
            .finally(function () {
              if (seq === sequence) categories.forEach(function (kind) { setBusy(kind, false); });
            });
        }
        filterForm.addEventListener("submit", function (event) {
          event.preventDefault();
          run(null);
        });
        var reset = document.getElementById("neighborhood-filters-reset");
        if (reset) reset.addEventListener("click", function () {
          filterForm.reset();
          run(null);
        });
        ["sale", "rent"].forEach(function (kind) {
          var button = document.getElementById("neighborhood-" + kind + "-more");
          if (button) button.addEventListener("click", function () { run(kind); });
        });
      }
      initNeighborhoodBrowse();

      function track(event, listingId) {
        fetch("/api/public/agents/" + encodeURIComponent(config.slug) + "/analytics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ event: event, listingId: listingId || undefined }),
        }).catch(function () {});
      }
      var listingContextEl = document.getElementById("modal-listing-context");
      var listingAddressEl = document.getElementById("modal-listing-address");
      var listingMetaEl = document.getElementById("modal-listing-meta");
      var listingUrlField = document.getElementById("form-listing-url");
      var sourceField = document.getElementById("form-source");
      var listingPropertyAddressField = document.getElementById("form-listing-property-address");
      var homeWorthPropertyAddressField = document.getElementById("home-worth-property-address");
      var messageTextarea = form.querySelector('textarea[name="message"]');
      var LISTING_LEAD_SOURCE = config.embedMode
        ? "Embedded Agent Page listing card"
        : "Agent Page listing card";
      var CHAT_WIDGET_SOURCE = config.embedMode ? "agent_page_embed" : "agent_page";

      function findListingCard(listingId) {
        if (!listingId) return null;
        var listingsGrid = document.getElementById("listings-grid");
        if (!listingsGrid) return null;
        return listingsGrid.querySelector('.listing-card[data-id="' + listingId + '"]');
      }

      function listingContextFromCard(card) {
        if (!card) return null;
        return {
          address: card.getAttribute("data-full-address") || "",
          meta: card.getAttribute("data-meta-summary") || "",
          shareUrl: card.getAttribute("data-share-url") || "",
        };
      }

      function setNamedFieldEnabled(field, enabled) {
        if (!field) return;
        field.disabled = !enabled;
        if (!enabled) field.value = "";
      }

      function applyListingLeadFields(ctx) {
        if (!ctx) return;
        if (listingPropertyAddressField) listingPropertyAddressField.value = ctx.address;
        if (listingUrlField) listingUrlField.value = ctx.shareUrl;
        if (sourceField) sourceField.value = LISTING_LEAD_SOURCE;
      }

      function clearListingLeadFields() {
        setNamedFieldEnabled(listingPropertyAddressField, false);
        setNamedFieldEnabled(listingUrlField, false);
        setNamedFieldEnabled(sourceField, false);
      }

      function openModal(intent, listingId) {
        document.getElementById("form-intent").value = intent;
        document.getElementById("form-listing-id").value = listingId || "";
        var title = { message: ${JSON.stringify(text("Message Me"))}, ask_about: ${JSON.stringify(text("Ask About This Listing"))}, schedule_showing: ${JSON.stringify(text("Schedule Showing"))}, home_worth: ${JSON.stringify(text("Thinking of Selling?"))} };
        document.getElementById("modal-title").textContent = title[intent] || ${JSON.stringify(text("Contact"))};
        var subtitleEl = document.getElementById("modal-subtitle");
        if (subtitleEl) {
          if (intent === "home_worth") {
            subtitleEl.textContent = ${JSON.stringify(text("Get a free home valuation and personalized selling strategy."))};
            subtitleEl.hidden = false;
          } else {
            subtitleEl.textContent = "";
            subtitleEl.hidden = true;
          }
        }
        document.getElementById("message-field").hidden = intent === "home_worth";
        document.getElementById("home-worth-fields").hidden = intent !== "home_worth";

        clearListingLeadFields();
        setNamedFieldEnabled(homeWorthPropertyAddressField, intent === "home_worth");

        var card = listingId ? findListingCard(listingId) : null;
        var ctx = listingContextFromCard(card);
        var showListingContext = !!ctx && (intent === "ask_about" || intent === "schedule_showing");

        if (listingContextEl) listingContextEl.hidden = !showListingContext;
        if (showListingContext) {
          if (listingAddressEl) listingAddressEl.textContent = ctx.address;
          if (listingMetaEl) {
            listingMetaEl.textContent = ctx.meta;
            listingMetaEl.hidden = !ctx.meta;
          }
          setNamedFieldEnabled(listingPropertyAddressField, true);
          setNamedFieldEnabled(listingUrlField, true);
          setNamedFieldEnabled(sourceField, true);
          applyListingLeadFields(ctx);
          if (messageTextarea) {
            if (intent === "ask_about") {
              messageTextarea.value = "Hi, I'm interested in " + ctx.address + ".";
            } else if (intent === "schedule_showing") {
              messageTextarea.value = "Hi, I'd like to schedule a showing for " + ctx.address + ".";
            }
          }
        } else if (messageTextarea && intent !== "home_worth") {
          messageTextarea.value = "";
        }

        backdrop.classList.add("open");
        backdrop.setAttribute("aria-hidden", "false");
      }
      function closeModal() {
        backdrop.classList.remove("open");
        backdrop.setAttribute("aria-hidden", "true");
        form.reset();
        if (listingContextEl) listingContextEl.hidden = true;
        var subtitleEl = document.getElementById("modal-subtitle");
        if (subtitleEl) {
          subtitleEl.textContent = "";
          subtitleEl.hidden = true;
        }
        clearListingLeadFields();
        setNamedFieldEnabled(homeWorthPropertyAddressField, false);
      }
      document.getElementById("modal-cancel").addEventListener("click", closeModal);
      backdrop.addEventListener("click", function (e) { if (e.target === backdrop) closeModal(); });

      var chatWidget = document.getElementById("chat-widget");
      var chatIframe = document.getElementById("chat-iframe");
      var chatScrim = document.getElementById("chat-widget-scrim");
      var chatBubble = document.getElementById("chat-bubble");

      function ensureChatIframeSrc() {
        if (!chatIframe || !config.widgetPublicId) return false;
        var current = chatIframe.getAttribute("src") || "";
        if (!current || current === "about:blank") {
          var prefill = encodeURIComponent(config.chatPrefill || "");
          var parentUrl = encodeURIComponent(window.location.href);
          chatIframe.src = "/widget-frame/" + encodeURIComponent(config.widgetPublicId)
            + "?prefill=" + prefill + "&parentUrl=" + parentUrl + "&source=" + CHAT_WIDGET_SOURCE;
        }
        return true;
      }

      function openChatWidget() {
        if (config.hideChat) {
          openModal("message");
          return;
        }
        if (!chatWidget || !chatIframe || !config.widgetPublicId) {
          openModal("message");
          return;
        }
        if (!ensureChatIframeSrc()) {
          openModal("message");
          return;
        }
        chatWidget.classList.add("open");
        chatWidget.classList.remove("minimized");
        chatWidget.setAttribute("aria-hidden", "false");
      }

      function minimizeChatWidget() {
        if (!chatWidget) return;
        chatWidget.classList.add("open", "minimized");
      }

      function closeChatWidget() {
        if (!chatWidget || !chatIframe) return;
        chatWidget.classList.remove("open", "minimized");
        chatWidget.setAttribute("aria-hidden", "true");
        chatIframe.src = "about:blank";
      }

      var chatMinimize = document.getElementById("chat-minimize");
      if (chatMinimize) chatMinimize.addEventListener("click", minimizeChatWidget);
      var chatClose = document.getElementById("chat-close");
      if (chatClose) chatClose.addEventListener("click", closeChatWidget);
      if (chatBubble) chatBubble.addEventListener("click", openChatWidget);
      if (chatScrim) {
        chatScrim.addEventListener("click", function () {
          if (window.matchMedia("(max-width: 639px)").matches) minimizeChatWidget();
        });
      }

      var btnMessage = document.getElementById("btn-message");
      if (btnMessage && config.contactMode !== "phone") btnMessage.addEventListener("click", function () {
        if (config.contactMode === "chat") openChatWidget();
        else openModal("message");
      });

      ${navigationHtml ? agentPageNavigationScript : ""}

      var scheduleHeader = document.getElementById("btn-schedule-header");
      if (scheduleHeader && scheduleHeader.tagName === "BUTTON") {
        scheduleHeader.addEventListener("click", function () {
          track("schedule_showing");
          if (config.schedulingUrl && !config.neighborhood) window.open(config.schedulingUrl, "_blank", "noopener");
          else openModal("schedule_showing");
        });
      } else if (scheduleHeader) {
        scheduleHeader.addEventListener("click", function () { track("schedule_showing"); });
      }

      var homeWorth = document.getElementById("btn-home-worth");
      if (homeWorth) homeWorth.addEventListener("click", function () { track("home_value"); openModal("home_worth"); });

      var listingType = config.initialListingType || "all";
      var grid = document.getElementById("listings-grid");
      var emptyMsg = document.getElementById("browse-empty");
      var filterPanel = document.getElementById("browse-panel");
      var filterBackdrop = document.getElementById("browse-panel-backdrop");
      var toggleFiltersBtn = document.getElementById("btn-toggle-filters");

      function isMobileFilters() {
        return window.matchMedia("(max-width: 639px)").matches;
      }

      function openFilterPanel() {
        if (filterPanel) filterPanel.hidden = false;
        if (toggleFiltersBtn) toggleFiltersBtn.setAttribute("aria-expanded", "true");
        if (filterBackdrop && isMobileFilters()) filterBackdrop.classList.add("open");
      }

      function closeFilterPanel() {
        if (filterPanel) filterPanel.hidden = true;
        if (toggleFiltersBtn) toggleFiltersBtn.setAttribute("aria-expanded", "false");
        if (filterBackdrop) filterBackdrop.classList.remove("open");
      }

      function toggleFilterPanel() {
        if (!filterPanel) return;
        if (filterPanel.hidden) openFilterPanel();
        else closeFilterPanel();
      }

      if (toggleFiltersBtn) toggleFiltersBtn.addEventListener("click", toggleFilterPanel);
      if (filterBackdrop) filterBackdrop.addEventListener("click", closeFilterPanel);

      var applyFiltersBtn = document.getElementById("btn-filters-apply");
      if (applyFiltersBtn) {
        applyFiltersBtn.addEventListener("click", function () {
          applyBrowseFilters();
          closeFilterPanel();
        });
      }

      var clearFiltersBtn = document.getElementById("btn-filters-clear");
      if (clearFiltersBtn) {
        clearFiltersBtn.addEventListener("click", function () {
          var locationEl = document.getElementById("filter-location");
          if (locationEl) locationEl.value = "";
          ["filter-min-price", "filter-max-price", "filter-min-sqft"].forEach(function (id) {
            var el = document.getElementById(id);
            if (el) el.value = "";
          });
          ["filter-beds", "filter-baths", "filter-property-type", "filter-sort"].forEach(function (id) {
            var el = document.getElementById(id);
            if (el) el.value = id === "filter-sort" ? "newest" : "";
          });
          applyBrowseFilters();
        });
      }

      function numVal(id) {
        var el = document.getElementById(id);
        if (!el || !el.value) return null;
        var n = Number(el.value);
        return isFinite(n) ? n : null;
      }

      function textVal(id) {
        var el = document.getElementById(id);
        if (!el) return "";
        return String(el.value || "").trim();
      }

      var browseLoaded = config.browseLoaded || 0;
      var browseTotal = config.browseTotal || 0;
      var browsePageSize = config.browsePageSize || 24;
      var browseLoading = false;

      function setBrowseLoading(loading) {
        browseLoading = loading;
        if (grid) grid.setAttribute("aria-busy", loading ? "true" : "false");
        var loadBtn = document.getElementById("btn-browse-load-more");
        if (loadBtn) loadBtn.disabled = loading;
      }

      function updateBrowseUi() {
        var wrap = document.getElementById("browse-load-more-wrap");
        var countEl = document.getElementById("browse-results-count");
        var loadBtn = document.getElementById("btn-browse-load-more");
        var remainingEl = document.getElementById("browse-remaining-count");
        var hasMore = browseLoaded < browseTotal;
        if (wrap) wrap.hidden = !hasMore || browseTotal === 0;
        if (countEl) {
          countEl.textContent = browseTotal > 0
            ? resultsCopy(browseLoaded, browseTotal)
            : "";
        }
        if (loadBtn && hasMore) {
          loadBtn.textContent = formatCopy(${JSON.stringify(text("Load {count} more listings"))}, { count: browsePageSize });
        }
        if (remainingEl) {
          remainingEl.textContent = hasMore ? formatCopy(${JSON.stringify(text("{count} remaining"))}, { count: browseTotal - browseLoaded }) : "";
        }
        updateBackToTopVisibility();
        if (emptyMsg) emptyMsg.hidden = browseTotal !== 0;
      }

      function updateBackToTopVisibility() {
        var backToTop = document.getElementById("browse-back-to-top");
        if (!backToTop) return;
        var show = browseLoaded > browsePageSize || window.scrollY > 400;
        backToTop.hidden = !show;
      }

      window.addEventListener("scroll", updateBackToTopVisibility, { passive: true });

      var backToTopEl = document.getElementById("browse-back-to-top");
      if (backToTopEl) {
        backToTopEl.addEventListener("click", function (e) {
          e.preventDefault();
          window.scrollTo({ top: 0, behavior: "smooth" });
        });
      }

      function buildBrowseQueryParams(offset) {
        var params = new URLSearchParams();
        params.set("listingType", listingType);
        params.set("offset", String(offset));
        params.set("limit", String(browsePageSize));
        var location = textVal("filter-location");
        if (location) params.set("location", location);
        var minPrice = numVal("filter-min-price");
        if (minPrice != null) params.set("minPrice", String(minPrice));
        var maxPrice = numVal("filter-max-price");
        if (maxPrice != null) params.set("maxPrice", String(maxPrice));
        var minBeds = numVal("filter-beds");
        if (minBeds != null) params.set("minBeds", String(minBeds));
        var minBaths = numVal("filter-baths");
        if (minBaths != null) params.set("minBaths", String(minBaths));
        var minSqft = numVal("filter-min-sqft");
        if (minSqft != null) params.set("minSqft", String(minSqft));
        var propTypeEl = document.getElementById("filter-property-type");
        if (propTypeEl && propTypeEl.value) params.set("propertyType", propTypeEl.value);
        var sortEl = document.getElementById("filter-sort");
        if (sortEl && sortEl.value) params.set("sort", sortEl.value);
        if (config.embedMode) params.set("embed", "1");
        return params;
      }

      function fetchBrowseListings(append) {
        if (!grid || browseLoading) return Promise.resolve();
        setBrowseLoading(true);
        var offset = append ? browseLoaded : 0;
        var url = "/api/public/agents/" + encodeURIComponent(config.slug) + "/listings?"
          + buildBrowseQueryParams(offset).toString();
        return fetch(url)
          .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
          .then(function (res) {
            if (!res.ok) throw new Error(res.j.error || ${JSON.stringify(text("Failed to load listings"))});
            if (append) {
              if (res.j.html) grid.insertAdjacentHTML("beforeend", res.j.html);
            } else {
              grid.innerHTML = res.j.html || "";
            }
            browseLoaded = offset + (res.j.listings ? res.j.listings.length : 0);
            browseTotal = res.j.total || 0;
            updateBrowseUi();
            if (config.browseFilterDebug) {
              console.log("[Agent Page browse]", { browseLoaded: browseLoaded, browseTotal: browseTotal, append: append });
            }
          })
          .catch(function (err) { showToast(${language === "en" ? "err.message || " : ""}${JSON.stringify(text("Failed to load listings"))}); })
          .finally(function () { setBrowseLoading(false); });
      }

      function applyBrowseFilters() {
        fetchBrowseListings(false);
      }

      var loadMoreBtn = document.getElementById("btn-browse-load-more");
      if (loadMoreBtn) {
        loadMoreBtn.addEventListener("click", function () { fetchBrowseListings(true); });
      }

      updateBrowseUi();

      document.querySelectorAll(".chip[data-filter]").forEach(function (chip) {
        chip.addEventListener("click", function () {
          document.querySelectorAll(".chip[data-filter]").forEach(function (c) { c.classList.remove("active"); });
          chip.classList.add("active");
          listingType = chip.getAttribute("data-filter") || "all";
          applyBrowseFilters();
        });
      });

      var advancedFilterIds = [
        "filter-location",
        "filter-min-price",
        "filter-max-price",
        "filter-beds",
        "filter-baths",
        "filter-min-sqft",
        "filter-property-type",
        "filter-sort",
      ];
      advancedFilterIds.forEach(function (id) {
        var el = document.getElementById(id);
        if (!el) return;
        el.addEventListener("change", function () {
          if (!isMobileFilters() || !filterPanel || filterPanel.hidden) applyBrowseFilters();
        });
        el.addEventListener("input", function () {
          if (!isMobileFilters()) applyBrowseFilters();
        });
      });

      function resolveShareTitle(triggerEl) {
        var card = triggerEl && triggerEl.closest ? triggerEl.closest(".listing-card") : null;
        if (!card) return "Property listing";
        var title = String(card.getAttribute("data-full-address") || "").trim();
        if (title) return title;
        return "Property listing";
      }

      function resolveShareUrl(url, triggerEl) {
        var resolved = String(url || "").trim();
        if (resolved) return resolved;
        var card = triggerEl && triggerEl.closest ? triggerEl.closest(".listing-card") : null;
        if (card) return String(card.getAttribute("data-share-url") || "").trim();
        return "";
      }

      function execCopyFallback(text) {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, text.length);
        var ok = false;
        try { ok = document.execCommand("copy"); } catch (err) { ok = false; }
        document.body.removeChild(ta);
        return ok;
      }

      var shareUrlBackdrop = document.getElementById("share-url-backdrop");
      var shareUrlInput = document.getElementById("share-url-input");
      var shareUrlCopyBtn = document.getElementById("share-url-copy");
      var shareUrlCloseBtn = document.getElementById("share-url-close");

      function openShareUrlPrompt(url) {
        if (!shareUrlBackdrop || !shareUrlInput) {
          showToast(${JSON.stringify(text("Could not copy link"))});
          return;
        }
        shareUrlInput.value = url;
        shareUrlBackdrop.classList.add("open");
        shareUrlBackdrop.setAttribute("aria-hidden", "false");
        try {
          shareUrlInput.focus({ preventScroll: true });
        } catch (err) {
          shareUrlInput.focus();
        }
        shareUrlInput.select();
      }

      function closeShareUrlPrompt() {
        if (!shareUrlBackdrop) return;
        shareUrlBackdrop.classList.remove("open");
        shareUrlBackdrop.setAttribute("aria-hidden", "true");
      }

      if (shareUrlCloseBtn) shareUrlCloseBtn.addEventListener("click", closeShareUrlPrompt);
      if (shareUrlBackdrop) {
        shareUrlBackdrop.addEventListener("click", function (e) {
          if (e.target === shareUrlBackdrop) closeShareUrlPrompt();
        });
      }
      if (shareUrlCopyBtn) {
        shareUrlCopyBtn.addEventListener("click", function () {
          var url = shareUrlInput ? shareUrlInput.value : "";
          if (!url) return;
          copyListingUrl(url, null).then(function (copied) {
            if (copied) closeShareUrlPrompt();
          });
        });
      }

      function copyListingUrl(url, triggerEl) {
        var resolved = resolveShareUrl(url, triggerEl);
        if (!resolved) {
          showToast(${JSON.stringify(text("No link to share"))});
          return Promise.resolve(false);
        }
        function onCopied() {
          showToast(${JSON.stringify(text("Link copied"))});
          return true;
        }
        function tryExecCopy() {
          if (execCopyFallback(resolved)) return Promise.resolve(onCopied());
          openShareUrlPrompt(resolved);
          return Promise.resolve(false);
        }
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          return navigator.clipboard.writeText(resolved).then(onCopied).catch(function () {
            return tryExecCopy();
          });
        }
        return tryExecCopy();
      }

      function shareListing(url, triggerEl) {
        var resolved = resolveShareUrl(url, triggerEl);
        if (!resolved) {
          showToast(${JSON.stringify(text("No link to share"))});
          return;
        }
        var title = resolveShareTitle(triggerEl);
        if (navigator.share && typeof navigator.share === "function") {
          navigator.share({ url: resolved, title: title }).then(function () {
            showToast(${JSON.stringify(text("Shared"))});
          }).catch(function (err) {
            if (err && err.name === "AbortError") return;
            copyListingUrl(resolved, triggerEl);
          });
          return;
        }
        copyListingUrl(resolved, triggerEl);
      }

      var listingsGrid = document.getElementById("listings-grid");
      if (listingsGrid) listingsGrid.addEventListener("click", function (e) {
        var t = e.target.closest("[data-action]");
        if (!t) return;
        var action = t.getAttribute("data-action");
        var listingId = t.getAttribute("data-listing-id");
        if (action === "share") {
          e.preventDefault();
          e.stopPropagation();
          shareListing(t.getAttribute("data-share-url"), t);
          return;
        }
        if (action === "listing_view") track("listing_view", listingId);
        if (action === "ask_about") { track("ask_about", listingId); openModal("ask_about", listingId); e.preventDefault(); }
        if (action === "schedule") {
          track("schedule_showing", listingId);
          openModal("schedule_showing", listingId);
          e.preventDefault();
        }
      });

      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var fd = new FormData(form);
        if (!String(fd.get("email") || "").trim() && !String(fd.get("phone") || "").trim()) {
          showToast(${JSON.stringify(text("Enter an email address or phone number."))});
          return;
        }
        var body = {
          intent: fd.get("intent"),
          name: fd.get("name"),
          email: fd.get("email") || undefined,
          phone: fd.get("phone") || undefined,
          message: fd.get("message") || undefined,
          listingId: fd.get("listingId") || undefined,
          propertyAddress: fd.get("propertyAddress") || undefined,
          listingUrl: fd.get("listingUrl") || undefined,
          source: fd.get("source") || undefined,
          timeline: fd.get("timeline") || undefined,
          reasonForSelling: fd.get("reasonForSelling") || undefined,
          embed: config.embedMode === true,
          neighborhood: config.neighborhood,
        };
        fetch("/api/public/agents/" + encodeURIComponent(config.slug) + "/leads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
          .then(function (res) {
            if (!res.ok) {
              if (res.j.field === "phone") {
                form.elements.phone.focus();
                throw new Error(${JSON.stringify(text("Enter a valid phone number."))});
              }
              throw new Error(${language === "en" ? "res.j.error || " : ""}${JSON.stringify(text("Submit failed"))});
            }
            var bookingLink = document.getElementById("neighborhood-booking-link");
            if (body.intent === "schedule_showing" && bookingLink) bookingLink.style.removeProperty("display");
            closeModal();
            showToast(${JSON.stringify(text("Thanks — we'll be in touch soon."))});
          })
          .catch(function (err) { showToast(err.message || ${JSON.stringify(text("Submit failed"))}); });
      });
    })();
  </script>
  ${neighborhoodMap ? `<script>${publicNeighborhoodMapScript}</script>` : ""}
</body>
</html>`;
}
