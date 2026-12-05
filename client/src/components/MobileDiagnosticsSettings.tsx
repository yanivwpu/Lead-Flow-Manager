import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  isMobileDiagnosticsActive, mobileDiagnosticsReport, startMobileDiagnostics, stopMobileDiagnostics,
} from "@/lib/mobileDiagnostics";

export function MobileDiagnosticsSettings() {
  const { t } = useTranslation();
  const [active, setActive] = useState(isMobileDiagnosticsActive);
  const [report, setReport] = useState("");
  const [unavailable, setUnavailable] = useState(false);

  return (
    <section className="rounded-xl border bg-white p-4 sm:p-6" aria-label={t("mobileDiagnostics.title")}>
      <h3 className="font-semibold">{t("mobileDiagnostics.title")}</h3>
      <p className="my-2 text-sm text-muted-foreground">{t("mobileDiagnostics.description")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => {
          if (!startMobileDiagnostics()) setUnavailable(true);
        }}>{t("mobileDiagnostics.start")}</Button>
        {active && (
          <>
            <Button type="button" variant="outline" onClick={() => {
              const result = mobileDiagnosticsReport();
              if (result) setReport(JSON.stringify(result, null, 2));
              else { setActive(false); setReport(""); setUnavailable(true); }
            }}>{t("mobileDiagnostics.report")}</Button>
            <Button type="button" variant="ghost" onClick={() => {
              stopMobileDiagnostics();
              setActive(false);
              setReport("");
            }}>{t("mobileDiagnostics.stop")}</Button>
          </>
        )}
      </div>
      {active && <p role="status" className="mt-2 text-sm">{t("mobileDiagnostics.active")}</p>}
      {unavailable && <p role="status" className="mt-2 text-sm">{t("mobileDiagnostics.unavailable")}</p>}
      {report && <textarea
        aria-label={t("mobileDiagnostics.report")}
        readOnly
        dir="ltr"
        value={report}
        onFocus={event => event.currentTarget.select()}
        className="mt-3 h-48 w-full rounded-md border p-2 font-mono text-xs"
      />}
    </section>
  );
}
