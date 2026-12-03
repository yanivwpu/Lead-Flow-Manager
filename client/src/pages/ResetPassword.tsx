import { useTranslation } from "react-i18next";
import { LanguageSelector } from "@/components/LanguageSelector";
import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { Lock, CheckCircle, XCircle, Eye, EyeOff } from "lucide-react";
import { NoIndexHelmet } from "@/components/NoIndexHelmet";

export function ResetPassword() {
  const { t, i18n } = useTranslation();
  const [, setLocation] = useLocation();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState<"missingToken" | "expiredToken" | "resetRetry" | "tooLong" | null>(null);
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tokenParam = params.get("token");
    if (!tokenParam) {
      setError("missingToken");
    } else {
      setToken(tokenParam);
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (password !== confirmPassword) {
      toast({
        title: t("publicAccess.mismatch"),
        description: t("publicAccess.mismatchHelp"),
        variant: "destructive"
      });
      return;
    }

    if (Array.from(password).length < 7) {
      toast({
        title: t("publicAccess.tooShort"),
        description: t("publicAccess.minLength"),
        variant: "destructive"
      });
      return;
    }

    setIsLoading(true);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password })
      });

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        const invalidToken = body?.error === "Invalid or expired reset token" || body?.error === "Reset token has expired";
        const reason = invalidToken
          ? "expiredToken"
          : body?.error === "Password must be at most 72 UTF-8 bytes" ? "tooLong" : "resetRetry";
        setError(reason);
        toast({
          title: t("publicAccess.resetFailed"),
          description: reason === "expiredToken" ? t("publicAccess.expiredToken")
            : reason === "tooLong" ? t("publicAccess.tooLong") : t("publicAccess.resetRetry"),
          variant: "destructive",
        });
        return;
      }

      setIsSuccess(true);
      toast({
        title: t("publicAccess.resetSuccess"),
        description: t("publicAccess.resetSuccessHelp")
      });

      setTimeout(() => setLocation("/"), 3000);
    } catch {
      setError("resetRetry");
      toast({
        title: t("publicAccess.resetFailed"),
        description: t("publicAccess.resetRetry"),
        variant: "destructive"
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (isSuccess) {
    return (
      <>
        <NoIndexHelmet />
      <div dir={i18n.dir()} className="min-h-screen flex items-center justify-center bg-gradient-to-br from-green-50 to-emerald-100 p-4">
        <div className="bg-white rounded-2xl shadow-xl p-8 w-full max-w-md text-center">
          <div className="h-16 w-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <CheckCircle className="h-8 w-8 text-emerald-600" />
          </div>
          <h1 className="text-2xl font-bold text-gray-900 mb-2">{t("publicAccess.resetDone")}</h1>
          <p className="text-gray-600 mb-6">{t("publicAccess.resetRedirect")}</p>
          <Button onClick={() => setLocation("/")} className="w-full bg-emerald-600 hover:bg-emerald-700" data-testid="button-go-to-login">
            {t("publicAccess.loginGo")}
          </Button>
        </div>
      </div>
      </>
    );
  }

  if (error && !token) {
    return (
      <>
        <NoIndexHelmet />
      <div dir={i18n.dir()} className="min-h-screen flex items-center justify-center bg-gradient-to-br from-red-50 to-red-100 p-4">
        <div className="bg-white rounded-2xl shadow-xl p-8 w-full max-w-md text-center">
          <div className="h-16 w-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <XCircle className="h-8 w-8 text-red-600" />
          </div>
          <h1 className="text-2xl font-bold text-gray-900 mb-2">{t("publicAccess.invalidLink")}</h1>
          <p className="text-gray-600 mb-6">{error === "missingToken" ? t("publicAccess.missingToken") : error === "expiredToken" ? t("publicAccess.expiredToken") : error === "tooLong" ? t("publicAccess.tooLong") : t("publicAccess.resetRetry")}</p>
          <Button onClick={() => setLocation("/")} className="w-full bg-gray-600 hover:bg-gray-700" data-testid="button-back-to-login">
            {t("publicAccess.loginBack")}
          </Button>
        </div>
      </div>
      </>
    );
  }

  return (
    <>
      <NoIndexHelmet />
    <div dir={i18n.dir()} className="min-h-screen flex items-center justify-center bg-gradient-to-br from-green-50 to-emerald-100 p-4">
      <div className="bg-white rounded-2xl shadow-xl p-8 w-full max-w-md">
        <div className="flex justify-end"><LanguageSelector /></div>
        <div className="text-center mb-8">
          <div className="h-16 w-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <Lock className="h-8 w-8 text-emerald-600" />
          </div>
          <h1 className="text-2xl font-bold text-gray-900">{t("auth.resetPassword")}</h1>
          <p className="text-gray-600 mt-2">{t("publicAccess.resetPrompt")}</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="password">{t("publicAccess.newPassword")}</Label>
            <div className="relative">
              <Input
                id="password"
                className="pe-10"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("publicAccess.enterNew")}
                required
                minLength={7}
                data-testid="input-new-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? t("publicAccess.hidePassword") : t("publicAccess.showPassword")}
                className="absolute end-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                data-testid="button-toggle-password"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirmPassword">{t("publicAccess.confirmPassword")}</Label>
            <Input
              id="confirmPassword"
              type={showPassword ? "text" : "password"}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder={t("publicAccess.confirmNew")}
              required
              minLength={6}
              data-testid="input-confirm-password"
            />
          </div>

          {error && token && (
            <p className="text-sm text-red-600 text-center">{error === "missingToken" ? t("publicAccess.missingToken") : error === "expiredToken" ? t("publicAccess.expiredToken") : error === "tooLong" ? t("publicAccess.tooLong") : t("publicAccess.resetRetry")}</p>
          )}

          <Button
            type="submit"
            className="w-full bg-emerald-600 hover:bg-emerald-700"
            disabled={isLoading}
            data-testid="button-reset-password"
          >
            {isLoading ? t("publicAccess.resetting") : t("auth.resetPassword")}
          </Button>
        </form>
      </div>
    </div>
    </>
  );
}
