import {
  requiredSheetFields, sheetColumns, sheetFields,
  type SheetField, type SheetIssue, type SheetMapping, type SheetPreview,
} from "@shared/inventory/googleSheetsInventory";

function key(value: string) {
  return value.normalize("NFKD").replace(/\p{Mark}/gu, "").toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu, "");
}

export function detectSheetMapping(headers: string[]): SheetMapping {
  const keys = headers.map(key);
  const mapping: SheetMapping = {};
  for (const field of sheetFields) {
    const matches = keys.flatMap((header, index) =>
      sheetColumns[field].some(alias => key(alias) === header) ? [index] : [],
    );
    if (matches.length === 1 && !Object.values(mapping).includes(matches[0])) mapping[field] = matches[0];
  }
  return mapping;
}

const statuses = {
  active: ["active", "available", "activo", "disponible", "פעיל", "זמין"],
  coming_soon: ["coming soon", "próximamente", "בקרוב"],
  pending: ["pending", "pendiente", "ממתין"],
  sold: ["sold", "vendido", "נמכר"],
  inactive: ["inactive", "inactivo", "לא פעיל"],
  off_market: ["off market", "rented", "unavailable", "alquilado", "no disponible", "fuera del mercado", "הושכר", "לא זמין"],
};
const transactions = {
  sale: ["sale", "for sale", "venta", "מכירה", "למכירה"],
  rent: ["rent", "for rent", "rental", "alquiler", "arriendo", "השכרה", "להשכרה"],
};
const periods = {
  day: ["day", "daily", "día", "diario", "יום", "יומי"],
  week: ["week", "weekly", "semana", "semanal", "שבוע", "שבועי"],
  month: ["month", "monthly", "mes", "mensual", "חודש", "חודשי"],
  year: ["year", "yearly", "annual", "año", "anual", "שנה", "שנתי"],
};
const units = { sqft: ["sqft", "ft2", "square feet", "pies cuadrados", "רגל רבועה"], sqm: ["sqm", "m2", "metros cuadrados", "מ״ר"] };

function choice<T extends string>(value: string, options: Record<T, string[]>): T | undefined {
  return (Object.keys(options) as T[]).find(option => options[option].some(alias => key(alias) === key(value)));
}

const currencies = new Set((Intl as typeof Intl & { supportedValuesOf(key: "currency"): string[] }).supportedValuesOf("currency"));
const decimal = /^-?\d+(?:\.\d+)?$/;

function safeLink(raw: string) {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    // Preview only returns text. Media fetching needs its own network boundary.
    return url.protocol === "https:" && !url.username && !url.password &&
      !url.port && /[a-z]/.test(host) && host.includes(".") &&
      !host.includes(":") && !/^\d+\.\d+\.\d+\.\d+$/.test(host) &&
      !/\.(?:localhost|local|internal|test|invalid|example|onion)$/.test(host);
  } catch {
    return false;
  }
}

