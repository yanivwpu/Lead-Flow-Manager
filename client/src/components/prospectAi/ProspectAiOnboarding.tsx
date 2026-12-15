import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Brain, CheckCircle2, Inbox, Mail, Pencil, Radar, Send, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trackProspectAiGuideEvent } from "@/lib/prospectAiOnboarding";

export type ProspectAiOnboardingMode = "first_time" | "reference";

type Props = {
  mode: ProspectAiOnboardingMode;
  onSkip: () => void;
  onFinishDiscover: () => void;
  onViewFullGuide: () => void;
  onCloseReference?: () => void;
};

export function ProspectAiOnboarding({
  mode,
  onSkip,
  onFinishDiscover,
  onViewFullGuide,
  onCloseReference,
}: Props) {
  const { t, i18n } = useTranslation();
  const steps = [
    { icon: Radar, title: t("prospectAiManagement.discover"), body: t("prospectAiUx.quickDiscover") },
    { icon: Target, title: t("prospectAiManagement.sendToReview"), body: t("prospectAiUx.quickTransfer") },
    { icon: CheckCircle2, title: t("prospectAiManagement.reviewAccept"), body: t("prospectAiUx.quickReview") },
    { icon: Mail, title: t("prospectAiManagement.sendToCampaign"), body: t("prospectAiUx.quickConnect") },
    { icon: Pencil, title: t("prospectAiManagement.messageCreation"), body: t("prospectAiUx.quickDraft") },
    { icon: Send, title: t("prospectAiManagement.startSending"), body: t("prospectAiUx.quickSend") },
    { icon: Inbox, title: t("prospectAiManagement.inbox"), body: t("prospectAiUx.quickInbox") },
  ];
  const trackedView = useRef(false);
  const workflowHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (trackedView.current) return;
    trackedView.current = true;
    trackProspectAiGuideEvent(
      mode === "first_time" ? "prospect_ai_guide_viewed" : "prospect_ai_guide_reopened",
      { mode },
    );
  }, [mode]);

  return (
    <div className="w-full min-w-0" dir={i18n.dir()} data-testid="prospect-ai-onboarding" data-mode={mode}>
      <div className="mx-auto max-w-5xl space-y-5 px-4 py-5 sm:px-6">
        <header className="rounded-2xl bg-slate-900 p-4 text-white sm:p-5">
          <h1 className="font-display text-2xl font-semibold">{t("prospectAiManagement.meetYourAiSalesTeam")}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button className="bg-cyan-400 text-slate-950 hover:bg-cyan-300" onClick={() => workflowHeading.current?.focus()} data-testid="prospect-ai-guide-see-how">
              {t("prospectAiManagement.seeHowItWorks")}
            </Button>
            <Button variant="ghost" className="text-white hover:bg-white/10 hover:text-white"
              onClick={mode === "first_time" ? onSkip : onCloseReference}
              data-testid={mode === "first_time" ? "prospect-ai-guide-skip" : "prospect-ai-guide-back"}>
              {mode === "first_time" ? t("prospectAiManagement.skipGuide") : t("prospectAiManagement.backToWorkspace")}
            </Button>
          </div>
        </header>

        <section aria-labelledby="pai-onboarding-how">
          <h2 id="pai-onboarding-how" ref={workflowHeading} tabIndex={-1} className="mb-2 scroll-mt-8 text-lg font-semibold">
            {t("prospectAiManagement.yourProspectAiWorkflow")}
          </h2>
          <ol role="list" className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="prospect-ai-workflow-illustration">
            {steps.map(({ icon: Icon, title, body }, index) => (
              <li key={title} className="flex min-w-0 gap-2 rounded-xl border border-slate-200 bg-white p-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-cyan-50 text-cyan-800">
                  <Icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <h3 className="break-words text-sm font-semibold text-slate-950">{index + 1}. {title}</h3>
                  <p className="mt-0.5 break-words text-xs leading-relaxed text-slate-600">{body}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-2 rounded-lg bg-emerald-50 p-2.5 text-sm text-emerald-950">{t("prospectAiUx.quickConsent")}</p>
        </section>

        <p className="flex items-start gap-2 text-sm text-slate-600" data-testid="prospect-ai-guide-ai-brain">
          <Brain className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("prospectAiUx.quickBrain")}
        </p>

        <section className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
          <h2 className="text-base font-semibold">{t("prospectAiManagement.youreReady")}</h2>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onViewFullGuide} data-testid="prospect-ai-guide-full-docs">
              {t("prospectAiManagement.viewFullUserGuide")}
            </Button>
            <Button onClick={onFinishDiscover} data-testid="prospect-ai-guide-finish-discover">
              {mode === "first_time" ? t("prospectAiManagement.finishDiscoverBusinesses") : t("prospectAiManagement.discoverBusinesses")}
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
