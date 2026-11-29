import type { TFunction } from "i18next";

export function prospectImportStatus(t: TFunction, status: string) {
  switch (status) {
    case "pending": return t("prospectAiManagement.pending");
    case "running": return t("prospectAiManagement.jobRunning");
    case "completed": return t("prospectAiManagement.jobComplete");
    case "failed": return t("prospectAiManagement.jobFailed");
    case "cancelled": return t("prospectAiManagement.jobCancelled");
    default: return status;
  }
}
