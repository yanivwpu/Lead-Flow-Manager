import { ProspectAiGuideScreenshots } from "@/components/prospectAi/ProspectAiGuideScreenshots";
import { getProspectAiWorkflow } from "@/content/help/prospectAiWorkflow";
import { useTranslation } from "react-i18next";
import { useEffect, useRef } from "react";
import {
  ArrowDown,
  Brain,
  Building2,
  CheckCircle2,
  CircleAlert,
  Inbox,
  Mail,
  MessageSquare,
  Pencil,
  Radar,
  Search,
  Send,
  Sparkles,
  Target,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { trackProspectAiGuideEvent } from "@/lib/prospectAiOnboarding";
import {
  PROSPECT_AI_BRAIN_ONBOARDING,
  PROSPECT_AI_BRAIN_RELATIONSHIP_LINES,
} from "@/content/prospectAiBrainEducation";

export type ProspectAiOnboardingMode = "first_time" | "reference";

type Props = {
  mode: ProspectAiOnboardingMode;
  onSkip: () => void;
  onFinishDiscover: () => void;
  onViewFullGuide: () => void;
  onCloseReference?: () => void;
};

function FlowArrow({ className }: { className?: string }) {
  return <ArrowDown className={cn("mx-auto h-4 w-4 text-cyan-600/70", className)} aria-hidden />;
}

function Section({
  id,
  eyebrow,
  title,
  children,
}: {
  id?: string;
  eyebrow?: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-8">
      {eyebrow ? (
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-cyan-700/80">
          {eyebrow}
        </p>
      ) : null}
      <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-gray-900 sm:text-2xl">
        {title}
      </h2>
      <div className="mt-4 space-y-4 text-sm leading-relaxed text-gray-600">{children}</div>
    </section>
  );
}

export function ProspectAiOnboarding({
  mode,
  onSkip,
  onFinishDiscover,
  onViewFullGuide,
  onCloseReference,
}: Props) {
  const { t, i18n } = useTranslation();
  const STATUS_ROWS = [
    { icon: CheckCircle2, label: t("prospectAiManagement.qualified"), tone: "text-emerald-700 bg-emerald-50 border-emerald-200" },
    { icon: CircleAlert, label: t("prospectAiManagement.needsReview"), tone: "text-amber-800 bg-amber-50 border-amber-200" },
    { icon: CircleAlert, label: t("prospectAiManagement.missingEmail"), tone: "text-amber-800 bg-amber-50 border-amber-200" },
    { icon: CircleAlert, label: t("prospectAiManagement.enrichmentUnavailable"), tone: "text-amber-800 bg-amber-50 border-amber-200" },
    { icon: XCircle, label: t("prospectAiManagement.notQualified"), tone: "text-rose-700 bg-rose-50 border-rose-200" },
  ] as const;

  const WORKFLOW_STEPS = [
    { icon: Radar, title: t("prospectAiManagement.discover"), body: t("prospectAiUx.guide.discover.body") },
    { icon: Search, title: t("prospectAiManagement.sendToReview"), body: t("prospectAiManagement.reviewAcceptBody") },
    { icon: CheckCircle2, title: t("prospectAiManagement.reviewAccept"), body: t("prospectAiManagement.reviewAcceptBody") },
    { icon: Target, title: t("prospectAiManagement.sendToCampaign"), body: t("prospectAiUx.guide.eligibility.body") },
    { icon: Pencil, title: t("prospectAiManagement.messageCreation"), body: t("prospectAiUx.guide.drafts.body") },
    { icon: Send, title: t("prospectAiManagement.startSending"), body: t("prospectAiUx.guide.sending.body") },
    { icon: Inbox, title: t("prospectAiManagement.inbox"), body: t("prospectAiUx.guide.inbox.body") },
  ] as const;

  const TIPS = [
    "Start with one city or niche.",
    "Begin with a smaller batch.",
    "Review AI recommendations.",
    t("prospectAiUx.guide.eligibility.body"),
    "Personalize your outreach.",
    "Archive prospects you don't need.",
    "Watch replies in the Unified Inbox.",
  ] as const;

  const trackedView = useRef(false);

  useEffect(() => {
    if (trackedView.current) return;
    trackedView.current = true;
    trackProspectAiGuideEvent(
      mode === "first_time" ? "prospect_ai_guide_viewed" : "prospect_ai_guide_reopened",
      { mode },
    );
  }, [mode]);

  const scrollToHow = () => {
    document.getElementById("pai-onboarding-how")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div
      className="min-h-full w-full bg-gradient-to-b from-slate-50 via-white to-sky-50/40"
      dir={i18n.dir()}
      data-testid="prospect-ai-onboarding"
      data-mode={mode}
    >
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        {/* Hero */}
        <header className="rounded-3xl border border-sky-100 bg-gradient-to-br from-[#0B1F3A] via-[#123A5C] to-[#0E2A4A] px-6 py-10 text-center text-white shadow-xl shadow-sky-900/10 sm:px-10 sm:py-12">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-400/15 ring-1 ring-cyan-300/40">
            <Sparkles className="h-6 w-6 text-cyan-300" aria-hidden />
          </div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-cyan-200/90">{t("prospectAiManagement.prospectAi23Min")}
          </p>
          <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-pretty sm:text-4xl">{t("prospectAiManagement.meetYourAiSalesTeam")}
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-sky-100/90 sm:text-base">{t("prospectAiManagement.prospectAiHelpsYouDiscoverBusinessesResearch")}
          </p>
          <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-cyan-100/80">{t("prospectAiManagement.weIncludeProspectAiWithEveryWhachatcrm")}
          </p>
          <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Button
              className="bg-cyan-400 text-slate-950 hover:bg-cyan-300"
              onClick={scrollToHow}
              data-testid="prospect-ai-guide-see-how"
            >{t("prospectAiManagement.seeHowItWorks")}
            </Button>
            {mode === "first_time" ? (
              <Button
                variant="ghost"
                className="text-sky-100 hover:bg-white/10 hover:text-white"
                onClick={onSkip}
                data-testid="prospect-ai-guide-skip"
              >{t("prospectAiManagement.skipGuide")}
              </Button>
            ) : (
              <Button
                variant="ghost"
                className="text-sky-100 hover:bg-white/10 hover:text-white"
                onClick={onCloseReference}
                data-testid="prospect-ai-guide-back"
              >{t("prospectAiManagement.backToWorkspace")}
              </Button>
            )}
          </div>
        </header>

        <div className="mt-12 space-y-14">
          <Section id="pai-onboarding-how" eyebrow={t("prospectAiManagement.how")} title={t("prospectAiManagement.howProspectAiWorks")}>
            <div className="grid gap-4 sm:grid-cols-1">
              <article className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                <div className="flex items-center gap-2 text-cyan-700">
                  <Building2 className="h-5 w-5" aria-hidden />
                  <h3 className="font-semibold text-gray-900">{t("prospectAiManagement.1DiscoverBusinesses")}</h3>
                </div>
                <p className="mt-2">{t("prospectAiManagement.chooseAnIndustryAndLocationProspectAi")}
                </p>
                <div className="mt-4 flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-4 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  <span>{t("prospectAiManagement.businesses")}</span>
                  <FlowArrow />
                  <span className="text-cyan-700">{t("prospectAiManagement.aiDiscovery")}</span>
                </div>
              </article>

              <article className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                <div className="flex items-center gap-2 text-cyan-700">
                  <Sparkles className="h-5 w-5" aria-hidden />
                  <h3 className="font-semibold text-gray-900">{t("prospectAiManagement.2AiReview")}</h3>
                </div>
                <p className="mt-2">{t("prospectAiManagement.prospectAiAutomaticallyAnalyzesEveryBusinessYou")}
                </p>
                <ul className="mt-4 flex flex-wrap gap-2">
                  {STATUS_ROWS.map((row) => (
                    <li
                      key={row.label}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium",
                        row.tone,
                      )}
                    >
                      <row.icon className="h-3.5 w-3.5" aria-hidden />
                      {row.label}
                    </li>
                  ))}
                </ul>
              </article>

              <article className="rounded-2xl border border-amber-200/80 bg-amber-50/40 p-5 shadow-sm">
                <div className="flex items-center gap-2 text-amber-800">
                  <CircleAlert className="h-5 w-5" aria-hidden />
                  <h3 className="font-semibold text-gray-900">{t("prospectAiManagement.3UnderstandingRealWorldData")}</h3>
                </div>
                <p className="mt-2">
                  {t("prospectAiManagement.dataLimitations")}
                </p>
                <p className="mt-2">
                  {t("prospectAiManagement.dataIntegrity")}
                </p>
                <div className="mt-4 rounded-xl border border-amber-200 bg-white px-4 py-3 text-sm font-medium text-amber-950">{t("prospectAiManagement.thinkOfProspectAiAsAnAi")}
                </div>
              </article>

              <article className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                <div className="flex items-center gap-2 text-cyan-700">
                  <Mail className="h-5 w-5" aria-hidden />
                  <h3 className="font-semibold text-gray-900">{t("prospectAiManagement.4ImproveGreatProspects")}</h3>
                </div>
                <p className="mt-2">
                  Sometimes Prospect AI finds an excellent business but cannot locate a public email
                  address. Before discarding it, consider updating the prospect manually.
                </p>
                <p className="mt-2">{t("prospectAiManagement.goodPlacesToLook")}</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  <li>{t("prospectAiManagement.businessWebsite")}</li>
                  <li>{t("prospectAiManagement.contactPage")}</li>
                  <li>Facebook</li>
                  <li>Instagram</li>
                  <li>{t("prospectAiManagement.googleBusinessProfile")}</li>
                  <li>LinkedIn</li>
                </ul>
                <p className="mt-2">{t("prospectAiUx.guide.eligibility.body")}
                </p>
                <div className="mt-4 flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-4 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  <span>{t("prospectAiManagement.missingEmail")}</span>
                  <FlowArrow />
                  <span>{t("prospectAiManagement.manualUpdate")}</span>
                  <FlowArrow />
                  <span className="text-emerald-700">{t("prospectAiUx.guide.eligibility.title")}</span>
                </div>
              </article>

              <article className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                <div className="flex items-center gap-2 text-cyan-700">
                  <MessageSquare className="h-5 w-5" aria-hidden />
                  <h3 className="font-semibold text-gray-900">{t("prospectAiManagement.5LaunchCampaigns")}</h3>
                </div>
                <p className="mt-2">
                  {t("prospectAiUx.guide.drafts.body")}
                </p>
              </article>
            </div>
          </Section>

          <Section title={t("prospectAiDiscovery.guide")}>
            <dl className="space-y-3">
              {getProspectAiWorkflow(t).map(({ title, body }) => (
                <div key={title} className="rounded-xl border bg-white p-3 text-start">
                  <dt className="font-semibold text-slate-900">{title}</dt>
                  <dd className="mt-1 text-sm text-slate-600">{body}</dd>
                </div>
              ))}
            </dl>
            <ProspectAiGuideScreenshots />
          </Section>

          <Section title={t("prospectAiManagement.whatIsNormal")}>
            <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-5 sm:p-6">
              <p>{t("prospectAiManagement.theFollowingOutcomesAreExpectedWhenProspect")}
              </p>
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {[
                  "✓ Qualified",
                  "⚠ Missing Email",
                  "⚠ Missing Website",
                  "⚠ Enrichment Unavailable",
                  "❌ Not Qualified",
                  "↻ Duplicate",
                ].map((item) => (
                  <li
                    key={item}
                    className="rounded-lg border border-sky-100 bg-white px-3 py-2 text-sm font-medium text-gray-800"
                  >
                    {item}
                  </li>
                ))}
              </ul>
              <p className="mt-4">{t("prospectAiManagement.theseOutcomesDemonstrateThatProspectAiIs")}
              </p>
            </div>
          </Section>

          <Section title={t("prospectAiManagement.yourProspectAiWorkflow")}>
            <p className="text-gray-600">{t("prospectAiManagement.thisIsTheMentalModelForEvery")}
            </p>
            <ol
              className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
              data-testid="prospect-ai-workflow-illustration"
            >
              {WORKFLOW_STEPS.map((step, idx) => (
                <li
                  key={step.title}
                  className="relative rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-50 text-cyan-700">
                    <step.icon className="h-4 w-4" aria-hidden />
                  </div>
                  <p className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-cyan-700/80">{t("prospectAiManagement.step")} {idx + 1}
                  </p>
                  <h3 className="mt-0.5 text-sm font-semibold text-gray-900">{step.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-gray-600">{step.body}</p>
                  {idx < WORKFLOW_STEPS.length - 1 ? (
                    <span className="pointer-events-none absolute -bottom-3 left-1/2 hidden -translate-x-1/2 text-cyan-500 sm:block lg:hidden">
                      ↓
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
            <div className="mt-4 hidden overflow-x-auto lg:block">
              <div className="flex min-w-max items-center gap-2 px-1 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {WORKFLOW_STEPS.map((step, idx) => (
                  <div key={step.title} className="flex items-center gap-2">
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">
                      {step.title}
                    </span>
                    {idx < WORKFLOW_STEPS.length - 1 ? (
                      <span className="text-cyan-600" aria-hidden>
                        →
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          </Section>

          <Section title={t("prospectAiManagement.bestPractices")}>
            <ul className="grid gap-2 sm:grid-cols-2">
              {TIPS.map((tip) => (
                <li
                  key={tip}
                  className="flex gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm text-gray-700"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600" aria-hidden />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          </Section>

          <section
            className="rounded-2xl border border-slate-200/90 bg-slate-50/80 px-5 py-5 sm:px-6"
            data-testid="prospect-ai-guide-ai-brain"
            aria-label={t("prospectAiManagement.makeProspectAiEvenSmarterWithAi")}
          >
            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 shadow-sm">
                  <Brain className="h-4 w-4" aria-hidden />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold tracking-tight text-slate-900 sm:text-lg">
                    {PROSPECT_AI_BRAIN_ONBOARDING.heading}
                  </h2>
                  <div className="mt-2 space-y-2 text-sm leading-relaxed text-slate-600">
                    {PROSPECT_AI_BRAIN_ONBOARDING.body.map((paragraph) => (
                      <p key={paragraph}>{paragraph}</p>
                    ))}
                  </div>
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-white px-3.5 py-3">
                <p className="text-sm font-semibold leading-snug text-slate-900 whitespace-pre-line">
                  {PROSPECT_AI_BRAIN_RELATIONSHIP_LINES.join("\n")}
                </p>
              </div>
            </div>
          </section>

          <section className="rounded-3xl border border-cyan-200 bg-gradient-to-br from-cyan-50 to-sky-50 px-6 py-8 text-center sm:px-10">
            <h2 className="font-display text-2xl font-semibold tracking-tight text-gray-900">{t("prospectAiManagement.youreReady")}
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-gray-600">{t("prospectAiManagement.yourAiSalesTeamIsReadyTo")}
            </p>
            <div className="mt-6 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <Button
                className="bg-brand-green hover:bg-brand-green/90"
                onClick={onFinishDiscover}
                data-testid="prospect-ai-guide-finish-discover"
              >
                {mode === "first_time" ? t("prospectAiManagement.finishDiscoverBusinesses") : t("prospectAiManagement.discoverBusinesses")}
              </Button>
              <Button
                variant="outline"
                onClick={onViewFullGuide}
                data-testid="prospect-ai-guide-full-docs"
              >{t("prospectAiManagement.viewFullUserGuide")}
              </Button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
