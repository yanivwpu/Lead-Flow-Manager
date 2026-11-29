import { useTranslation } from "react-i18next";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { CheckCircle2, AlertCircle, Loader2, ExternalLink, Copy, Check, HelpCircle } from "lucide-react";
import { toast } from "@/hooks/use-toast";

interface ConnectMetaWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  onStartTour?: () => void;
}

type Step = "credentials" | "webhook" | "success";

export function ConnectMetaWizard({ open, onOpenChange, onSuccess, onStartTour }: ConnectMetaWizardProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>("credentials");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [verifyToken, setVerifyToken] = useState("");
  
  const [credentials, setCredentials] = useState({
    accessToken: "",
    phoneNumberId: "",
    businessAccountId: "",
    appSecret: "",
  });

  const handleConnect = async () => {
    setLoading(true);
    setError(false);

    try {
      const localVerifyToken =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID().replace(/-/g, "")
          : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
      const response = await fetch("/api/meta/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ ...credentials, webhookVerifyToken: localVerifyToken }),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(true);
        return;
      }

      setWebhookUrl(data.webhookUrl);
      setVerifyToken(localVerifyToken);
      setStep("webhook");
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = (text: string, setCopiedFn: (v: boolean) => void) => {
    navigator.clipboard.writeText(text);
    setCopiedFn(true);
    setTimeout(() => setCopiedFn(false), 2000);
  };

  const handleComplete = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/meta/status"] });
    setStep("success");
    setTimeout(() => {
      onOpenChange(false);
      onSuccess?.();
      setStep("credentials");
    }, 2000);
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !loading && onOpenChange(v)}>
      <DialogContent dir={i18n.dir()} className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader data-tour="connection-header">
          <div className="flex items-center justify-between">
            <DialogTitle className="flex items-center gap-2">
              {step === "success" ? (
                <><CheckCircle2 className="h-5 w-5 text-emerald-600" /> {t("integrationSettings.whatsappConnected")}</>
              ) : t("whatsappSettings.manualTitle")}
            </DialogTitle>
            {step !== "success" && onStartTour && (
              <Button 
                variant="ghost" 
                size="sm" 
                onClick={onStartTour}
                className="text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 gap-1"
              >
                <HelpCircle className="h-4 w-4" />
                {t("whatsappSettings.guide")}
              </Button>
            )}
          </div>
          <DialogDescription>
            {step === "credentials" && (
              <span className="text-gray-500">{t("whatsappSettings.manualPricing")}</span>
            )}
            {step === "webhook" && t("whatsappSettings.webhookSetup")}
          </DialogDescription>
        </DialogHeader>

        {step === "credentials" && (
          <div className="space-y-4 py-4">
            <div className="bg-blue-50 border border-blue-100 rounded-lg p-3">
              <p className="text-xs font-semibold text-blue-900 mb-1.5">{t("whatsappSettings.beforeConnect")}</p>
              <p className="text-[11px] text-blue-800 mb-2">{t("whatsappSettings.manualRequirements")}</p>
              <ul className="text-[11px] text-blue-700 space-y-0.5 ms-1">
                <li>• {t("whatsappSettings.metaBusiness")}</li>
                <li>• {t("whatsappSettings.waba")}</li>
                <li>• {t("whatsappSettings.metaApp")}</li>
                <li>• {t("whatsappSettings.permanentToken")}</li>
              </ul>
              <a 
                href="https://developers.facebook.com/docs/whatsapp/cloud-api/get-started" 
                target="_blank" 
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:text-blue-700 mt-2 font-medium"
                data-tour="meta-guide-btn"
              >
                Don't have these yet? View step-by-step guide <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            <div className="space-y-2" data-tour="access-token-field">
              <div className="flex items-center justify-between">
                <Label htmlFor="meta-permanentToken">{t("whatsappSettings.permanentToken")}</Label>
                <a 
                  href="https://developers.facebook.com/docs/whatsapp/business-management-api/get-started#system-user-access-tokens" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="text-[10px] text-blue-600 hover:underline"
                >
                  How to generate
                </a>
              </div>
              <Input dir="ltr"
                type="password"
                placeholder="EAAG..."
                id="meta-permanentToken"
                  value={credentials.accessToken}
                onChange={(e) => setCredentials({ ...credentials, accessToken: e.target.value })}
              />
              <p className="text-[10px] text-gray-500">
                {t("whatsappSettings.tokenHelp")}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2" data-tour="phone-id-field">
                <div className="flex items-center justify-between">
                  <Label htmlFor="meta-phoneId">{t("whatsappSettings.phoneId")}</Label>
                  <a 
                    href="https://developers.facebook.com/docs/whatsapp/cloud-api/get-started#phone-number" 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="text-[10px] text-blue-600 hover:underline"
                  >
                    {t("whatsappSettings.findField")}
                  </a>
                </div>
                <Input dir="ltr"
                  placeholder="123456789..."
                  id="meta-phoneId"
                  value={credentials.phoneNumberId}
                  onChange={(e) => setCredentials({ ...credentials, phoneNumberId: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="meta-businessId">{t("whatsappSettings.businessId")}</Label>
                  <a 
                    href="https://developers.facebook.com/docs/whatsapp/cloud-api/get-started#business-account-id" 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="text-[10px] text-blue-600 hover:underline"
                  >
                    {t("whatsappSettings.findField")}
                  </a>
                </div>
                <Input dir="ltr"
                  placeholder="123456789..."
                  id="meta-businessId"
                  value={credentials.businessAccountId}
                  onChange={(e) => setCredentials({ ...credentials, businessAccountId: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="meta-appSecret">
                {t("whatsappSettings.appSecret")} <span className="text-destructive">*</span>
              </Label>
              <Input dir="ltr"
                type="password"
                placeholder={t("whatsappSettings.appSecret")}
                id="meta-appSecret"
                  value={credentials.appSecret}
                onChange={(e) => setCredentials({ ...credentials, appSecret: e.target.value })}
                data-testid="input-meta-app-secret"
              />
              <p className="text-xs text-muted-foreground">
                {t("whatsappSettings.appSecretHelp")}
              </p>
            </div>
            {error && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{t("integrationSettings.connectionFailed")}</AlertDescription></Alert>}
            <Button
              className="w-full"
              onClick={handleConnect}
              disabled={loading || !credentials.accessToken || !credentials.phoneNumberId || !credentials.appSecret}
              data-tour="test-connection-btn"
              data-testid="button-meta-connect"
            >
              {loading && <Loader2 className="me-2 h-4 w-4 animate-spin" />} Connect API
            </Button>
          </div>
        )}

        {step === "webhook" && (
          <div className="space-y-4 py-4" data-tour="webhook-section">
            <div className="space-y-2">
              <Label>{t("integrationSettings.webhookUrl")}</Label>
              <div className="flex gap-2">
                <Input dir="ltr" value={webhookUrl} readOnly className="font-mono text-xs" />
                <Button variant="outline" size="icon" aria-label={t("integrationSettings.copyUrl")} onClick={() => handleCopy(webhookUrl, setCopied)}>
                  {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label>{t("whatsappSettings.verifyToken")}</Label>
              <div className="flex gap-2">
                <Input dir="ltr" value={verifyToken} readOnly className="font-mono text-xs" />
                <Button variant="outline" size="icon" aria-label={t("whatsappSettings.copyVerify")} onClick={() => handleCopy(verifyToken, setTokenCopied)}>
                  {tokenCopied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
            </div>
            <Button className="w-full" onClick={handleComplete}>{t("whatsappSettings.manualComplete")}</Button>
          </div>
        )}

        {step === "success" && (
          <div className="flex flex-col items-center justify-center py-8 gap-4">
            <CheckCircle2 className="h-12 w-12 text-emerald-600" />
            <p className="text-center font-medium">{t("whatsappSettings.ready")}</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
