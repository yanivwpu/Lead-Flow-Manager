import { useTranslation } from "react-i18next";
import { LanguageSelector } from "@/components/LanguageSelector";
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckCircle, Eye, EyeOff, Loader2, Users, Briefcase } from "lucide-react";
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
    api: "/api/partner-portal/reset-password",
    loginHref: "/partner-portal",
    Icon: Users,
  },
  sales: {
    api: "/api/sales-portal/reset-password",
    loginHref: "/sales-portal",
    Icon: Briefcase,
  },
};

export function PartnerResetPassword() {
  return <PortalResetPassword portal="partner" />;
}

export function SalesResetPassword() {
  return <PortalResetPassword portal="sales" />;
}

function PortalResetPassword({ portal }: { portal: PortalKind }) {
  const { t, i18n } = useTranslation();
  const cfg = COPY[portal];
  const Icon = cfg.Icon;
  const [, setLocation] = useLocation();
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<"token" | "mismatch" | "length" | "rate" | "retry" | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tokenParam = params.get("token");
    if (!tokenParam) setError("token");
    else setToken(tokenParam);
  }, []);

  useEffect(() => {
    if (!isSuccess) return;
    const t = window.setTimeout(() => setLocation(cfg.loginHref), 2500);
    return () => window.clearTimeout(t);
  }, [isSuccess, cfg.loginHref, setLocation]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!token) {
      setError("token");
      return;
    }
    if (password !== confirmPassword) {
      setError("mismatch");
      return;
    }
    if (Array.from(password).length < 7) {
      setError("length");
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch(cfg.api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password, confirmPassword }),
      });
      if (!res.ok) {
        setError(res.status === 429 ? "rate" : "retry");
        return;
      }
      setIsSuccess(true);
    } catch {
      setError("retry");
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
              {isSuccess ? (
                <CheckCircle className="h-7 w-7 text-white" />
              ) : (
                <Icon className="h-7 w-7 text-white" />
              )}
            </div>
            <h1 className="text-2xl font-display font-bold text-gray-900">{portal === "partner" ? t("portalRecovery.partner") : t("portalRecovery.sales")}</h1>
            <p className="text-gray-600 mt-2">
              {isSuccess ? t("portalRecovery.updated") : t("portalRecovery.choosePassword")}
            </p>
          </div>

          {isSuccess ? (
            <div className="space-y-4 text-center" data-testid="portal-reset-success">
              <p className="text-sm text-emerald-800">
                {t("portalRecovery.updatedHelp")}
              </p>
              <Link href={cfg.loginHref}>
                <Button className="w-full bg-brand-green hover:bg-green-700">{t("publicAccess.loginGo")}</Button>
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error ? (
                <div
                  className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600"
                  data-testid="portal-reset-error"
                >
                  {{
                    token: t("publicAccess.missingToken"),
                    mismatch: t("publicAccess.mismatch"),
                    length: t("publicAccess.minLength"),
                    rate: t("portalRecovery.rateLimited"),
                    retry: t("publicAccess.resetRetry"),
                  }[error]}
                </div>
              ) : null}
              <div>
                <Label htmlFor="portal-new-password">{t("publicAccess.newPassword")}</Label>
                <div className="relative mt-1">
                  <Input
                    id="portal-new-password"
                    type={showPassword ? "text" : "password"}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="pe-10"
                    data-testid="portal-reset-password"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? t("publicAccess.hidePassword") : t("publicAccess.showPassword")}
                    className="absolute end-3 top-1/2 -translate-y-1/2 text-gray-400"
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <div>
                <Label htmlFor="portal-confirm-password">{t("publicAccess.confirmNew")}</Label>
                <Input
                  id="portal-confirm-password"
                  type={showPassword ? "text" : "password"}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="mt-1"
                  data-testid="portal-reset-confirm"
                />
              </div>
              <Button
                type="submit"
                className="w-full bg-brand-green hover:bg-green-700"
                disabled={isLoading || !token}
                data-testid="portal-reset-submit"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="me-2 h-4 w-4 animate-spin" />
                    {t("portalRecovery.updating")}
                  </>
                ) : (
                  t("portalRecovery.update")
                )}
              </Button>
              <p className="text-center text-sm text-gray-500">
                <Link href={cfg.loginHref} className="text-brand-green hover:underline">
                  {t("publicAccess.loginBack")}
                </Link>
              </p>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
