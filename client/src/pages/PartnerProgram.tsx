import { useMarketingPageHead } from "@/lib/useMarketingPageHead";
import { useTranslation } from "react-i18next";
import { LanguageSelector } from "@/components/LanguageSelector";
import { useState } from "react";
import { Link } from "wouter";
import { Helmet } from "react-helmet";
import {
  ArrowRight,
  Building2,
  Check,
  Handshake,
  Home,
  Loader2,
  Send,
  ShoppingBag,
  Sparkles,
  Users,
} from "lucide-react";
import { SiteFooter } from "@/components/SiteFooter";
import { BookDemoModal } from "@/components/BookDemoModal";
import { MarketingBreadcrumbs } from "@/components/marketing/MarketingBreadcrumbs";
import { MarketingScreenshot } from "@/components/marketing/MarketingScreenshot";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { MARKETING_URL } from "@/lib/marketingUrl";
import { S } from "@shared/marketingScreenshots";
import { PARTNER_PROGRAM_META, PARTNER_TYPES } from "@/content/partnerProgramContent";
import { getPartnerProgramContent } from "@/content/partnerProgramLocales";
import { useMarketingUrlLocale } from "@/lib/marketingLocaleRouting";
import { getCanonicalUrl, getHreflangLinks, localizedInternalHref, marketingDirForLocale } from "@shared/localeRoutes";
import { getRemainingMarketingCopy } from "@shared/remainingMarketingMeta";
import { cn } from "@/lib/utils";

const SHOWCASE_SCREENSHOTS = {
  embeddedSignupMeta: S.embeddedSignupMeta,
  automationTemplateCards: S.automationTemplateCards,
  propertyMatchDetails: S.propertyMatchDetails,
} as const;

const MODEL_ICONS = {
  referral: Users,
  agency: Building2,
  "real-estate": Home,
  shopify: ShoppingBag,
} as const;

const PAGE_PATH = "/partner-program";

