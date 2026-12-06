import type { SheetsInventorySyncView, SheetsSyncAction } from "@shared/inventory/googleSheetsSync";
import { closeSheetsEditor, updateSheetsDraft, useSheetsEditorDraft, type SheetsEditorScope } from "@/lib/rgeSheetsEditorSession";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requiredSheetFields, sheetFields, type SheetMapping } from "@shared/inventory/googleSheetsInventory";

const endpoint = "/api/inventory/google-sheets";
export type SheetsConnection = {
  workspaceId: string;
  available: boolean;
  status: string;
  dataset?: { spreadsheetId: string; tabId: number; mapping: SheetMapping; title?: string };
  sync?: SheetsInventorySyncView;
};
type Tab = { id: number; title: string };

async function sheetsRequest<T>(path = "", body?: object, method = body ? "POST" : "GET", workspaceId?: string): Promise<T> {
  const response = await fetch(endpoint + path, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}),
      ...(workspaceId ? { "X-RGE-Sheets-Workspace": workspaceId } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.code ?? (response.status === 403 ? "accessRequired" : "unexpected"));
  return data;
}

export async function requestSheetsSync(connection: SheetsConnection, action: SheetsSyncAction) {
  return sheetsRequest<{ sync: SheetsInventorySyncView }>("/sync", { action }, "POST", connection.workspaceId);
}

export async function fetchSheetsConnection({ signal }: { signal: AbortSignal }): Promise<SheetsConnection | null> {
  const response = await fetch(endpoint, { cache: "no-store", signal });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error("Sheets connection unavailable");
  const data: SheetsConnection = await response.json();
  if (!data?.workspaceId || typeof data.available !== "boolean" || typeof data.status !== "string") {
    throw new Error("Invalid Sheets connection");
  }
  return data;
}

