import { formatRegionalNumber } from "@/lib/regionalFormatting";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  PROSPECT_ARCHIVE_REASONS,
  type ProspectArchiveReason,
  type ProspectBulkArchiveMode,
} from "@shared/prospectLifecycle";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count: number;
  saving?: boolean;
  /** Compact inference preview counts (optional). */
  inferencePreview?: Array<{ reason: ProspectArchiveReason; count: number }>;
  onConfirm: (payload: {
    mode: ProspectBulkArchiveMode;
    reason: ProspectArchiveReason | null;
    note: string;
    cancelQueue: boolean;
  }) => void;
};

export function ArchiveProspectsDialog({
  open,
  onOpenChange,
  count,
  saving = false,
  inferencePreview = [],
  onConfirm,
}: Props) {
  const { t, i18n } = useTranslation();
  const [mode, setMode] = useState<ProspectBulkArchiveMode>("infer");
  const [reason, setReason] = useState<ProspectArchiveReason>("unspecified");
  const [note, setNote] = useState("");
  const [cancelQueue, setCancelQueue] = useState(false);

  const number = (value: number) => formatRegionalNumber(value, i18n.language);
  const title = count === 1 ? t("prospectAiManagement.archiveProspect")
    : t("prospectAiManagement.archiveMany", { total: number(count) });
  const labels: Record<ProspectArchiveReason, string> = {
    outside_target_area: t("prospectAiManagement.outsideTarget"),
    not_qualified: t("prospectAiManagement.notQualified"),
    wrong_industry: t("prospectAiManagement.wrongIndustry"),
    duplicate: t("prospectAiManagement.duplicate"),
    already_contacted: t("prospectAiManagement.alreadyContacted"),
    no_contact_information: t("prospectAiManagement.noContactInfo"),
    closed_business: t("prospectAiManagement.closedBusiness"),
    bad_data: t("prospectAiManagement.badData"),
    other: t("prospectAiManagement.otherReason"),
    unspecified: t("prospectAiManagement.unspecified"),
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={i18n.dir()} className="max-w-md" data-testid="pi-archive-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t("prospectAiManagement.hideFromActiveReviewArchivedProspectsStay")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <fieldset className="space-y-1.5">
            <Label className="text-xs font-medium text-gray-700">{t("prospectAiManagement.reasonHandling")}</Label>
            {(
              [
                ["infer", t("prospectAiManagement.inferReason")],
                ["one_reason", t("prospectAiManagement.oneReason")],
                ["no_reason", t("prospectAiManagement.noReason")],
              ] as const
            ).map(([id, label]) => (
              <label key={id} className="flex items-start gap-2 text-sm text-gray-800">
                <input
                  type="radio"
                  name="pi-archive-mode"
                  className="mt-1"
                  checked={mode === id}
                  onChange={() => setMode(id)}
                  data-testid={`pi-archive-mode-${id}`}
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>

          {mode === "infer" && inferencePreview.length > 0 ? (
            <ul className="rounded-md border bg-gray-50 px-3 py-2 text-xs text-gray-600" data-testid="pi-archive-infer-preview">
              {inferencePreview.map((row) => (
                <li key={row.reason}>
                  {number(row.count)} {labels[row.reason]}
                </li>
              ))}
            </ul>
          ) : null}

          {mode === "one_reason" ? (
            <div className="space-y-1.5">
              <Label>{t("prospectAiManagement.reason")}</Label>
              <Select
                value={reason}
                onValueChange={(v) => setReason(v as ProspectArchiveReason)}
              >
                <SelectTrigger data-testid="pi-archive-reason">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROSPECT_ARCHIVE_REASONS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {labels[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="pi-archive-note">{t("prospectAiManagement.noteOptional")}</Label>
            <Textarea
              id="pi-archive-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              data-testid="pi-archive-note"
            />
          </div>

          <label className="flex items-start gap-2 text-sm text-gray-800">
            <input
              type="checkbox"
              className="mt-1"
              checked={cancelQueue}
              onChange={(e) => setCancelQueue(e.target.checked)}
              data-testid="pi-archive-cancel-queue"
            />
            <span>{t("prospectAiManagement.cancelQueuedNotYetSendingCampaignItems")}
            </span>
          </label>
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>{t("prospectAiManagement.cancel")}
          </Button>
          <Button
            type="button"
            className="bg-brand-green hover:bg-brand-green/90"
            disabled={saving || count < 1}
            onClick={() =>
              onConfirm({
                mode,
                reason: mode === "one_reason" ? reason : null,
                note,
                cancelQueue,
              })
            }
            data-testid="pi-archive-confirm"
          >
            {saving ? t("prospectAiManagement.archiving") : t("prospectAiManagement.archive")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
