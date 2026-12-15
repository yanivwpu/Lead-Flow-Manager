import { useTranslation } from "react-i18next";
import { normalizeUserLanguage } from "@shared/userLanguage";

export function ProspectAiGuideScreenshots() {
  const { t, i18n } = useTranslation();
  const locale = normalizeUserLanguage(i18n.resolvedLanguage ?? i18n.language) ?? "en";
  const views = [
    { id: "discover", label: t("prospectAiDiscovery.discover") },
    { id: "campaign", label: t("prospectAiDiscovery.campaign") },
  ];
  return (
    <div className="grid gap-4 text-start" dir={i18n.dir()}>
      {views.map(({ id, label }) => (
        <figure key={id} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <figcaption className="border-b border-slate-200 px-3 py-2 text-sm font-medium">{label}</figcaption>
          <img src={`/images/screenshots/prospect-guide/${id}-${locale}.webp`}
            alt={label} loading="lazy" className="block w-full" />
        </figure>
      ))}
    </div>
  );
}
