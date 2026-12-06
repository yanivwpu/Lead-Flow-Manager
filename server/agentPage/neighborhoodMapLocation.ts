/**
 * Locate a neighborhood for an owner-side map starting point only.
 * This never verifies an MLS property area or changes a saved polygon.
 * Use existing Google Geocoding + Places credentials; no browser API key.
 */
import { normalizeNeighborhoodName } from "@shared/agent/neighborhoodListingGeo";

export type NeighborhoodMapLocation = {
  latitude: number;
  longitude: number;
  precision: "neighborhood" | "postal" | "landmark" | "city";
};
type MapQuery = { name: string; city: string; state: string; country: string; postalCode?: string; nearby?: string };
type MapFetch = typeof fetch;
type AddressComponent = { types?: string[]; shortText?: string; longText?: string; short_name?: string; long_name?: string };
type Candidate = {
  displayName?: { text?: string };
  addressComponents?: AddressComponent[];
  types?: string[];
  location?: { latitude?: number; longitude?: number };
};
const GOOGLE_GEOCODE = "https://maps.googleapis.com/maps/api/geocode/json";
const GOOGLE_PLACES = "https://places.googleapis.com/v1/places:searchText";
const CITY_TYPES = new Set(["locality", "administrative_area_level_3"]);
const COMMUNITY_TYPES = new Set(["housing_development", "housing_complex", "apartment_complex", "condominium_complex"]);
const ADDRESS_TYPES = new Set(["street_address", "route", "intersection", "premise", "subpremise"]);

function geocodePrecision(types: string[]): NeighborhoodMapLocation["precision"] | null {
  if (types.some((type) => COMMUNITY_TYPES.has(type))) return "neighborhood";
  if (types.some((type) => ADDRESS_TYPES.has(type))) return null;
  if (types.some((type) => CITY_TYPES.has(type))) return "city";
  if (types.some((type) => type === "neighborhood" || /^sublocality(?:_level_[1-5])?$/.test(type))) {
    return "neighborhood";
  }
  return null;
}

function safeCoordinates(latitude: unknown, longitude: unknown): NeighborhoodMapLocation | null {
  if (typeof latitude !== "number" || typeof longitude !== "number" ||
    !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
    Math.abs(latitude) > 85 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude, precision: "neighborhood" };
}

function comparable(value: string): string {
  return normalizeNeighborhoodName(value).replace(/^dr /, "doctor ").replace(/^st /, "saint ");
}

function matchesContext(components: AddressComponent[], input: MapQuery): boolean {
  const expected = [
    ["country", input.country],
    ["administrative_area_level_1", input.state],
    ["postal_code", input.postalCode],
  ] as const;
  return expected.every(([type, value]) => {
    const normalize = (name: string) => {
      const normalized = comparable(name);
      return (type === "administrative_area_level_1"
        ? normalized.replace(/ (?:district|province|region|state)$/, "") : normalized).replace(/ /g, "");
    };
    const component = components.find((item) => item.types?.includes(type));
    if (!value || !component) return true;
    return [component.shortText, component.longText, component.short_name, component.long_name]
      .some((name) => name && normalize(name) === normalize(value));
  });
}

function communityName(name: string): string {
  return comparable(name).replace(/ (?:subdivision|residential community|community|housing development)$/, "");
}

function nearbyName(name: string): string {
  return comparable(name).replace(/ (?:blvd|rd|ave|st|dr)$/, (suffix) => ({
    " blvd": " boulevard", " rd": " road", " ave": " avenue", " st": " street", " dr": " drive",
  })[suffix] ?? suffix);
}

function matchesNearbyGeocode(types: string[], components: AddressComponent[], nearby: string): boolean {
  return components.some((component) => component.types?.some((type) =>
    types.includes(type) && (type === "route" || type === "neighborhood" ||
      /^sublocality(?:_level_[1-5])?$/.test(type) || /^administrative_area_level_[23]$/.test(type))) &&
    [component.long_name, component.short_name].some((name) => name && nearbyName(name) === nearbyName(nearby)));
}