function CompactBulletList({
  items,
  className,
}: {
  items: readonly string[];
  className?: string;
}) {
  return (
    <ul className={cn("space-y-1.5", className)}>
      {items.map((item) => (
        <li key={item} className="flex items-start gap-2 text-sm leading-snug text-gray-700">
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-green" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

export function PartnerProgram() {
  const locale = useMarketingUrlLocale();
  useMarketingPageHead();
  const { t } = useTranslation(undefined, { lng: locale });
  const dir = marketingDirForLocale(locale);
  const copy = getPartnerProgramContent(locale);
  const screenshotControls = locale === "he"
    ? { enlargeLabel: "הגדלה", closeEnlargedLabel: "סגירת התמונה המוגדלת", forceLtr: false }
    : locale === "es"
      ? { enlargeLabel: "Ampliar", closeEnlargedLabel: "Cerrar imagen ampliada" }
      : {};

  const meta = getRemainingMarketingCopy(PAGE_PATH, locale) ?? PARTNER_PROGRAM_META;
  const canonical = getCanonicalUrl(PAGE_PATH, locale, MARKETING_URL)!;
  const href = (destination: string) => localizedInternalHref(destination, locale);
  const {
    program, home, clientCountExample, portal, pricing, apply, applyToPartner, bookCall, models, modelsIntro,
    why, whyIntro, how, howIntro, faq, explore, ready, join, inboxCaption,
    copilotTitle, channelsTitle, channelsCaption, emailExample,
  } = copy.chrome;
  const partnerTypeLabels: Record<(typeof PARTNER_TYPES)[number], string> = {
    "Referral Partner": t("portalUi.referralType"),
    "Agency Partner": t("portalUi.agencyType"),
    "Real Estate Partner": t("portalUi.realEstateType"),
    "Shopify / Ecommerce Partner": t("portalUi.commerceType"),
    Other: t("portalUi.otherType"),
  };
  const { toast } = useToast();
  const [showDemoModal, setShowDemoModal] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [website, setWebsite] = useState("");
  const [partnerType, setPartnerType] = useState<string>(PARTNER_TYPES[0]);
  const [clientCount, setClientCount] = useState("");
  const [services, setServices] = useState("");
  const [message, setMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: copy.faqs.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer },
    })),
  };

  const webPageSchema = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: meta.title,
    description: meta.description,
    url: canonical,
  };

  const scrollToApply = () => {
    document.getElementById("apply")?.scrollIntoView({ behavior: "smooth" });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !email || !company || !partnerType) {
      toast({
        title: t("portalUi.missingFields"),
        variant: "destructive",
      });
      return;
    }

    const body = [
      "WhachatCRM Partner Program Application",
      "",
      `Partner type: ${partnerType}`,
      `Company: ${company}`,
      website ? `Website: ${website}` : null,
      clientCount ? `Number of clients: ${clientCount}` : null,
      services ? `Services: ${services}` : null,
      "",
      message || "(No additional message)",
    ]
      .filter(Boolean)
      .join("\n");

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, message: body }),
      });
      if (res.ok) {
        toast({
          title: t("portalUi.applicationSent"),
          description: t("portalUi.applicationNext"),
        });
        setName("");
        setEmail("");
        setCompany("");
        setWebsite("");
        setPartnerType(PARTNER_TYPES[0]);
        setClientCount("");
        setServices("");
        setMessage("");
      } else {
        toast({
          title: t("portalUi.applicationFailed"),
          description: t("portalUi.applicationFallback"),
          variant: "destructive",
        });
      }
    } catch {
      toast({
        title: t("portalUi.applicationFailed"),
        description: t("portalUi.applicationFallback"),
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div dir={dir} lang={locale} className="min-h-screen bg-white">
      <Helmet defer={false}>
        <title>{meta.title}</title>
        <meta name="description" content={meta.description} />
        <link rel="canonical" href={canonical} />
        {getHreflangLinks(PAGE_PATH, MARKETING_URL).map(({ hreflang, href }) => (
          <link key={hreflang} rel="alternate" hrefLang={hreflang} href={href} />
        ))}
        <meta property="og:title" content={meta.title} />
        <meta property="og:description" content={meta.description} />
        <meta property="og:url" content={canonical} />
        <meta property="og:locale" content={{ en: "en_US", es: "es_ES", he: "he_IL" }[locale]} />
        <meta property="og:type" content="website" />
        <meta property="og:image:alt" content={meta.title} />
        <meta property="og:image" content={`${MARKETING_URL}/og/og-whachatcrm.png?v=5`} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={meta.title} />
        <meta name="twitter:description" content={meta.description} />
        <meta name="twitter:image:alt" content={meta.title} />
        <meta name="twitter:image" content={`${MARKETING_URL}/og/og-whachatcrm.png?v=5`} />
        <script type="application/ld+json">{JSON.stringify(faqSchema)}</script>
        <script type="application/ld+json">{JSON.stringify(webPageSchema)}</script>
      </Helmet>

      <nav dir={dir} className="mx-auto flex max-w-6xl items-center justify-between p-4 md:px-6 md:py-5">
        <Link href={href("/")}>
          <a className="flex cursor-pointer items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-green">
              <span className="text-lg font-bold text-white">W</span>
            </div>
            <span className="font-display text-xl font-bold text-gray-900">WhachatCRM</span>
          </a>
        </Link>
        <div className="flex items-center gap-2 md:gap-4">
          <Link href="/partner-portal">
            <a className="hidden text-sm font-medium text-gray-600 hover:text-gray-900 sm:block">
              {portal}
            </a>
          </Link>
          <Link href={href("/pricing")}>
            <a className="hidden text-sm font-medium text-gray-600 hover:text-gray-900 sm:block">{pricing}</a>
          </Link>
          <button
            type="button"
            onClick={scrollToApply}
            className="rounded-full bg-brand-green px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
          >
            {apply}
          </button>
        </div>
        <LanguageSelector variant="compact" navigateOnChange />
      </nav>

      <header className="border-b border-gray-100 bg-gradient-to-b from-gray-50 to-white px-4 pb-12 pt-6 md:px-6 md:pb-14 md:pt-8">
        <div className="mx-auto max-w-6xl">
          <MarketingBreadcrumbs
            items={[
              { label: home, href: href("/") },
              { label: program, href: href(PAGE_PATH) },
            ]}
            className="mb-5"
          />
          <div className="grid items-center gap-8 lg:grid-cols-[minmax(0,0.48fr)_minmax(0,0.52fr)] lg:gap-10 xl:gap-12">
            <div className="flex max-w-xl flex-col">
              <span className="mb-3 inline-flex w-fit items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-sm font-medium text-brand-green">
                <Handshake className="h-4 w-4" />
                {program}
              </span>
              <h1 className="font-display max-w-[22ch] text-balance text-3xl font-bold leading-[1.12] tracking-tight text-gray-900 md:text-4xl lg:text-[2.65rem]">
                {copy.hero.headline}
              </h1>
              <p className="mt-4 max-w-md text-base leading-relaxed text-gray-600 md:text-[1.05rem]">
                {copy.hero.subheadline}
              </p>
              <CompactBulletList items={copy.hero.bullets} className="mt-5" />
              <p className="mt-4 inline-flex w-fit items-center gap-2 rounded-lg bg-white px-3 py-2 text-xs font-medium text-gray-800 ring-1 ring-gray-200 sm:text-sm">
                <Sparkles className="h-3.5 w-3.5 text-brand-green" />
                {copy.benefits[0]}
              </p>
              <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={scrollToApply}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-brand-green px-6 font-semibold text-white hover:bg-emerald-700"
                >
                  {applyToPartner}
                  <ArrowRight className="h-4 w-4 rtl:rotate-180" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowDemoModal(true)}
                  className="inline-flex h-11 items-center justify-center rounded-full border border-gray-300 bg-white px-6 font-semibold text-gray-900 hover:border-gray-400 hover:bg-gray-50"
                >
                  {bookCall}
                </button>
              </div>
            </div>
            <div className="flex items-center justify-center lg:justify-end">
              <MarketingScreenshot
                {...S.unifiedInbox}
                {...screenshotControls}
                size="content"
                priority
                alt={locale === "en" ? S.unifiedInbox.alt : inboxCaption}
                caption={inboxCaption}
                captionAlign={dir === "rtl" ? "center" : "left"}
                className="my-0 w-full max-w-[min(100%,680px)]"
              />
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-12 md:px-6 md:py-14">
        <section className="mb-12 md:mb-14">
          <h2 className="font-display mb-2 text-center text-2xl font-bold text-gray-900 md:text-3xl">
            {models}
          </h2>
          <p className="mb-6 text-center text-sm text-gray-600 sm:whitespace-nowrap md:text-base">
            {modelsIntro}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {copy.models.map((model) => {
              const Icon = MODEL_ICONS[model.id];
              return (
                <div
                  key={model.id}
                  className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm transition-shadow hover:shadow-md md:p-6"
                >
                  <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-brand-green">
                    <Icon className="h-4 w-4" />
                  </div>
                  <h3 className="text-lg font-bold text-gray-900">{model.title}</h3>
                  <p className="mt-1.5 text-sm text-gray-600">{model.audience}</p>
                  <CompactBulletList items={model.benefits} className="mt-3" />
                </div>
              );
            })}
          </div>
        </section>

        <section className="mb-12 md:mb-14">
          <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-10">
            <div>
              <h2 className="font-display mb-2 text-2xl font-bold text-gray-900 md:text-3xl">
                {why}
              </h2>
              <p className="mb-4 max-w-lg text-sm text-gray-600 md:text-base">
                {whyIntro}
              </p>
              <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
                {copy.benefits.map((b) => (
                  <li key={b} className="flex items-start gap-2 text-sm leading-snug text-gray-700">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-green" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex items-center justify-center lg:justify-end">
              <MarketingScreenshot
                {...S.aiCopilot}
                {...screenshotControls}
                title={copilotTitle}
                alt={locale === "en" ? S.aiCopilot.alt : copilotTitle}
                captionAlign={dir === "rtl" ? "center" : "left"}
                className="my-0"
              />
            </div>
          </div>
        </section>

        <section className="mb-12 md:mb-14">
          <h2 className="font-display mb-2 text-center text-2xl font-bold text-gray-900 md:text-3xl">
            {copy.industry.title}
          </h2>
          <p className="mx-auto mb-8 max-w-3xl text-center text-sm text-gray-600 md:text-base">
            {copy.industry.intro}
          </p>
          <div className="space-y-10 md:space-y-12">
            {copy.showcases.map((showcase) => {
              const shot = SHOWCASE_SCREENSHOTS[showcase.screenshotKey];
              return (
                <div
                  key={showcase.id}
                  className="grid items-center gap-6 border-t border-gray-100 pt-10 first:border-t-0 first:pt-0 lg:grid-cols-2 lg:gap-10"
                >
                  <div className={showcase.imageOnLeft ? "lg:order-2" : undefined}>
                    <h3 className="text-lg font-bold text-gray-900 md:text-xl">{showcase.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-gray-600">{showcase.intro}</p>
                    <CompactBulletList items={showcase.bullets} className="mt-3" />
                  </div>
                  <div
                    className={cn(
                      "flex items-center justify-center",
                      showcase.imageOnLeft ? "lg:order-1 lg:justify-start" : "lg:justify-end",
                    )}
                  >
                    <MarketingScreenshot
                      {...shot}
                      {...screenshotControls}
                      title={showcase.screenshotTitle}
                      alt={locale === "en" ? shot.alt : showcase.screenshotTitle}
                      caption={showcase.caption}
                      captionAlign={dir === "rtl" ? "center" : "left"}
                      className="my-0"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="mb-12 md:mb-14">
          <h2 className="font-display mb-2 text-center text-2xl font-bold text-gray-900 md:text-3xl">
            {copy.solutions.title}
          </h2>
          <p className="mx-auto mb-6 max-w-3xl text-center text-sm text-gray-600 md:text-base">
            {copy.solutions.intro}
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {copy.products.map((item) => (
              <Link key={item.href + item.label} href={href(item.href)}>
                <a className="flex items-center justify-between rounded-xl border border-gray-100 bg-gray-50 px-4 py-2.5 text-sm font-medium text-gray-800 transition-colors hover:border-brand-green/30 hover:bg-white hover:text-brand-green">
                  {item.label}
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-40 rtl:rotate-180" />
                </a>
              </Link>
            ))}
          </div>
        </section>

        <section className="mb-12 md:mb-14">
          <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-10">
            <div>
              <h2 className="font-display mb-2 text-2xl font-bold text-gray-900 md:text-3xl">{how}</h2>
              <p className="mb-6 text-sm text-gray-600 md:text-base">
                {howIntro}
              </p>
              <ol className="space-y-4">
                {copy.steps.map((s) => (
                  <li key={s.step} className="flex gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-green text-sm font-bold text-white">
                      {s.step}
                    </span>
                    <div className="pt-0.5">
                      <h3 className="font-semibold text-gray-900">{s.title}</h3>
                      <p className="mt-0.5 text-sm leading-snug text-gray-600">{s.description}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="flex items-center justify-center lg:justify-end">
              <MarketingScreenshot
                {...S.channels}
                {...screenshotControls}
                title={channelsTitle}
                alt={locale === "en" ? S.channels.alt : channelsTitle}
                caption={channelsCaption}
                captionAlign={dir === "rtl" ? "center" : "left"}
                className="my-0"
              />
            </div>
          </div>
        </section>

        <section dir={dir} id="apply" className="mb-12 scroll-mt-24 md:mb-14">
          <div className="max-w-2xl">
            <div className="rounded-2xl border border-gray-100 bg-gray-50 p-6 md:p-8">
              <h2 className="font-display mb-2 text-2xl font-bold text-gray-900">{t("portalUi.apply")}</h2>
              <p className="mb-5 text-sm text-gray-600">
                {t("portalUi.applicationIntro")}{" "}
                <Link href="/partner-portal">
                  <a className="font-medium text-brand-green hover:underline">{t("portalUi.partnerSignIn")}</a>
                </Link>
                .
              </p>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-gray-700">{t("common.name")} *</label>
                    <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("accountSettings.yourName")} />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-gray-700">{t("auth.email")} *</label>
                    <Input
                      type="email"
                      dir="ltr"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={emailExample}
                    />
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-gray-700">{t("accountSettings.company")} *</label>
                    <Input value={company} onChange={(e) => setCompany(e.target.value)} placeholder={t("accountSettings.company")} />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-gray-700">{t("accountSettings.website")}</label>
                    <Input value={website} onChange={(e) => setWebsite(e.target.value)} dir="ltr" placeholder="https://" />
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-gray-700">{t("portalUi.partnerType")} *</label>
                    <select
                      value={partnerType}
                      onChange={(e) => setPartnerType(e.target.value)}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    >
                      {PARTNER_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {partnerTypeLabels[t]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-gray-700">{t("portalUi.clients")}</label>
                    <Input
                      value={clientCount}
                      onChange={(e) => setClientCount(e.target.value)}
                      placeholder={clientCountExample}
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-gray-700">
                    {t("portalUi.services")}
                  </label>
                  <Input
                    value={services}
                    onChange={(e) => setServices(e.target.value)}
                    placeholder={t("portalUi.serviceSample")}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-gray-700">{t("portalUi.message")}</label>
                  <Textarea
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder={t("portalUi.messageHint")}
                    rows={4}
                  />
                </div>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-brand-green px-7 font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  {t("portalUi.submitApplication")}
                </button>
              </form>
            </div>
          </div>
        </section>

        <section id="faq" className="mb-12 md:mb-14">
          <h2 className="font-display mb-5 text-2xl font-bold text-gray-900 md:text-3xl">{faq}</h2>
          <dl className="space-y-3">
            {copy.faqs.map((f) => (
              <div key={f.question} className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm md:p-5">
                <dt className="font-semibold text-gray-900">{f.question}</dt>
                <dd className="mt-1.5 text-sm leading-relaxed text-gray-600">{f.answer}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="rounded-2xl border border-gray-100 bg-gray-50 p-5 md:p-6">
          <h2 className="mb-3 text-lg font-bold text-gray-900">{explore}</h2>
          <div className="flex flex-wrap gap-2">
            {copy.related.map((l) => (
              <Link key={l.href} href={href(l.href)}>
                <a className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-brand-green hover:border-brand-green/40">
                  {l.label}
                </a>
              </Link>
            ))}
          </div>
        </section>
      </main>

      <section className="border-t border-gray-100 bg-gradient-to-b from-gray-50 to-white px-4 py-14 md:px-6">
        <div className="mx-auto max-w-3xl text-center">
          <h2 className="font-display text-2xl font-bold text-gray-900 md:text-3xl">
            {ready}
          </h2>
          <p className="mx-auto mt-3 max-w-lg text-sm text-gray-600 md:text-base">
            {join}
          </p>
          <div className="mt-6 flex flex-col items-center justify-center gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={scrollToApply}
              className="inline-flex h-11 min-w-[180px] items-center justify-center gap-2 rounded-full bg-brand-green px-8 font-semibold text-white hover:bg-emerald-700"
            >
              {applyToPartner}
              <ArrowRight className="h-4 w-4 rtl:rotate-180" />
            </button>
            <button
              type="button"
              onClick={() => setShowDemoModal(true)}
              className="inline-flex h-11 min-w-[180px] items-center justify-center rounded-full border border-gray-300 bg-white px-8 font-semibold text-gray-900 hover:border-gray-400"
            >
              {bookCall}
            </button>
          </div>
        </div>
      </section>

      <SiteFooter />
      <BookDemoModal isOpen={showDemoModal} onClose={() => setShowDemoModal(false)} />
    </div>
  );
}
