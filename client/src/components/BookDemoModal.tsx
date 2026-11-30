import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Loader2 } from "lucide-react";
import { trackDemoBooked } from "@/lib/ga4Events";

interface BookDemoModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Passed through to API as `source` (e.g. qr_code). */
  bookingSource?: string;
}

export function BookDemoModal({ isOpen, onClose, bookingSource = "web" }: BookDemoModalProps) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const displayError = (message: string) => {
    switch (message) {
      case "Please fill in all fields": return t("finalPublicUi.fillFields");
      case "Please agree to be contacted": return t("finalPublicUi.consentRequired");
      case "Failed to start demo booking": return t("finalPublicUi.demoFailed");
      case "Calendar link unavailable. Please try again later.": return t("finalPublicUi.calendarUnavailable");
      default: return message;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!name || !email || !phone) {
      setError("Please fill in all fields");
      return;
    }

    if (!consent) {
      setError("Please agree to be contacted");
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch("/api/demo/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          phone,
          consent,
          source: bookingSource,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to start demo booking");
      }

      if (!data.calendlyUrl) {
        throw new Error("Calendar link unavailable. Please try again later.");
      }

      // GA4: demo_booked — marketing demo booking record created (before Calendly redirect)
      trackDemoBooked({
        source: bookingSource,
        bookingType: "marketing_demo",
        bookingId: typeof data.bookingId === "string" ? data.bookingId : undefined,
      });

      // Same-window redirect: visitor schedules once on the assigned rep's Calendly immediately.
      window.location.assign(data.calendlyUrl);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to start demo booking";
      setError(message);
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    setName("");
    setEmail("");
    setPhone("");
    setConsent(false);
    setError("");
    setIsSubmitting(false);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent dir={i18n.dir()} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-xl font-display">{t("finalPublicUi.demoTitle")}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <p className="text-gray-600 text-sm">
            {t("finalPublicUi.demoIntro")}
          </p>

          {error && (
            <div className="bg-red-50 text-red-600 p-3 rounded-lg text-sm">{displayError(error)}</div>
          )}

          <div>
            <Label htmlFor="name">{t("finalPublicUi.yourName")}</Label>
            <Input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="John Smith"
              required
              disabled={isSubmitting}
              data-testid="input-demo-name"
            />
          </div>

          <div>
            <Label htmlFor="email">{t("finalPublicUi.emailAddress")}</Label>
            <Input
              id="email"
              type="email" dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="john@company.com"
              required
              disabled={isSubmitting}
              data-testid="input-demo-email"
            />
          </div>

          <div>
            <Label htmlFor="phone">{t("finalPublicUi.phone")}</Label>
            <Input
              id="phone"
              type="tel" dir="ltr"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+1 (555) 123-4567"
              required
              disabled={isSubmitting}
              data-testid="input-demo-phone"
            />
          </div>

          <div className="flex items-start gap-2">
            <Checkbox
              id="consent"
              checked={consent}
              onCheckedChange={(checked) => setConsent(checked === true)}
              disabled={isSubmitting}
              data-testid="checkbox-consent"
            />
            <Label htmlFor="consent" className="text-sm text-gray-600 leading-tight cursor-pointer">
              {t("finalPublicUi.consent")}
            </Label>
          </div>

          <Button
            type="submit"
            disabled={isSubmitting}
            className="w-full bg-brand-green hover:bg-brand-dark"
            data-testid="button-submit-demo"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin me-2" />
                {t("finalPublicUi.openingCalendar")}
              </>
            ) : (
              t("finalPublicUi.chooseTime")
            )}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
