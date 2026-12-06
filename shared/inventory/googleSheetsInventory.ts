import { z } from "zod";

export const sheetColumns = {
  id: ["Property ID", "ID", "Listing ID", "ID de propiedad", "Identificador", "מזהה נכס"],
  title: ["Title", "Property Title", "Título", "כותרת"],
  transaction: ["Sale / Rent", "Listing Type", "Venta / Alquiler", "Tipo de operación", "מכירה / השכרה", "סוג עסקה"],
  type: ["Property Type", "Tipo de propiedad", "סוג נכס"],
  status: ["Status", "Listing Status", "Estado", "סטטוס"],
  price: ["Price", "Precio", "מחיר"],
  currency: ["Currency", "Moneda", "מטבע"],
  period: ["Rental Period", "Período de alquiler", "תקופת שכירות"],
  address: ["Address", "Street Address", "Dirección", "כתובת"],
  city: ["City", "Ciudad", "עיר"],
  neighborhood: ["Neighborhood", "Barrio", "שכונה"],
  region: ["State / Region", "State", "Estado / Región", "מדינה / מחוז", "מחוז"],
  postal: ["Postal Code", "ZIP", "Código postal", "מיקוד"],
  country: ["Country", "País", "מדינה"],
  beds: ["Bedrooms", "Beds", "Dormitorios", "Habitaciones", "חדרי שינה"],
  baths: ["Bathrooms", "Baths", "Baños", "חדרי רחצה"],
  size: ["Property Size", "Surface", "Superficie", "שטח נכס"],
  sizeUnit: ["Size Unit", "Unidad de superficie", "יחידת שטח"],
  lot: ["Lot Size", "Tamaño del terreno", "שטח מגרש"],
  lotUnit: ["Lot Size Unit", "Unidad del terreno", "יחידת שטח מגרש"],
  year: ["Year Built", "Año de construcción", "שנת בנייה"],
  amenities: ["Amenities", "Features", "Comodidades", "מאפיינים"],
  description: ["Description", "Descripción", "תיאור"],
  latitude: ["Latitude", "Latitud", "קו רוחב"],
  longitude: ["Longitude", "Longitud", "קו אורך"],
  primaryImage: ["Primary Image URL", "Photo URL", "URL de imagen principal", "כתובת תמונה ראשית"],
  images: ["Additional Image URLs", "URLs de imágenes adicionales", "כתובות תמונות נוספות"],
  url: ["Listing URL", "URL del anuncio", "כתובת מודעה"],
  updated: ["Last Updated", "Última actualización", "עדכון אחרון"],
  publicShare: ["Public share", "Compartir públicamente", "שיתוף ציבורי"],
  publicDetails: ["Public details", "Detalles públicos", "פרטים ציבוריים"],
  publicPhotos: ["Public photos", "Fotos públicas", "תמונות ציבוריות"],
} as const;

export type SheetField = keyof typeof sheetColumns;
export const sheetFields = Object.keys(sheetColumns) as SheetField[];
export const requiredSheetFields: SheetField[] = ["id", "transaction", "status"];
export const sheetHeaders = Object.values(sheetColumns).map(([header]) => header).join(",");
export const sheetTemplate = "\uFEFF" + sheetHeaders + "\r\n";
export const sheetMappingSchema = z.object(Object.fromEntries(
  sheetFields.map(field => [field, z.number().int().min(0).max(99).optional()]),
) as Record<SheetField, z.ZodOptional<z.ZodNumber>>).strict().refine(
  mapping => new Set(Object.values(mapping)).size === Object.keys(mapping).length,
);
export type SheetMapping = z.infer<typeof sheetMappingSchema>;

export type SheetIssue = {
  row: number;
  field: SheetField;
  code: "missing" | "duplicate" | "status" | "transaction" | "currency" | "period" | "number" | "unit" | "url" | "date" | "length";
  severity: "warning" | "error";
};

export type SheetPreview = {
  total: number;
  valid: number;
  warnings: number;
  invalid: number;
  duplicateIds: string[];
  duplicateCount: number;
  issues: SheetIssue[];
  samples: Record<string, unknown>[];
};