export function previewSheetRows(
  rows: Partial<Record<SheetField, unknown>>[],
  collect?: (id: string, valid: Record<string, unknown> | null) => void,
): SheetPreview {
  const result: SheetPreview = { total: 0, valid: 0, warnings: 0, invalid: 0, duplicateIds: [], duplicateCount: 0, issues: [], samples: [] };
  const ids = new Map<string, number>();
  const read = (row: Partial<Record<SheetField, unknown>>, field: SheetField) => String(row[field] ?? "").trim();
  for (const row of rows) {
    const id = read(row, "id");
    if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
  }
  for (const [id, count] of ids) {
    if (count < 2) continue;
    result.duplicateCount++;
    if (result.duplicateIds.length < 20) result.duplicateIds.push(id.slice(0, 250));
  }

  rows.forEach((row, offset) => {
    if (!sheetFields.some(field => read(row, field))) return;
    result.total++;
    const issues: SheetIssue[] = [];
    const add = (field: SheetField, code: SheetIssue["code"], severity: SheetIssue["severity"] = "error") =>
      issues.push({ row: offset + 2, field, code, severity });
    const sample: Record<string, unknown> = {};
    for (const field of requiredSheetFields) if (!read(row, field)) add(field, "missing");
    const id = read(row, "id");
    if ((ids.get(id) ?? 0) > 1) add("id", "duplicate");
    const status = choice(read(row, "status"), statuses);
    if (!status && read(row, "status")) add("status", "status");
    const transaction = choice(read(row, "transaction"), transactions);
    if (!transaction && read(row, "transaction")) add("transaction", "transaction");
    sample.provider = "google_sheets";
    sample.providerListingId = id;
    sample.status = status;
    sample.listingDetails = { listingTransactionType: transaction };

    const currency = read(row, "currency").toUpperCase();
    const price = read(row, "price");
    const period = choice(read(row, "period"), periods);
    if ((currency || price) && !currencies.has(currency)) add("currency", "currency");
    if (currencies.has(currency)) sample.currency = currency;
    if ((read(row, "period") || (transaction === "rent" && price)) && !period) add("period", "period");
    if (price) {
      const fractionDigits = currencies.has(currency) ?
        new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 0 : 0;
      if (!decimal.test(price) || Number(price) < 0 || (price.split(".")[1]?.length ?? 0) > fractionDigits ||
        !Number.isSafeInteger(Math.round(Number(price) * 10 ** fractionDigits))) add("price", "number");
      else sample.price = { amount: price, currency, rentalPeriod: period };
    }
    const address: Record<string, string> = {};
    for (const [field, name] of [["address", "line1"], ["city", "city"], ["region", "state"], ["postal", "zip"], ["country", "country"]] as const) {
      if (read(row, field)) address[name] = read(row, field).slice(0, 500);
    }
    sample.address = address;
    for (const [field, name] of [["title", "title"], ["type", "propertyType"], ["neighborhood", "neighborhood"], ["description", "description"]] as const) {
      const value = read(row, field);
      if (value) sample[name] = value.slice(0, 4000);
    }
    if (id.length > 250) add("id", "length");
    for (const [field, name, min, max, integer] of [
      ["beds", "beds", 0, 999, false], ["baths", "baths", 0, 999, false],
      ["year", "yearBuilt", 1, 9999, true], ["latitude", "latitude", -90, 90, false],
      ["longitude", "longitude", -180, 180, false],
    ] as const) {
      const raw = read(row, field);
      if (!raw) continue;
      const value = Number(raw);
      if (!decimal.test(raw) || value < min || value > max || (integer && !Number.isInteger(value))) add(field, "number", "warning");
      else sample[name] = value;
    }
    for (const [sizeField, unitField] of [["size", "sizeUnit"], ["lot", "lotUnit"]] as const) {
      const raw = read(row, sizeField);
      const rawUnit = read(row, unitField);
      if (!raw && !rawUnit) continue;
      const unit = choice(rawUnit, units);
      const value = Number(raw);
      if (!decimal.test(raw) || !Number.isFinite(value) || value <= 0 ||
        (sizeField === "size" && value * (unit === "sqm" ? 10.763910417 : 1) > 2147483647)) add(sizeField, "number");
      if (!unit) add(unitField, "unit");
      if (unit && Number.isFinite(value) && value > 0) {
        sample[sizeField] = { value, unit };
        if (sizeField === "size") sample.squareFeet = Math.round(unit === "sqm" ? value * 10.763910417 : value);
      }
    }
    sample.features = read(row, "amenities").split(/[,;\n]/).map(value => value.trim()).filter(Boolean).slice(0, 50);
    const photos: { url: string; order: number }[] = [];
    for (const field of ["primaryImage", "images", "url"] as const) {
      const links = field === "images" ? read(row, field).split(/[,;\n]/) : [read(row, field)];
      for (const link of links.map(value => value.trim()).filter(Boolean).slice(0, 30)) {
        if (!safeLink(link)) add(field, "url", "warning");
        else if (field === "url") sample.listingUrl = link;
        else photos.push({ url: link, order: photos.length });
      }
    }
    sample.photos = photos;
    if (read(row, "publicShare").toLowerCase() === "yes") sample.publicShare = true;
    if (read(row, "publicDetails").toLowerCase() === "yes") sample.publicDetails = true;
    if (read(row, "publicPhotos").toLowerCase() === "yes") sample.publicPhotos = true;
    const updated = read(row, "updated");
    if (updated) {
      if (!/^\d{4}-\d{2}-\d{2}(?:T.*(?:Z|[+-]\d{2}:\d{2}))?$/.test(updated) || !Number.isFinite(Date.parse(updated))) add("updated", "date", "warning");
      else sample.sourceUpdatedAt = new Date(updated).toISOString();
    }
    if (issues.some(issue => issue.severity === "warning")) result.warnings++;
    const invalid = issues.some(issue => issue.severity === "error");
    collect?.(id, invalid ? null : sample);
    if (invalid) result.invalid++;
    else {
      result.valid++;
      if (result.samples.length < 5) result.samples.push(sample);
    }
    result.issues.push(...issues.slice(0, Math.max(0, 200 - result.issues.length)));
  });
  return result;
}
