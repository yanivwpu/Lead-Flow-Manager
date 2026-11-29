import { useTranslation } from "react-i18next";
import { useRef } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ProspectVariablePicker } from "./ProspectVariablePicker";
import { ProspectAiPlaceholderPicker } from "./ProspectAiPlaceholderPicker";

type Props = {
  subject: string;
  body: string;
  onSubjectChange: (value: string) => void;
  onBodyChange: (value: string) => void;
  showAiPlaceholders?: boolean;
};

/** Ghost hint only — actual first-use starter content is applied in MessageCreationModal. */
const TEMPLATE_BODY_HINT = `Hi {{first_name}},

I wanted to introduce our business and share how we may be able to help {{business_name}}.

Would you be open to a quick conversation?

Best,`;

const ASSISTED_BODY_HINT = `Hi {{first_name}},

{{ai_opening}}

{{ai_reason}}

{{ai_cta}}

Best,

{{ai_closing}}`;

function insertAtCursor(
  el: HTMLInputElement | HTMLTextAreaElement | null,
  current: string,
  token: string,
  onChange: (next: string) => void,
) {
  if (!el) {
    onChange(current + token);
    return;
  }
  const start = el.selectionStart ?? current.length;
  const end = el.selectionEnd ?? current.length;
  const next = current.slice(0, start) + token + current.slice(end);
  onChange(next);
  requestAnimationFrame(() => {
    const pos = start + token.length;
    el.focus();
    el.setSelectionRange(pos, pos);
  });
}

export function ProspectTemplateEditor({
  subject,
  body,
  onSubjectChange,
  onBodyChange,
  showAiPlaceholders = false,
}: Props) {
  const { t } = useTranslation();
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const lastFocus = useRef<"subject" | "body">("body");

  const insertToken = (token: string) => {
    if (lastFocus.current === "subject") {
      insertAtCursor(subjectRef.current, subject, token, onSubjectChange);
    } else {
      insertAtCursor(bodyRef.current, body, token, onBodyChange);
    }
  };

  return (
    <div className="space-y-3" data-testid="pi-template-editor">
      <div className="flex flex-wrap items-center gap-2">
        <ProspectVariablePicker onInsert={insertToken} />
        {showAiPlaceholders ? <ProspectAiPlaceholderPicker onInsert={insertToken} /> : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="pi-template-subject">{t("prospectAiOutreach.subject")}</Label>
        <Input
          id="pi-template-subject"
          ref={subjectRef}
          dir="auto" value={subject}
          onFocus={() => {
            lastFocus.current = "subject";
          }}
          onChange={(e) => onSubjectChange(e.target.value)}
          placeholder="A quick idea for {{business_name}}"
          data-testid="pi-template-subject"
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="pi-template-body">{t("prospectAiOutreach.messageTemplate")}</Label>
        <Textarea
          id="pi-template-body"
          ref={bodyRef}
          rows={10}
          dir="auto" value={body}
          onFocus={() => {
            lastFocus.current = "body";
          }}
          onChange={(e) => onBodyChange(e.target.value)}
          placeholder={showAiPlaceholders ? ASSISTED_BODY_HINT : TEMPLATE_BODY_HINT}
          className="min-h-[200px] font-mono text-[13px]"
          data-testid="pi-template-body"
        />
        <p className="text-[11px] text-gray-500">
          {showAiPlaceholders
            ? t("prospectAiOutreach.aiOnlyPersonalizesTheSectionsYou")
            : t("prospectAiOutreach.yourWordingIsNeverRewrittenOnly")}
        </p>
      </div>
    </div>
  );
}
