import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { formatRegionalNumber } from "@/lib/regionalFormatting";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, CheckCircle2, ExternalLink, Loader2, Upload } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth-context";
import {
  buildBusinessProfileSaveBody,
  type BusinessProfileResponse,
} from "@shared/businessProfileSchema";
import {
  BUSINESS_PROFILE_LOGO_ACCEPT,
  BUSINESS_PROFILE_LOGO_ERROR_CODE,
  publicBusinessProfileLogoErrorMessage,
  runBusinessProfileLogoUpload,
  xhrUploadBusinessProfileLogo,
  type BusinessProfileLogoUploadLock,
} from "@shared/businessProfileLogo";

async function readImageFile(file: File): Promise<string> {
  if (file.size > 2_000_000) {
    throw new Error("photoTooLarge");
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const base64String = reader.result as string;
      const base64Content = base64String.includes(",") ? base64String.split(",")[1] : base64String;
      if (base64Content.length > 2_800_000) {
        reject(new Error("processedTooLarge"));
        return;
      }
      resolve(base64String);
    };
    reader.onerror = () => reject(new Error("Failed to read image"));
    reader.readAsDataURL(file);
  });
}

function profileInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
  return (parts[0]?.charAt(0) || "W").toUpperCase();
}

function businessProfileSaveMessage(t: TFunction, payload: {
  fieldErrors?: Record<string, unknown>;
  error?: string | Record<string, unknown>;
} | null): string {
  const fields = payload?.fieldErrors ?? payload?.error;
  if (!fields || typeof fields !== "object") return t("accountSettings.saveFailed");
  const labels = {
    displayName: t("accountSettings.displayName"),
    businessName: t("accountSettings.company"),
    publicPhone: t("common.phone"),
    publicEmail: t("common.email"),
    publicWebsite: t("accountSettings.website"),
    aboutText: t("accountSettings.about"),
    companyLogo: t("accountSettings.logo"),
  };
  const invalid = Object.entries(labels).filter(([field]) => Object.prototype.hasOwnProperty.call(fields, field)).map(([, label]) => label);
  return invalid.length ? t("accountSettings.invalidFields", { fields: invalid.join(", ") }) : t("accountSettings.saveFailed");
}

