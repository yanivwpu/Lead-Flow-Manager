import type { TFunction } from "i18next";

export function prospectOutreachLabel(t: TFunction, value: string): string {
  switch (value) {
    case "Ready to Send": return t("prospectAiOutreach.readyToSend");
    case "Sending": return t("prospectAiOutreach.sending");
    case "Sent Today": return t("prospectAiOutreach.sentToday");
    case "Outreach Sent": return t("prospectAiOutreach.outreachSent");
    case "Replied": return t("prospectAiOutreach.replied");
    case "Failed": return t("prospectAiOutreach.failed");
    case "All": return t("prospectAiOutreach.all");
    case "Sent": return t("prospectAiOutreach.sent");
    case "Paused": return t("prospectAiOutreach.paused");
    case "Skipped": return t("prospectAiOutreach.skipped");
    case "Cancelled": return t("prospectAiOutreach.cancelled");
    case "Draft": return t("prospectAiOutreach.draft");
    case "Blocked": return t("prospectAiOutreach.blocked");
    case "Completed": return t("prospectAiOutreach.completed");
    case "Start Sending": return t("prospectAiOutreach.startSending");
    case "Pause Sending": return t("prospectAiOutreach.pauseSending");
    case "Resume Sending": return t("prospectAiOutreach.resumeSending");
    case "Save Limits": return t("prospectAiOutreach.saveLimits");
    case "AI Writes Everything": return t("prospectAiOutreach.aiWritesEverything");
    case "Use My Template": return t("prospectAiOutreach.useMyTemplate");
    case "AI Personalization": return t("prospectAiOutreach.aiPersonalization");
    case "AI writes a personalized message for every prospect.": return t("prospectAiOutreach.aiWritesAPersonalizedMessageFor");
    case "Your wording remains exact. Only inserted personalized fields are replaced.": return t("prospectAiOutreach.yourWordingRemainsExactOnlyInserted");
    case "Your wording remains exact. AI writes only the personalization sections you insert.": return t("prospectAiOutreach.yourWordingRemainsExactAiWrites");
    case "Professional": return t("prospectAiOutreach.professional");
    case "Friendly": return t("prospectAiOutreach.friendly");
    case "Direct": return t("prospectAiOutreach.direct");
    case "Consultative": return t("prospectAiOutreach.consultative");
    case "Short": return t("prospectAiOutreach.short");
    case "Medium": return t("prospectAiOutreach.medium");
    case "Long": return t("prospectAiOutreach.long");
    case "AI Review Failed": return t("prospectAiOutreach.aiReviewFailed");
    case "Not Qualified": return t("prospectAiOutreach.notQualified");
    case "Needs Review": return t("prospectAiOutreach.needsReview");
    case "Ready for Campaign": return t("prospectAiOutreach.readyForCampaign");
    case "Qualified": return t("prospectAiOutreach.qualified");
    case "Not a fit": return t("prospectAiOutreach.notAFit");
    case "AI Review complete": return t("prospectAiOutreach.aiReviewComplete");
    case "Excellent Match": return t("prospectAiOutreach.excellentMatch");
    case "Strong Match": return t("prospectAiOutreach.strongMatch");
    case "Possible Match": return t("prospectAiOutreach.potentialMatch");
    case "Good Match": return t("prospectAiOutreach.goodMatch");
    case "Fair Match": return t("prospectAiOutreach.fairMatch");
    case "Outreach email was sent": return t("prospectAiOutreach.outreachEmailWasSent");
    case "Outreach send failed": return t("prospectAiOutreach.outreachSendFailed");
    case "Today": return t("prospectAiOutreach.today");
    case "Yesterday": return t("prospectAiOutreach.yesterday");
    default: return value;
  }
}
