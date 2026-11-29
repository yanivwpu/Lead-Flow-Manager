import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requiredSheetFields, sheetFields, type SheetMapping, type SheetPreview } from "@shared/inventory/googleSheetsInventory";

const endpoint = "/api/inventory/google-sheets";
type Connection = {
  available: boolean;
  status: string;
  dataset?: { spreadsheetId: string; tabId: number; mapping: SheetMapping };
};
type Tab = { id: number; title: string };

async function sheetsRequest<T>(path = "", body?: object, method = body ? "POST" : "GET"): Promise<T> {
  const response = await fetch(endpoint + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.code ?? (response.status === 403 ? "accessRequired" : "unexpected"));
  return data;
}

export function GoogleSheetsInventoryCard() {
  const { t } = useTranslation();
  const fieldLabels: Record<string, string> = {
    id: t("rgeSheets.fields.id"),
    title: t("rgeSheets.fields.title"),
    transaction: t("rgeSheets.fields.transaction"),
    type: t("rgeSheets.fields.type"),
    status: t("rgeSheets.fields.status"),
    price: t("rgeSheets.fields.price"),
    currency: t("rgeSheets.fields.currency"),
    period: t("rgeSheets.fields.period"),
    address: t("rgeSheets.fields.address"),
    city: t("rgeSheets.fields.city"),
    neighborhood: t("rgeSheets.fields.neighborhood"),
    region: t("rgeSheets.fields.region"),
    postal: t("rgeSheets.fields.postal"),
    country: t("rgeSheets.fields.country"),
    beds: t("rgeSheets.fields.beds"),
    baths: t("rgeSheets.fields.baths"),
    size: t("rgeSheets.fields.size"),
    sizeUnit: t("rgeSheets.fields.sizeUnit"),
    lot: t("rgeSheets.fields.lot"),
    lotUnit: t("rgeSheets.fields.lotUnit"),
    year: t("rgeSheets.fields.year"),
    amenities: t("rgeSheets.fields.amenities"),
    description: t("rgeSheets.fields.description"),
    latitude: t("rgeSheets.fields.latitude"),
    longitude: t("rgeSheets.fields.longitude"),
    primaryImage: t("rgeSheets.fields.primaryImage"),
    images: t("rgeSheets.fields.images"),
    url: t("rgeSheets.fields.url"),
    updated: t("rgeSheets.fields.updated"),
  };
  const statusLabels: Record<string, string> = {
    disconnected: t("rgeSheets.status.disconnected"),
    disconnected_by_user: t("rgeSheets.status.disconnected_by_user"),
    configuring: t("rgeSheets.status.configuring"),
    connected: t("rgeSheets.status.connected"),
    error: t("rgeSheets.status.error"),
  };
  const issueLabels: Record<string, string> = {
    missing: t("rgeSheets.issues.missing"),
    duplicate: t("rgeSheets.issues.duplicate"),
    status: t("rgeSheets.issues.status"),
    transaction: t("rgeSheets.issues.transaction"),
    currency: t("rgeSheets.issues.currency"),
    period: t("rgeSheets.issues.period"),
    number: t("rgeSheets.issues.number"),
    unit: t("rgeSheets.issues.unit"),
    url: t("rgeSheets.issues.url"),
    date: t("rgeSheets.issues.date"),
    length: t("rgeSheets.issues.length"),
  };
  const severityLabels: Record<string, string> = {
    warning: t("rgeSheets.severity.warning"),
    error: t("rgeSheets.severity.error"),
  };
  const transactionLabels: Record<string, string> = {
    sale: t("rgeSheets.transaction.sale"),
    rent: t("rgeSheets.transaction.rent"),
  };
  const listingStatusLabels: Record<string, string> = {
    active: t("rgeSheets.listingStatus.active"),
    coming_soon: t("rgeSheets.listingStatus.coming_soon"),
    pending: t("rgeSheets.listingStatus.pending"),
    sold: t("rgeSheets.listingStatus.sold"),
    inactive: t("rgeSheets.listingStatus.inactive"),
    off_market: t("rgeSheets.listingStatus.off_market"),
  };
  const periodLabels: Record<string, string> = {
    day: t("rgeSheets.period.day"),
    week: t("rgeSheets.period.week"),
    month: t("rgeSheets.period.month"),
    year: t("rgeSheets.period.year"),
  };
  const errorLabels: Record<string, string> = {
    accessRequired: t("rgeSheets.errors.accessRequired"),
    oauthUnavailable: t("rgeSheets.errors.oauthUnavailable"),
    invalidInput: t("rgeSheets.errors.invalidInput"),
    invalidState: t("rgeSheets.errors.invalidState"),
    authorizationCancelled: t("rgeSheets.errors.authorizationCancelled"),
    scopeRequired: t("rgeSheets.errors.scopeRequired"),
    reconnectRequired: t("rgeSheets.errors.reconnectRequired"),
    invalidUrl: t("rgeSheets.errors.invalidUrl"),
    sheetAccess: t("rgeSheets.errors.sheetAccess"),
    tabMissing: t("rgeSheets.errors.tabMissing"),
    mappingRequired: t("rgeSheets.errors.mappingRequired"),
    sheetTooLarge: t("rgeSheets.errors.sheetTooLarge"),
    googleUnavailable: t("rgeSheets.errors.googleUnavailable"),
    previewChanged: t("rgeSheets.errors.previewChanged"),
    noValidRows: t("rgeSheets.errors.noValidRows"),
    unexpected: t("rgeSheets.errors.unexpected"),
  };
  const [connection, setConnection] = useState<Connection>();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [tabId, setTabId] = useState<number>();
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<SheetMapping>({});
  const [result, setResult] = useState<{ preview: SheetPreview; proof: string }>();
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const fieldLabel = (field: string) => fieldLabels[field];

  useEffect(() => {
    let current = true;
    const location = new URL(window.location.href);
    const returned = location.searchParams.get("sheets");
    if (returned) {
      location.searchParams.delete("sheets");
      window.history.replaceState(window.history.state, "", location);
      setOpen(true);
      if (returned !== "authorized") setError(returned);
    }
    sheetsRequest<Connection>().then(data => {
      if (!current) return;
      setConnection(data);
      if (data.status === "configuring") setOpen(true);
      if (data.dataset) setUrl("https://docs.google.com/spreadsheets/d/" + data.dataset.spreadsheetId + "/edit");
    }).catch(reason => { if (current) setError(reason.message); });
    return () => { current = false; };
  }, []);

  async function act(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await task();
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : "unexpected";
      setError(code);
      if (code === "reconnectRequired" || code === "scopeRequired") {
        setConnection(value => value && { ...value, status: "error" });
        resetPreview();
      }
      if (code === "previewChanged") resetPreview();
    } finally {
      setBusy(false);
    }
  }

  function resetPreview() {
    setResult(undefined);
    setAuthorized(false);
  }

  function resetTab() {
    setTabId(undefined);
    setHeaders([]);
    setMapping({});
    resetPreview();
  }

  function download() {
    const columns = sheetFields.map(field => '"' + fieldLabel(field).replaceAll('"', '""') + '"');
    const objectUrl = URL.createObjectURL(new Blob(["\uFEFF", columns.join(","), "\r\n"], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = "rge-property-inventory.csv";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  const canRead = connection?.status === "connected" || connection?.status === "configuring";
  if (!connection && (!error || error === "accessRequired")) return null;

  return (
    <div className="mb-4 rounded-lg border p-3" data-testid="rge-google-sheets">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{t("rgeSheets.title")}</h3>
          <p className="text-sm text-muted-foreground">{t("rgeSheets.description")}</p>
          {connection && <p className="text-xs text-muted-foreground">{statusLabels[connection.status]}</p>}
        </div>
        <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t("rgeSheets.close") : t("rgeSheets.setup")}
        </Button>
      </div>
      {open && (
        <fieldset disabled={busy} className="mt-3 min-w-0 space-y-3 border-t pt-3" aria-busy={busy}>
          <p className="text-sm">{t("rgeSheets.permission")}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={!connection?.available} onClick={() => act(async () => {
              const data = await sheetsRequest<{ url: string }>("/oauth", {});
              window.location.assign(data.url);
            })}>{canRead || connection?.status === "error" ? t("rgeSheets.reconnect") : t("rgeSheets.connect")}</Button>
            {canRead || connection?.status === "error" ? (
              <Button type="button" size="sm" variant="outline" onClick={() => act(async () => {
                await sheetsRequest("", undefined, "DELETE");
                setConnection(value => value && { ...value, status: "disconnected_by_user", dataset: undefined });
                setUrl("");
                setTabs([]);
                resetTab();
              })}>{t("rgeSheets.disconnect")}</Button>
            ) : null}
            <Button type="button" size="sm" variant="outline" onClick={download}>{t("rgeSheets.download")}</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => act(async () => {
              await navigator.clipboard.writeText(sheetFields.map(fieldLabel).join("\t"));
              setMessage("copied");
            })}>{t("rgeSheets.copy")}</Button>
          </div>
          {connection && !connection.available && <p className="text-sm">{t("rgeSheets.errors.oauthUnavailable")}</p>}
          <p className="text-xs text-muted-foreground">{t("rgeSheets.templateHelp")}</p>
          {canRead && (
            <>
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-48 flex-1 space-y-1 text-sm">
                  <span>{t("rgeSheets.url")}</span>
                  <Input dir="ltr" type="url" value={url} onChange={event => { setUrl(event.target.value); setTabs([]); resetTab(); }} />
                </label>
                <Button type="button" size="sm" disabled={!url.trim()} onClick={() => act(async () => {
                  resetTab();
                  const data = await sheetsRequest<{ tabs: Tab[] }>("/tabs", { url });
                  setTabs(data.tabs);
                  if (!data.tabs.length) setError("tabMissing");
                })}>{t("rgeSheets.loadTabs")}</Button>
              </div>
              {tabs.length > 0 && (
                <label className="grid gap-1 text-sm">
                  {t("rgeSheets.tab")}
                  <select className="rounded-md border bg-background p-2" value={tabId ?? ""} onChange={event => {
                    const selected = event.target.value;
                    resetTab();
                    if (!selected) return;
                    const id = Number(selected);
                    void act(async () => {
                      const data = await sheetsRequest<{ headers: string[]; mapping: SheetMapping }>("/headers", { url, tabId: id });
                      const stored = connection.dataset;
                      const previous = stored && url.trim().startsWith("https://docs.google.com/spreadsheets/d/" + stored.spreadsheetId + "/") &&
                        stored.tabId === id ? stored.mapping : {};
                      setTabId(id);
                      setHeaders(data.headers);
                      setMapping(Object.keys(previous).length ? previous : data.mapping);
                    });
                  }}>
                    <option value="">{t("rgeSheets.chooseTab")}</option>
                    {tabs.map(tab => <option key={tab.id} value={tab.id}>{tab.title}</option>)}
                  </select>
                </label>
              )}
              {tabId !== undefined && (
                <>
                  <h4 className="text-sm font-semibold">{t("rgeSheets.mapping")}</h4>
                  <div className="grid max-h-60 gap-2 overflow-auto rounded-md border p-2 sm:grid-cols-2">
                    {sheetFields.map(field => (
                      <label key={field} className="grid min-w-0 gap-1 text-xs">
                        {fieldLabel(field)}{requiredSheetFields.includes(field) ? " *" : ""}
                        <select className="min-w-0 rounded-md border bg-background p-1" value={mapping[field] ?? ""} onChange={event => {
                          const value = event.target.value;
                          setMapping(previous => {
                            const next = { ...previous };
                            if (value === "") delete next[field];
                            else next[field] = Number(value);
                            return next;
                          });
                          resetPreview();
                        }}>
                          <option value="">{t("rgeSheets.unmapped")}</option>
                          {headers.map((header, index) => header && <option key={index} value={index}
                            disabled={sheetFields.some(other => other !== field && mapping[other] === index)}>
                            {index + 1} · {header}
                          </option>)}
                        </select>
                      </label>
                    ))}
                  </div>
                  <Button type="button" size="sm" disabled={requiredSheetFields.some(field => mapping[field] === undefined)}
                    onClick={() => act(async () => {
                      resetPreview();
                      setResult(await sheetsRequest("/preview", { url, tabId, mapping }));
                    })}>{t("rgeSheets.preview")}</Button>
                </>
              )}
            </>
          )}
          {result && (
            <div className="space-y-2 rounded-md border p-3 text-sm" aria-live="polite">
              <p>{t("rgeSheets.counts", {
                total: result.preview.total, valid: result.preview.valid,
                warnings: result.preview.warnings, invalid: result.preview.invalid,
              })}</p>
              {result.preview.duplicateCount > 0 && <p className="break-words">
                {t("rgeSheets.duplicates", { count: result.preview.duplicateCount })}{" "}
                {result.preview.duplicateIds.map((id, index) => <Fragment key={id}>{index > 0 && ", "}<bdi>{id}</bdi></Fragment>)}
              </p>}
              {result.preview.issues.length > 0 && <ul className="max-h-40 list-disc space-y-1 overflow-auto ps-5">
                {result.preview.issues.map((issue, index) => <li key={index}>
                  {t("rgeSheets.rowIssue", { row: issue.row, field: fieldLabel(issue.field), issue: issueLabels[issue.code],
                    severity: severityLabels[issue.severity] })}
                </li>)}
              </ul>}
              {result.preview.issues.length === 200 && <p>{t("rgeSheets.issueLimit")}</p>}
              {result.preview.samples.length > 0 && (
                <details>
                  <summary className="cursor-pointer">{t("rgeSheets.samples")}</summary>
                  <ul className="mt-2 space-y-1">
                    {result.preview.samples.map(sample => {
                      const address = sample.address as { line1?: string; city?: string; country?: string };
                      const money = sample.price as { amount: string; currency: string; rentalPeriod?: string } | undefined;
                      const details = sample.listingDetails as { listingTransactionType: "sale" | "rent" };
                      return <li key={String(sample.providerListingId)} className="break-words">
                        <bdi>{String(sample.providerListingId)}</bdi>
                        {sample.title ? <> · <bdi>{String(sample.title)}</bdi></> : null}
                        {" · " + transactionLabels[details.listingTransactionType] + " · " + listingStatusLabels[String(sample.status)]}
                        {[address.line1, address.city, address.country].filter(Boolean).map((part, index) => <Fragment key={index}> · <bdi>{part}</bdi></Fragment>)}
                        {money && <> · <bdi>{money.amount} {money.currency}</bdi>{money.rentalPeriod ? " / " + periodLabels[money.rentalPeriod] : ""}</>}
                      </li>;
                    })}
                  </ul>
                </details>
              )}
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={authorized} onChange={event => setAuthorized(event.target.checked)} />
                {t("rgeSheets.attest")}
              </label>
              <Button type="button" size="sm" disabled={!authorized || !result.preview.valid} onClick={() => act(async () => {
                const saved = await sheetsRequest<Pick<Connection, "status" | "dataset">>("/confirm", { url, tabId, mapping, authorization: true, proof: result.proof });
                resetPreview();
                setConnection(value => value && { ...value, ...saved });
                setMessage("saved");
              })}>{t("rgeSheets.confirm")}</Button>
            </div>
          )}
          {busy && <p role="status" className="text-sm">{t("rgeSheets.working")}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{Object.prototype.hasOwnProperty.call(errorLabels, error) ? errorLabels[error] : t("rgeSheets.errors.unexpected")}</p>}
          {message && <p role="status" className="text-sm">{message === "copied" ? t("rgeSheets.copied") : t("rgeSheets.saved")}</p>}
        </fieldset>
      )}
    </div>
  );
}
