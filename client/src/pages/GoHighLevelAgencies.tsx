import { useMarketingUrlLocale } from "@/lib/marketingLocaleRouting";
import { GHL_AGENCIES_LOCALES } from "@shared/goHighLevelAgenciesLocales";
import { getCanonicalUrl, getHreflangLinks, localizedInternalHref, marketingDirForLocale } from "@shared/localeRoutes";
import { Link } from "wouter";
import { motion } from "framer-motion";
import { Helmet } from "react-helmet";
import {
  ArrowRight,
  Bot,
  Building2,
  Check,
  Handshake,
  Inbox,
  Layers,
  MessageSquare,
  Package,
  Quote,
  Sparkles,
  Store,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { SiteFooter } from "@/components/SiteFooter";
import { MarketingBreadcrumbs, SEO_BREADCRUMBS } from "@/components/marketing/MarketingBreadcrumbs";
import { MarketingScreenshot } from "@/components/marketing/MarketingScreenshot";
import { MARKETING_URL } from "@/lib/marketingUrl";
import { S } from "@shared/marketingScreenshots";
import {
  GHL_AGENCIES_META,
  GHL_AGENCIES_SLUG,
  GHL_AGENCY_USE_CASES,
  GHL_AGENCY_USE_CASES_SECTION_ID,
  GHL_EXTEND_NOT_REPLACE,
  GHL_FAQ_ITEMS,
  GHL_HERO,
  GHL_PAGE_CTAS,
  GHL_PARTNER_NOTE,
  GHL_WHY_AGENCIES,
  GHL_WHY_MORE_THAN_CRM,
} from "@/content/goHighLevelAgenciesContent";
import { WHACHAT_ORGANIZATION_SAME_AS } from "@shared/whachatSocialProfiles";

const PAGE_PATH = `/${GHL_AGENCIES_SLUG}`;

const WHY_AGENCY_ICONS = [TrendingUp, Users, Wallet, Layers] as const;
const USE_CASE_ICONS = [Package, MessageSquare, Store, Inbox] as const;

const fadeUp = {
  initial: { opacity: 0, y: 16 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-40px" },
  transition: { duration: 0.45, ease: "easeOut" },
};

const organizationSchema = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": `${MARKETING_URL}/#organization`,
  name: "WhachatCRM",
  alternateName: "Whachat CRM",
  url: MARKETING_URL,
  logo: { "@type": "ImageObject", url: `${MARKETING_URL}/logo.png` },
  description:
    "WhachatCRM is a CRM-first WhatsApp sales platform that helps small and medium businesses manage leads, conversations, follow-ups, and deals without per-message fees.",
  foundingDate: "2025",
  sameAs: [...WHACHAT_ORGANIZATION_SAME_AS],
};

function scrollToAgencyUseCases() {
  document.getElementById(GHL_AGENCY_USE_CASES_SECTION_ID)?.scrollIntoView({ behavior: "smooth" });
}

export function GoHighLevelAgencies() {
  const locale = useMarketingUrlLocale();
  const copy = locale === "en" ? undefined : GHL_AGENCIES_LOCALES[locale];
  const canonical = getCanonicalUrl(PAGE_PATH, locale, MARKETING_URL)!;
  const href = (path: string) => localizedInternalHref(path, locale);
  const meta = copy?.meta ?? GHL_AGENCIES_META;
  const hero = copy?.hero ?? GHL_HERO;
  const whyMore = copy?.whyMore ?? GHL_WHY_MORE_THAN_CRM;
  const whyAgencies = copy?.whyAgencies ?? GHL_WHY_AGENCIES;
  const useCases = copy?.useCases ?? GHL_AGENCY_USE_CASES;
  const extend = copy?.extend ?? GHL_EXTEND_NOT_REPLACE;
  const ctas = copy?.ctas ?? GHL_PAGE_CTAS;
  const partner = copy?.partner ?? GHL_PARTNER_NOTE;

  const webPageSchema = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: meta.title,
    description: meta.description,
    url: canonical,
    isPartOf: { "@id": `${MARKETING_URL}/#website` },
    about: { "@type": "Thing", name: "GoHighLevel agency services" },
  };

  const faqSchema =
    GHL_FAQ_ITEMS.length > 0
      ? {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: GHL_FAQ_ITEMS.map((item) => ({
            "@type": "Question",
            name: item.question,
            acceptedAnswer: { "@type": "Answer", text: item.answer },
          })),
        }
      : null;

  return (
    <div dir={marketingDirForLocale(locale)} className="min-h-screen bg-white">
      <Helmet>
        <title>{meta.title}</title>
        <meta name="description" content={meta.description} />
        <meta name="keywords" content={meta.keywords} />
        <link rel="canonical" href={canonical} />
        {getHreflangLinks(PAGE_PATH, MARKETING_URL).map(({ hreflang, href }) => (
          <link key={hreflang} rel="alternate" hrefLang={hreflang} href={href} />
        ))}
        <meta property="og:title" content={meta.title} />
        <meta property="og:description" content={meta.description} />
        <meta property="og:url" content={canonical} />
        <meta property="og:type" content="website" />
        <meta property="og:image" content={`${MARKETING_URL}/og/og-whachatcrm.png?v=5`} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={meta.title} />
        <meta name="twitter:description" content={meta.description} />
        <meta name="twitter:image" content={`${MARKETING_URL}/og/og-whachatcrm.png?v=5`} />
        <script type="application/ld+json">{JSON.stringify(organizationSchema)}</script>
        <script type="application/ld+json">{JSON.stringify(webPageSchema)}</script>
        {faqSchema ? (
          <script type="application/ld+json">{JSON.stringify(faqSchema)}</script>
        ) : null}
      </Helmet>

      <nav className="mx-auto flex max-w-6xl items-center justify-between p-4 md:px-6 md:py-5">
        <Link href={href("/")}>
          <a className="flex cursor-pointer items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-green">
              <span className="text-lg font-bold text-white">W</span>
            </div>
            <span className="font-display text-xl font-bold text-gray-900">WhachatCRM</span>
          </a>
        </Link>
        <div className="flex items-center gap-2 md:gap-4">
          <Link href={href("/pricing")}>
            <a className="hidden text-sm font-medium text-gray-600 hover:text-gray-900 sm:block">{copy?.navigation.pricing ?? "Pricing"}</a>
          </Link>
          <button
            type="button"
            onClick={scrollToAgencyUseCases}
            className="rounded-full bg-brand-green px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
          >
            {copy?.navigation.solutions ?? "Agency Solutions"}
          </button>
        </div>
      </nav>

      <header className="border-b border-gray-100 bg-gradient-to-b from-emerald-50/60 via-gray-50 to-white px-4 pb-14 pt-6 md:px-6 md:pb-16 md:pt-8">
        <div className="mx-auto max-w-6xl">
          <MarketingBreadcrumbs
            items={copy ? [
              { label: copy.navigation.home, href: href("/") },
              { label: copy.navigation.breadcrumb, href: href(PAGE_PATH) },
            ] : SEO_BREADCRUMBS.page("GoHighLevel Agencies", GHL_AGENCIES_SLUG)}
            className="mb-5"
          />
          <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,0.5fr)_minmax(0,0.5fr)] lg:gap-12 xl:gap-14">
            <motion.div
              className="max-w-xl"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55 }}
            >
              <span className="mb-4 inline-flex w-fit items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-sm font-medium text-brand-green">
                <Building2 className="h-4 w-4" />
                {copy?.navigation.badge ?? "For GoHighLevel Agencies"}
              </span>
              <h1 className="font-display text-balance text-3xl font-bold leading-[1.12] tracking-tight text-gray-900 md:text-4xl lg:text-[2.65rem]">
                {hero.h1}
              </h1>
              <p className="mt-5 text-base leading-relaxed text-gray-700 md:text-lg">{hero.subheading}</p>
              <p className="mt-4 text-base leading-relaxed text-gray-600">{hero.body}</p>
              <ul className="mt-6 space-y-2">
                {hero.trustStatements.map((item) => (
                  <li key={item} className="flex items-center gap-2 text-sm font-medium text-gray-800 md:text-base">
                    <Check className="h-4 w-4 shrink-0 text-brand-green" aria-hidden />
                    {item}
                  </li>
                ))}
              </ul>
            </motion.div>
            <motion.div
              className="flex justify-center lg:justify-end"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1 }}
            >
              <MarketingScreenshot
                {...S.unifiedInbox}
                size="content"
                priority
                caption={copy?.navigation.caption ?? "Add AI messaging and omnichannel inboxes to the services your GoHighLevel agency already sells."}
                alt={copy?.navigation.alt ?? S.unifiedInbox.alt}
                captionAlign="left"
                className="my-0 w-full max-w-[min(100%,680px)]"
              />
            </motion.div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-14 md:px-6 md:py-16">
        <motion.section className="mb-16 md:mb-20" {...fadeUp}>
          <h2 className="font-display mb-6 max-w-3xl text-2xl font-bold text-gray-900 md:text-3xl lg:text-4xl">
            {whyMore.heading}
          </h2>
          <div className="max-w-3xl space-y-4 text-base leading-relaxed text-gray-600 md:text-[1.05rem]">
            {whyMore.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
          <blockquote className="relative mt-10 overflow-hidden rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50/80 via-white to-gray-50 p-8 shadow-sm md:p-10">
            <div
              className="pointer-events-none absolute -right-4 -top-4 h-24 w-24 rounded-full bg-brand-green/5 blur-2xl"
              aria-hidden
            />
            <Quote className="mb-4 h-8 w-8 text-brand-green/70" aria-hidden />
            <p className="font-display text-xl font-semibold leading-snug text-gray-900 md:text-2xl">
              {whyMore.quote.line1}
              <br />
              <span className="text-brand-green">{whyMore.quote.line2}</span>
            </p>
          </blockquote>
        </motion.section>

        <motion.section
          id={GHL_AGENCY_USE_CASES_SECTION_ID}
          className="mb-16 scroll-mt-24 md:mb-20"
          {...fadeUp}
        >
          <div className="mb-10 text-center md:text-start">
            <span className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-gray-600">
              <Sparkles className="h-3.5 w-3.5 text-brand-green" />
              {copy?.navigation.useCases ?? "Agency use cases"}
            </span>
            <h2 className="font-display text-2xl font-bold text-gray-900 md:text-3xl lg:text-4xl">
              {useCases.heading}
            </h2>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            {useCases.cards.map((card, index) => {
              const Icon = USE_CASE_ICONS[index] ?? Layers;
              return (
                <motion.article
                  key={card.title}
                  className="group rounded-2xl border border-gray-100 bg-white p-6 shadow-sm transition-shadow hover:shadow-md md:p-7"
                  initial={{ opacity: 0, y: 12 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.4, delay: index * 0.06 }}
                >
                  <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-100 text-brand-green transition-colors group-hover:bg-brand-green group-hover:text-white">
                    <Icon className="h-5 w-5" aria-hidden />
                  </div>
                  <h3 className="font-display text-lg font-bold text-gray-900">{card.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-gray-600 md:text-base">{card.description}</p>
                </motion.article>
              );
            })}
          </div>
        </motion.section>

        <motion.section className="mb-16 md:mb-20" {...fadeUp}>
          <div className="mb-10 text-center md:text-start">
            <span className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-gray-600">
              <Handshake className="h-3.5 w-3.5 text-brand-green" />
              {copy?.navigation.growth ?? "Agency growth"}
            </span>
            <h2 className="font-display text-2xl font-bold text-gray-900 md:text-3xl lg:text-4xl">
              {whyAgencies.heading}
            </h2>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            {whyAgencies.cards.map((card, index) => {
              const Icon = WHY_AGENCY_ICONS[index] ?? Layers;
              return (
                <motion.article
                  key={card.title}
                  className="group rounded-2xl border border-gray-100 bg-white p-6 shadow-sm transition-shadow hover:shadow-md md:p-7"
                  initial={{ opacity: 0, y: 12 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.4, delay: index * 0.06 }}
                >
                  <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-100 text-brand-green transition-colors group-hover:bg-brand-green group-hover:text-white">
                    <Icon className="h-5 w-5" aria-hidden />
                  </div>
                  <h3 className="font-display text-lg font-bold text-gray-900">{card.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-gray-600 md:text-base">{card.description}</p>
                </motion.article>
              );
            })}
          </div>
        </motion.section>

        <motion.section className="mb-16 md:mb-20" {...fadeUp}>
          <h2 className="font-display mb-5 max-w-3xl text-2xl font-bold text-gray-900 md:text-3xl lg:text-4xl">
            {extend.heading}
          </h2>
          <p className="max-w-3xl text-base leading-relaxed text-gray-600 md:text-[1.05rem]">
            {extend.body}
          </p>
          <ol className="mt-10 space-y-0">
            {extend.flowSteps.map((step, index) => {
              const isLast = index === extend.flowSteps.length - 1;
              return (
                <li key={step} className="relative flex gap-4 pb-8 last:pb-0">
                  {!isLast ? (
                    <span
                      className="absolute start-[1.125rem] top-10 h-[calc(100%-1.5rem)] w-px bg-emerald-200"
                      aria-hidden
                    />
                  ) : null}
                  <span className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-green text-sm font-bold text-white">
                    {index === 2 ? (
                      <Inbox className="h-4 w-4" aria-hidden />
                    ) : index === 3 ? (
                      <Bot className="h-4 w-4" aria-hidden />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <div className="min-w-0 pt-1">
                    <p className="text-base font-medium leading-snug text-gray-900 md:text-lg">{step}</p>
                    {!isLast ? (
                      <p className="mt-1 text-sm text-brand-green/80" aria-hidden>
                        ↓
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </motion.section>

        <motion.section
          className="rounded-2xl border border-gray-100 bg-gradient-to-br from-gray-50 to-white p-8 md:p-10"
          {...fadeUp}
        >
          <h2 className="font-display text-xl font-bold text-gray-900 md:text-2xl">
            {copy?.ctas.heading ?? "Ready to add messaging to your agency stack?"}
          </h2>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-gray-600">
            {copy?.ctas.body ?? "Package WhachatCRM into your GoHighLevel client services—setup, managed inboxes, industry workflows, and AI-assisted conversations your clients use every day."}
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link href="/partner-program">
              <a className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-brand-green px-7 font-semibold text-white hover:bg-emerald-700">
                {ctas.primary}
                <ArrowRight className="h-4 w-4 rtl:rotate-180" />
              </a>
            </Link>
            <button
              type="button"
              onClick={scrollToAgencyUseCases}
              className="inline-flex h-12 items-center justify-center rounded-full border border-gray-300 bg-white px-7 font-semibold text-gray-900 hover:border-gray-400 hover:bg-gray-50"
            >
              {ctas.secondary}
            </button>
          </div>
          <p className="mt-8 max-w-2xl border-t border-gray-200 pt-6 text-sm leading-relaxed text-gray-500">
            {partner}{" "}
            <Link href="/partner-program">
              <a className="font-medium text-brand-green hover:underline">{copy?.navigation.partnerLink ?? "Learn about the Partner Program"}</a>
            </Link>
            .
          </p>
        </motion.section>
      </main>

      <SiteFooter />
    </div>
  );
}
