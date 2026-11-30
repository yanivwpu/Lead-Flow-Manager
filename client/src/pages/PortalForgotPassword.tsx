import { useTranslation } from "react-i18next";
import { LanguageSelector } from "@/components/LanguageSelector";
import { useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Mail, Users, Briefcase } from "lucide-react";
import { NoIndexHelmet } from "@/components/NoIndexHelmet";

type PortalKind = "partner" | "sales";

const COPY: Record<
  PortalKind,
  {
    api: string;
    loginHref: string;
    Icon: typeof Users;
  }
> = {
  partner: {
    api: "/api/partner-portal/forgot-password",
    loginHref: "/partner-portal",
    Icon: Users,
  },
  sales: {
    api: "/api/sales-portal/forgot-password",
    loginHref: "/sales-portal",
    Icon: Briefcase,
  },
};

export function PartnerForgotPassword() {
  return <PortalForgotPassword portal="partner" />;
}

export function SalesForgotPassword() {
  return <PortalForgotPassword portal="sales" />;
}

function PortalForgotPassword({ portal }: { portal: PortalKind }) {
  const { t, i18n } = useTranslation();
  const cfg = COPY[portal];
  const Icon = cfg.Icon;
  const [email, setEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<"rateLimited" | "failed" | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitted(false);
    setIsLoading(true);
    try {
      const res = await fetch(cfg.api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.status === 429) {
        setError("rateLimited");
        return;
      }
      // Keep the same response for existing and unknown accounts.
      setSubmitted(true);
    } catch {
      setError("failed");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <NoIndexHelmet />
      <div dir={i18n.dir()} className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-lg p-8 w-full max-w-md">
          <div className="flex justify-end"><LanguageSelector /></div>
          <div className="text-center mb-6">
            <div className="h-14 w-14 bg-brand-green rounded-xl flex items-center justify-center mx-auto mb-4">
              <Icon className="h-7 w-7 text-white" />
            </div>
            <h1 className="text-2xl font-display font-bold text-gray-900">{portal === "partner" ? t("portalRecovery.partner") : t("portalRecovery.sales")}</h1>
            <p className="text-gray-600 mt-2">{portal === "partner" ? t("portalRecovery.partnerReset") : t("portalRecovery.salesReset")}</p>
          </div>

          {submitted ? (
            <div className="space-y-4" data-testid="portal-forgot-success">
              <div className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{portal === "partner" ? t("portalRecovery.partnerSent") : t("portalRecovery.salesSent")}</div>
              <Link href={cfg.loginHref} className="block">
                <Button type="button" variant="outline" className="w-full">
                  {portal === "partner" ? t("portalRecovery.partnerBack") : t("portalRecovery.salesBack")}
                </Button>
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error ? (
                <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600" role="alert">{error === "rateLimited" ? t("portalRecovery.rateLimited") : t("portalRecovery.failed")}</div>
              ) : null}
              <div>
                <Label htmlFor="portal-forgot-email">{t("auth.email")}</Label>
                <div className="relative mt-1">
                  <Mail className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Input
                    id="portal-forgot-email"
                    type="email"
                    dir="ltr"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="ps-10 rtl:ps-3 rtl:pe-10"
                    placeholder="you@example.com"
                    data-testid="portal-forgot-email"
                  />
                </div>
              </div>
              <Button
                type="submit"
                className="w-full bg-brand-green hover:bg-green-700"
                disabled={isLoading}
                data-testid="portal-forgot-submit"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="me-2 h-4 w-4 animate-spin" />
                    {t("portalRecovery.sending")}
                  </>
                ) : (
                  t("auth.sendResetLink")
                )}
              </Button>
              <p className="text-center text-sm text-gray-500">
                <Link href={cfg.loginHref} className="text-brand-green hover:underline">
                  {portal === "partner" ? t("portalRecovery.partnerBack") : t("portalRecovery.salesBack")}
                </Link>
              </p>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