type Lookup = { location: NeighborhoodMapLocation | null; unavailable: boolean };
async function googleGeocode(address: string, scope: "neighborhood" | "landmark" | "postal" | "city", input: MapQuery, key: string, fetchFn: MapFetch): Promise<Lookup> {
  const url = new URL(GOOGLE_GEOCODE);
  if (scope !== "postal") url.searchParams.set("address", address);
  url.searchParams.set("key", key);
  url.searchParams.set("components", scope === "postal"
    ? `country:${input.country.toUpperCase()}|postal_code:${input.postalCode}`
    : `country:${input.country.toUpperCase()}`);
  try {
    const response = await fetchFn(url.toString(), { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return { location: null, unavailable: response.status !== 404 };
    const data = await response.json() as {
      status?: string; results?: { types?: string[]; partial_match?: boolean; address_components?: AddressComponent[];
        geometry?: { location?: { lat?: number; lng?: number } } }[];
    };
    if (data.status === "ZERO_RESULTS") return { location: null, unavailable: false };
    if (data.status !== "OK") return { location: null, unavailable: true };
    let cityFallback: NeighborhoodMapLocation | null = null;
    for (const result of Array.isArray(data.results) ? data.results : []) {
      const types = result.types ?? [];
      const components = result.address_components ?? [];
      const precision = scope === "landmark"
        ? (input.nearby && matchesNearbyGeocode(types, components, input.nearby) ? "landmark" : null)
        : types.includes("postal_code") ? "postal" : geocodePrecision(types);
      if (!precision || (scope === "neighborhood" ? precision === "postal" : precision !== scope)) continue;
      if (!matchesContext(components, precision === "city" ? { ...input, postalCode: undefined } : input)) continue;
      const point = safeCoordinates(result.geometry?.location?.lat, result.geometry?.location?.lng);
      if (!point) continue;
      if (precision === "city") {
        const city = components.find((component) => component.types?.some((type) => CITY_TYPES.has(type)));
        if (!city || [city.long_name, city.short_name].some((name) => name && comparable(name) === comparable(input.city))) {
          cityFallback ??= { ...point, precision };
        }
        continue;
      }
      if (result.partial_match) continue;
      if (precision === "landmark") return { location: { ...point, precision }, unavailable: false };
      if (precision === "postal") {
        if (!components.some((component) => component.types?.includes("postal_code"))) continue;
        return { location: { ...point, precision }, unavailable: false };
      }
      const feature = components.find((component) => component.types?.some((type) => types.includes(type) && type !== "political"));
      if (feature && ![feature.long_name, feature.short_name].some((name) =>
        name && communityName(name) === communityName(input.name))) continue;
      return { location: { ...point, precision }, unavailable: false };
    }
    return { location: cityFallback, unavailable: false };
  } catch { return { location: null, unavailable: true }; }
}

async function googlePlacesSearch(
  textQuery: string, input: MapQuery, expectedName: string, scope: "neighborhood" | "landmark" | "postal" | "city",
  key: string, fetchFn: MapFetch,
): Promise<Lookup> {
  try {
    // Deliberately request only minimum fields required for locating geography.
    // Do not use the prospect-discovery field mask with paid phones/ratings.
    const response = await fetchFn(GOOGLE_PLACES, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "places.displayName,places.addressComponents,places.types,places.location" },
      body: JSON.stringify({ textQuery, regionCode: input.country.toUpperCase(), pageSize: 5 }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return { location: null, unavailable: response.status !== 404 };
    const data = await response.json() as { places?: Candidate[] };
    const normalizeName = scope === "neighborhood" ? communityName
      : scope === "postal" ? (value: string) => comparable(value).replace(/ /g, "")
      : scope === "landmark" ? nearbyName : comparable;
    const expected = normalizeName(expectedName);
    for (const place of Array.isArray(data.places) ? data.places : []) {
      const name = normalizeName(place.displayName?.text ?? "");
      const types = place.types ?? [];
      const match = scope === "landmark" ? !types.includes("postal_code") && geocodePrecision(types) !== "city"
        : scope === "postal" ? types.includes("postal_code") : geocodePrecision(types) === scope;
      if (!expected || name !== expected || !match ||
          !matchesContext(place.addressComponents ?? [], input)) continue;
      const point = safeCoordinates(place.location?.latitude, place.location?.longitude);
      if (point) return { location: { ...point, precision: scope }, unavailable: false };
    }
    return { location: null, unavailable: false };
  } catch { return { location: null, unavailable: true }; }
}

/** Result distinguished from provider failures so the UI can show useful feedback. */
export async function findNeighborhoodMapLocation(
  input: MapQuery, apiKey: string, fetchFn: MapFetch = fetch,
): Promise<{ location: NeighborhoodMapLocation | null; unavailable: boolean }> {
  const { name, city, state, country, postalCode, nearby } = input;
  // An explicit alias can be entered as “Official name (local name)” or “Official name / local name”.
  const names = name.split(/[()/]/).map((value) => value.trim()).filter(Boolean).slice(0, 2);
  const primary = { ...input, name: names[0] ?? name };
  const neighborhoodQuery = [primary.name, city, state, postalCode, country].filter(Boolean).join(", ");
  const cityQuery = [city, state, country].join(", ");
  const cityInput = { ...input, postalCode: undefined };
  const geocode = await googleGeocode(neighborhoodQuery, "neighborhood", primary, apiKey, fetchFn);
  if (geocode.location?.precision === "neighborhood") return geocode;
  const places = await googlePlacesSearch(neighborhoodQuery, input, primary.name, "neighborhood", apiKey, fetchFn);
  if (places.location) return places;
  const alias = names[1];
  const alternateQuery = [alias ?? `${primary.name} residential community`, nearby, city, state, postalCode, country]
    .filter(Boolean).join(", ");
  const alternate = await googlePlacesSearch(alternateQuery, input, alias ?? primary.name, "neighborhood", apiKey, fetchFn);
  if (alternate.location) return alternate;
  let unavailable = geocode.unavailable || places.unavailable || alternate.unavailable;
  if (nearby) {
    const referenceQuery = [nearby, city, state, postalCode, country].filter(Boolean).join(", ");
    const street = await googleGeocode(referenceQuery, "landmark", input, apiKey, fetchFn);
    if (street.location) return street;
    const reference = await googlePlacesSearch(referenceQuery, input, nearby, "landmark", apiKey, fetchFn);
    if (reference.location) return reference;
    unavailable ||= street.unavailable || reference.unavailable;
  }
  if (postalCode) {
    const postal = await googleGeocode([postalCode, state].join(", "), "postal", input, apiKey, fetchFn);
    if (postal.location) return postal;
    const postalPlaces = await googlePlacesSearch(
      [postalCode, city, state, country].join(", "), input, postalCode, "postal", apiKey, fetchFn);
    if (postalPlaces.location) return postalPlaces;
    unavailable ||= postal.unavailable || postalPlaces.unavailable;
  }
  if (geocode.location) return geocode;
  const cityGeocode = await googleGeocode(cityQuery, "city", cityInput, apiKey, fetchFn);
  if (cityGeocode.location) return cityGeocode;
  const cityPlaces = await googlePlacesSearch(cityQuery, cityInput, city, "city", apiKey, fetchFn);
  if (cityPlaces.location) return cityPlaces;
  return {
    location: null,
    unavailable: unavailable || cityGeocode.unavailable || cityPlaces.unavailable,
  };
}