export function GoogleSheetsInventoryCard({ connection, onConnectionChange, scope, embedded }: {
  connection: SheetsConnection;
  onConnectionChange: (connection: SheetsConnection) => void;
  scope: SheetsEditorScope;
  embedded: boolean;
}) {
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
    publicShare: t("rgeSheets.fields.publicShare"),
    publicDetails: t("rgeSheets.fields.publicDetails"),
    publicPhotos: t("rgeSheets.fields.publicPhotos"),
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
  const draft = useSheetsEditorDraft(scope);
  if (!draft) return null;
  const { url, tabs, tabId, headers, mapping, result, authorized, busy, message, error } = draft;
  const update = (patch: Partial<typeof draft>) => updateSheetsDraft(scope, patch);
  const fieldLabel = (field: string) => fieldLabels[field];

  function request<T>(path = "", body?: object, method?: string) {
    return sheetsRequest<T>(path, body, method, connection.workspaceId);
  }

  async function act(task: () => Promise<void>) {
    update({ busy: true, error: "", message: "" });
    try {
      await task();
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : "unexpected";
      update({ error: code });
      if (code === "reconnectRequired" || code === "scopeRequired") {
        onConnectionChange({ ...connection, status: "error" });
        resetPreview();
      }
      if (code === "previewChanged") resetPreview();
      if (code === "workspaceChanged" || code === "accessRequired") closeSheetsEditor(scope);
    } finally {
      update({ busy: false });
    }
  }

  function resetPreview() {
    update({ result: undefined, authorized: false });
  }

  function resetTab() {
    update({ tabId: undefined, headers: [], mapping: {}, result: undefined, authorized: false });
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
  return (
    <div className={embedded ? undefined : "rounded-lg border border-gray-200 bg-white p-3"} data-testid="rge-google-sheets">
      {!embedded && <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("rgeSheets.title")}</h3>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => closeSheetsEditor(scope)}>
          {t("rgeSheets.close")}
        </Button>
      </div>}
      <fieldset disabled={busy} className="mt-3 min-w-0 space-y-3 border-t pt-3" aria-busy={busy}>
        <p className="text-sm">{t("rgeSheets.permission")}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={!connection?.available} onClick={() => act(async () => {
            const data = await request<{ url: string }>("/oauth", {});
            window.location.assign(data.url);
          })}>{canRead || connection?.status === "error" ? t("rgeSheets.reconnect") : t("rgeSheets.connect")}</Button>
          {canRead || connection?.status === "error" ? (
            <Button type="button" size="sm" variant="outline" onClick={() => act(async () => {
              await request("", undefined, "DELETE");
              onConnectionChange({ ...connection, status: "disconnected_by_user", dataset: undefined, sync: undefined });
              update({ url: "" });
              update({ tabs: [] });
              resetTab();
            })}>{t("rgeSheets.disconnect")}</Button>
          ) : null}
          <Button type="button" size="sm" variant="outline" onClick={download}>{t("rgeSheets.download")}</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => act(async () => {
            await navigator.clipboard.writeText(sheetFields.map(fieldLabel).join("\t"));
            update({ message: "copied" });
          })}>{t("rgeSheets.copy")}</Button>
        </div>
        {connection && !connection.available && <p className="text-sm">{t("rgeSheets.errors.oauthUnavailable")}</p>}
        <p className="text-xs text-muted-foreground">{t("rgeSheets.copyHelp")}</p>
        <p className="text-xs text-muted-foreground">{t("rgeSheets.templateHelp")}</p>
        {canRead && (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-48 flex-1 space-y-1 text-sm">
                <span>{t("rgeSheets.url")}</span>
                <Input dir="ltr" type="url" value={url} onChange={event => { update({ url: event.target.value, tabs: [] }); resetTab(); }} />
              </label>
              <Button type="button" size="sm" disabled={!url.trim()} onClick={() => act(async () => {
                resetTab();
                const data = await request<{ tabs: Tab[] }>("/tabs", { url });
                update({ tabs: data.tabs });
                if (!data.tabs.length) update({ error: "tabMissing" });
              })}>{t("rgeSheets.loadTabs")}</Button>
            </div>
            {tabs.length > 0 && (
              <label className="grid gap-1 text-sm">
                {t("rgeSheets.tab")}
                <select aria-label={t("rgeSheets.tab")} className="rounded-md border bg-background p-2" value={tabId ?? ""} onChange={event => {
                  const selected = event.target.value;
                  resetTab();
                  if (!selected) return;
                  const id = Number(selected);
                  void act(async () => {
                    const data = await request<{ headers: string[]; mapping: SheetMapping }>("/headers", { url, tabId: id });
                    const stored = connection.dataset;
                    const previous = stored && url.trim().startsWith("https://docs.google.com/spreadsheets/d/" + stored.spreadsheetId + "/") &&
                      stored.tabId === id ? stored.mapping : {};
                    update({ tabId: id, headers: data.headers, mapping: Object.keys(previous).length ? previous : data.mapping });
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
                      <select aria-label={fieldLabel(field)} className="min-w-0 rounded-md border bg-background p-1" value={mapping[field] ?? ""} onChange={event => {
                        const value = event.target.value;
                        updateSheetsDraft(scope, ({ mapping }) => {
                          const next = { ...mapping };
                          if (value === "") delete next[field];
                          else next[field] = Number(value);
                          return { mapping: next };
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
                    update({ result: await request("/preview", { url, tabId, mapping }) });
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
              <input type="checkbox" checked={authorized} onChange={event => update({ authorized: event.target.checked })} />
              {t("rgeSheets.attest")}
            </label>
            <Button type="button" size="sm" disabled={!authorized || !result.preview.valid} onClick={() => act(async () => {
              const replacing = !!connection.dataset && (connection.dataset.tabId !== tabId ||
                new URL(url).pathname.split("/")[3] !== connection.dataset.spreadsheetId);
              const replaceDataset = replacing && window.confirm(t("rgeSheets.replaceDataset"));
              if (replacing && !replaceDataset) return;
              const saved = await request<Pick<SheetsConnection, "status" | "dataset" | "sync">>(
                "/confirm", { url, tabId, mapping, authorization: true, proof: result.proof, replaceDataset },
              );
              resetPreview();
              onConnectionChange({ ...connection, ...saved });
              update({ message: "saved" });
            })}>{t("rgeSheets.confirm")}</Button>
          </div>
        )}
        {busy && <p role="status" className="text-sm">{t("rgeSheets.working")}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{Object.prototype.hasOwnProperty.call(errorLabels, error) ? errorLabels[error] : t("rgeSheets.errors.unexpected")}</p>}
        {message && <p role="status" className="text-sm">{message === "copied" ? t("rgeSheets.copied") : t("rgeSheets.saved")}</p>}
      </fieldset>
    </div>
  );
}
