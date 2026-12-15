import type { TFunction } from "i18next";

const steps = ["gmail", "discover", "eligibility", "drafts", "sending", "inbox", "outcomes", "troubleshoot"] as const;

export function getProspectAiWorkflow(t: TFunction) {
  return steps.map((step) => ({
    title: t(`prospectAiUx.guide.${step}.title`),
    body: t(`prospectAiUx.guide.${step}.body`),
  }));
}
