import { timingSafeEqual } from "node:crypto";

/** A CDN must overwrite both headers and keep its request credential private. */
export function getTrustedLanguageCountry(
  headers: Record<string, string | string[] | undefined>,
  secret = process.env.LANGUAGE_COUNTRY_EDGE_SECRET,
): string | null {
  if (!secret || secret.length < 32) return null;
  const credential = headers["x-whachat-language-edge"];
  if (typeof credential !== "string") return null;
  const expected = Buffer.from(secret);
  const received = Buffer.from(credential);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  const country = headers["cf-ipcountry"];
  if (typeof country !== "string" || !/^[A-Z]{2}$/.test(country) || country === "XX") return null;
  return country;
}