export function BusinessProfileSettings() {
  const { t, i18n } = useTranslation();
  const { user, refreshSession } = useAuth();
  const queryClient = useQueryClient();
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const [displayName, setDisplayName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [publicPhone, setPublicPhone] = useState("");
  const [publicEmail, setPublicEmail] = useState("");
  const [publicWebsite, setPublicWebsite] = useState("");
  const [aboutText, setAboutText] = useState("");
  const [companyLogo, setCompanyLogo] = useState<string | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [logoProgress, setLogoProgress] = useState<number | null>(null);
  const dirtyRef = useRef(false);
  const logoUploadLock = useRef<BusinessProfileLogoUploadLock>({ inFlight: false });

  const { data: profile, isLoading, isError } = useQuery({
    queryKey: ["/api/business-profile"],
    queryFn: async () => {
      const res = await fetch("/api/business-profile", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load business profile");
      return res.json() as Promise<BusinessProfileResponse>;
    },
  });

  const hydrateFromProfile = useCallback((next: BusinessProfileResponse) => {
    setDisplayName(next.displayName || "");
    setBusinessName(next.businessName || "");
    setPublicPhone(next.publicPhone || "");
    setPublicEmail(next.publicEmail || "");
    setPublicWebsite(next.publicWebsite || "");
    setAboutText(next.aboutText || "");
    setCompanyLogo(next.companyLogo);
    setAvatarPreview(next.avatarUrl);
  }, []);

  useEffect(() => {
    if (!profile) return;
    if (dirtyRef.current) return;
    hydrateFromProfile(profile);
  }, [profile, hydrateFromProfile]);

  const updateAvatarMutation = useMutation({
    mutationFn: async (avatarUrl: string) => {
      const res = await fetch("/api/users/avatar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ avatarUrl }),
      });
      if (!res.ok) {
        throw new Error("Could not update avatar");
      }
      return res.json();
    },
    onSuccess: () => {
      void refreshSession();
      void queryClient.invalidateQueries({ queryKey: ["/api/business-profile"] });
      void queryClient.invalidateQueries({
        queryKey: ["/api/conversations"],
        predicate: ({ queryKey }) => queryKey[2] === "messages",
      });
      toast({ title: t("accountSettings.photoUpdated") });
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/business-profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(
          buildBusinessProfileSaveBody({
            displayName,
            businessName,
            publicPhone,
            publicEmail,
            publicWebsite,
            aboutText,
            companyLogo,
          }),
        ),
      }).catch(() => { throw new Error(t("accountSettings.saveFailed")); });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        throw new Error(businessProfileSaveMessage(t, payload));
      }
      return res.json() as Promise<BusinessProfileResponse>;
    },
    onSuccess: (saved) => {
      dirtyRef.current = false;
      hydrateFromProfile(saved);
      queryClient.setQueryData(["/api/business-profile"], saved);
      queryClient.invalidateQueries({ queryKey: ["/api/business-profile"] });
      queryClient.invalidateQueries({ queryKey: ["/api/widget-settings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/ai/workspace-intelligence"] });
      toast({ title: t("accountSettings.profileSaved"), description: t("accountSettings.profileSavedHelp") });
    },
    onError: (error: Error) => {
      toast({ title: t("accountSettings.saveFailedTitle"), description: error.message, variant: "destructive" });
    },
  });

  const handleAvatarChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await readImageFile(file);
        await updateAvatarMutation.mutateAsync(dataUrl);
        setAvatarPreview(dataUrl);
      } catch (error) {
        toast({
          title: t("accountSettings.uploadFailed"),
          description: error instanceof Error && error.message === "photoTooLarge"
            ? t("accountSettings.photoTooLarge")
            : error instanceof Error && error.message === "processedTooLarge"
              ? t("accountSettings.processedTooLarge")
              : t("accountSettings.photoFailed"),
          variant: "destructive",
        });
      } finally {
        e.target.value = "";
      }
    },
    [t, updateAvatarMutation],
  );

  const handleLogoChange = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const prior = companyLogo;
    setLogoError(null);
    setLogoProgress(0);
    const result = await runBusinessProfileLogoUpload({
      file,
      priorLogoUrl: prior,
      lock: logoUploadLock.current,
      onProgress: (percent) => setLogoProgress(percent),
      uploadFn: (file, progress) => {
        if (!(file instanceof Blob)) throw new TypeError("Invalid logo file");
        return xhrUploadBusinessProfileLogo(file, progress);
      },
    });
    if (!result.ok) {
      if (!result.skipped) setLogoError(result.error);
      setCompanyLogo(prior);
      setLogoProgress(null);
      return;
    }
    dirtyRef.current = true;
    setCompanyLogo(result.logoUrl);
    setLogoProgress(null);
  }, [companyLogo]);

  const displayAvatar = avatarPreview || user?.avatarUrl || null;
  const initials = profileInitials(displayName || user?.name || "W");

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 sm:p-6 shadow-sm" dir={i18n.dir()} data-testid="business-profile-settings">
      <div className="flex items-center gap-3 mb-4 sm:mb-6">
        <div className="h-9 w-9 sm:h-10 sm:w-10 bg-indigo-50 rounded-lg flex items-center justify-center flex-shrink-0">
          <Building2 className="h-4 w-4 sm:h-5 sm:w-5 text-indigo-600" />
        </div>
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-bold text-gray-900">{t("accountSettings.profile")}</h2>
          <p className="text-xs sm:text-sm text-gray-500">
            {t("accountSettings.profileHelp")}
          </p>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-gray-500 py-6">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("accountSettings.loadingProfile")}
        </div>
      ) : isError && !profile ? (
        <p role="alert" className="py-6 text-sm text-destructive">{t("accountSettings.loadFailed")}</p>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row gap-6">
            <div className="space-y-2">
              <Label className="text-sm font-medium">{t("accountSettings.photo")}</Label>
              <div className="flex items-center gap-3">
                <div className="relative">
                  {displayAvatar ? (
                    <img src={displayAvatar} alt="" className="h-16 w-16 rounded-full object-cover border-2 border-white shadow-sm" />
                  ) : (
                    <div className="h-16 w-16 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 text-xl font-bold border-2 border-white shadow-sm">
                      {initials}
                    </div>
                  )}
                  {updateAvatarMutation.isPending && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/40 rounded-full">
                      <Loader2 className="h-5 w-5 text-white animate-spin" />
                    </div>
                  )}
                </div>
                <div>
                  <Button type="button" variant="outline" size="sm" onClick={() => avatarInputRef.current?.click()}>
                    <Upload className="h-3.5 w-3.5 me-1.5" />
                    {t("accountSettings.uploadPhoto")}
                  </Button>
                  <input ref={avatarInputRef} type="file" className="hidden" accept="image/*" onChange={handleAvatarChange} />
                </div>
              </div>
            </div>

            <div className="space-y-2 flex-1">
              <Label className="text-sm font-medium">{t("accountSettings.logo")}</Label>
              <div className="flex flex-wrap items-center gap-3">
                {companyLogo ? (
                  <img src={companyLogo} alt="" className="h-12 max-w-[140px] object-contain border border-gray-100 rounded-md p-1 bg-white" />
                ) : (
                  <div className="h-12 w-12 rounded-md bg-slate-100 flex items-center justify-center text-slate-500 text-sm font-bold">W</div>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => logoInputRef.current?.click()}
                  disabled={logoProgress !== null}
                  data-testid="button-business-profile-logo-upload"
                >
                  {logoProgress !== null ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 me-1.5 animate-spin" />
                      {t("accountSettings.uploadProgress", { progress: formatRegionalNumber(logoProgress / 100, i18n.language, { style: "percent" }) })}
                    </>
                  ) : (
                    <>
                      <Upload className="h-3.5 w-3.5 me-1.5" />
                      {companyLogo ? t("accountSettings.replaceLogo") : t("accountSettings.uploadLogo")}
                    </>
                  )}
                </Button>
                {companyLogo && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-gray-500"
                    disabled={logoProgress !== null}
                    onClick={() => {
                      dirtyRef.current = true;
                      setLogoError(null);
                      setCompanyLogo(null);
                    }}
                    data-testid="button-business-profile-logo-remove"
                  >
                    {t("accountSettings.remove")}
                  </Button>
                )}
                <input
                  ref={logoInputRef}
                  type="file"
                  className="hidden"
                  accept={BUSINESS_PROFILE_LOGO_ACCEPT}
                  onChange={handleLogoChange}
                  data-testid="input-business-profile-logo-file"
                />
              </div>
              {logoProgress !== null && (
                <div className="h-1.5 w-full max-w-xs rounded-full bg-slate-100 overflow-hidden" data-testid="business-profile-logo-progress">
                  <div className="h-full bg-indigo-500 transition-all" style={{ width: `${logoProgress}%` }} />
                </div>
              )}
              {logoError && (
                <p className="text-xs text-destructive" data-testid="business-profile-logo-error">{logoError === publicBusinessProfileLogoErrorMessage(BUSINESS_PROFILE_LOGO_ERROR_CODE.TOO_LARGE) ? t("accountSettings.logoTooLarge")
                  : logoError === publicBusinessProfileLogoErrorMessage(BUSINESS_PROFILE_LOGO_ERROR_CODE.UNAUTHORIZED) ? t("accountSettings.logoSignIn")
                  : logoError === publicBusinessProfileLogoErrorMessage(BUSINESS_PROFILE_LOGO_ERROR_CODE.STORAGE_UNAVAILABLE) ? t("accountSettings.logoStorage")
                  : logoError === publicBusinessProfileLogoErrorMessage(BUSINESS_PROFILE_LOGO_ERROR_CODE.INVALID_TYPE) || logoError === publicBusinessProfileLogoErrorMessage(BUSINESS_PROFILE_LOGO_ERROR_CODE.NO_FILE)
                    ? t("accountSettings.logoInvalid") : t("accountSettings.uploadFailed")}</p>
              )}
              <p className="text-xs text-gray-500">Shown on public listing page headers. JPG, PNG, or WebP up to 5 MB. W logo is used if none is uploaded.</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="bp-display-name">{t("accountSettings.displayName")}</Label>
              <Input
                id="bp-display-name"
                value={displayName}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setDisplayName(e.target.value);
                }}
                placeholder={user?.name || t("accountSettings.yourName")}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="bp-business-name">{t("accountSettings.company")}</Label>
              <Input
                id="bp-business-name"
                value={businessName}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setBusinessName(e.target.value);
                }}
                placeholder={t("accountSettings.companyExample")}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="bp-phone">{t("common.phone")}</Label>
              <Input
                id="bp-phone"
                dir="ltr"
                value={publicPhone}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setPublicPhone(e.target.value);
                }}
                placeholder="+1 555-0100"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="bp-email">{t("common.email")}</Label>
              <Input
                id="bp-email"
                dir="ltr"
                type="email"
                value={publicEmail}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setPublicEmail(e.target.value);
                }}
                placeholder={user?.email || "you@agency.com"}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="bp-website">{t("accountSettings.website")}</Label>
              <Input
                id="bp-website"
                dir="ltr"
                value={publicWebsite}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setPublicWebsite(e.target.value);
                }}
                placeholder="https://yourcompany.com"
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="bp-about">{t("accountSettings.about")}</Label>
              <Textarea
                id="bp-about"
                value={aboutText}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setAboutText(e.target.value);
                }}
                placeholder={t("accountSettings.aboutPlaceholder")}
                rows={3}
              />
            </div>
          </div>

          <div className="rounded-lg border border-gray-200 bg-gray-50/80 p-4 space-y-2">
            <p className="text-sm font-medium text-gray-900">{t("accountSettings.scheduleShowing")}</p>
            {profile?.calendlyConnected ? (
              <div className="flex items-start gap-2 text-sm text-gray-700">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                <div>
                  <p>
                    {t("accountSettings.connected")}
                    {profile.calendlyEventTypeName ? (
                      <> — <span className="font-medium">{profile.calendlyEventTypeName}</span></>
                    ) : null}
                  </p>
                  <p className="text-xs text-gray-500 mt-1">
                    {t("accountSettings.calendlyConnectedHelp")}
                  </p>
                </div>
              </div>
            ) : (
              <div className="text-sm text-gray-600 space-y-2">
                <p>{t("accountSettings.calendlyConnectHelp")}</p>
                <Button asChild variant="outline" size="sm">
                  <Link href="/app/integrations">
                    {t("accountSettings.connectInIntegrations")}
                    <ExternalLink className="h-3.5 w-3.5 ms-1.5" />
                  </Link>
                </Button>
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <Button
              type="button"
              className="bg-brand-green hover:bg-brand-dark"
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending || logoProgress !== null}
              data-testid="button-save-business-profile"
            >
              {saveMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 me-2 animate-spin" />
                  {t("accountSettings.saving")}
                </>
              ) : (
                t("accountSettings.saveProfile")
              )}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
