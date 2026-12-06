import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findNeighborhoodMapLocation } from "../server/agentPage/neighborhoodMapLocation";
import {
  clearNeighborhoodMapSession, neighborhoodMapSessionKey, readNeighborhoodMapSession, writeNeighborhoodMapSession,
} from "../client/src/lib/neighborhoodMapSession";
import {
  EMPTY_NEIGHBORHOOD, mergeNeighborhoodDraftsPreservingActive,
  type NeighborhoodDrafts,
} from "../client/src/lib/neighborhoodDrafts";

const query = { name: "Doctor Phillips", city: "Orlando", state: "Florida", country: "US" };
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

test("Find neighborhood falls back to Google Places geography when Geocoding is denied", async () => {
  const calls: Array<{ url: string; body?: Record<string, unknown>; mask?: string }> = [];
  const fetchFn = (async (resource: RequestInfo | URL, init?: RequestInit) => {
    const url = String(resource);
    if (url.includes("geocode/json")) {
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get("address"), "Doctor Phillips, Orlando, Florida, US");
      calls.push({ url: parsed.origin + parsed.pathname });
      return json({ status: "REQUEST_DENIED", error_message: "API not enabled" });
    }
    assert.ok(url.includes("places:searchText"));
    const body = JSON.parse(String(init?.body));
    calls.push({ url, body, mask: String((init?.headers as Record<string, string>)?.["X-Goog-FieldMask"]) });
    assert.equal(body.textQuery, "Doctor Phillips, Orlando, Florida, US");
    assert.equal(body.regionCode, "US");
    return json({ places: [{
      displayName: { text: "Dr. Phillips" }, types: ["neighborhood", "political"],
      formattedAddress: "Dr. Phillips, Florida, USA",
      location: { latitude: 28.446, longitude: -81.491 },
    }] });
  }) as typeof fetch;
  const result = await findNeighborhoodMapLocation(query, "test-key", fetchFn);
  assert.deepEqual(result, {
    location: { latitude: 28.446, longitude: -81.491, precision: "neighborhood" },
    unavailable: false,
  });
  assert.equal(calls.length, 2, "one geocode and one minimal Places query");
  assert.ok(calls[1].mask?.includes("places.location"));
  assert.ok(!calls[1].mask?.includes("nationalPhoneNumber"));
  const route = readFileSync("server/routes/agentNeighborhoodPages.ts", "utf8");
  assert.ok(route.includes("precision: cached.precision"),
    "the cached response must preserve precision");
  assert.ok(route.includes('cached.precision !== "city"'));
  assert.ok(route.includes('[nearby ? "v3" : "v2", name, city, state, country, postalCode ?? "", nearby ?? ""]'));
});

test("Sand Lake Hills exhausts precise searches before using a downtown Orlando result", async () => {
  const input = { ...query, name: "Sand Lake Hills", postalCode: "32819" };
  const calls: string[] = [];
  const fetchFn: typeof fetch = async (resource, init) => {
    const url = new URL(String(resource));
    if (url.pathname.endsWith("geocode/json")) {
      assert.equal(url.searchParams.get("components"), "country:US");
      calls.push(url.searchParams.get("address") ?? "");
      return json({ status: "OK", results: [{
        types: ["locality"], partial_match: true, geometry: { location: { lat: 28.5383, lng: -81.3792 } },
      }] });
    }
    const { textQuery } = JSON.parse(String(init?.body));
    calls.push(textQuery);
    if (!textQuery.includes("residential community")) return json({ places: [] });
    return json({ places: [{
      displayName: { text: "Sand Lake Hills Subdivision" }, types: ["housing_complex"],
      addressComponents: [
        { types: ["country"], shortText: "US" },
        { types: ["administrative_area_level_1"], longText: "Georgia" },
      ],
      location: { latitude: 33.7, longitude: -84.4 },
    }, {
      displayName: { text: "Sand Lake Hills Subdivision" }, types: ["housing_complex"],
      addressComponents: [
        { types: ["country"], shortText: "US" },
        { types: ["administrative_area_level_1"], longText: "Florida", shortText: "FL" },
        { types: ["postal_code"], longText: "32819" },
      ],
      location: { latitude: 28.45, longitude: -81.49 },
    }] });
  };
  assert.deepEqual(await findNeighborhoodMapLocation(input, "test-key", fetchFn), {
    location: { latitude: 28.45, longitude: -81.49, precision: "neighborhood" }, unavailable: false,
  });
  assert.deepEqual(calls, [
    "Sand Lake Hills, Orlando, Florida, 32819, US",
    "Sand Lake Hills, Orlando, Florida, 32819, US",
    "Sand Lake Hills residential community, Orlando, Florida, 32819, US",
  ]);
});

test("postal center follows both nearby providers when no valid reference is found", async () => {
  const calls: string[] = [];
  const fetchFn: typeof fetch = async (resource, init) => {
    const url = new URL(String(resource));
    if (init?.body) {
      calls.push(JSON.parse(String(init.body)).textQuery);
      return json({ places: [] });
    }
    const components = url.searchParams.get("components") ?? "";
    calls.push(components);
    if (!components.includes("postal_code:")) return json({ status: "OK", results: [{
      types: ["locality"], geometry: { location: { lat: 28.5383, lng: -81.3792 } },
    }] });
    assert.equal(url.searchParams.has("address"), false);
    return json({ status: "OK", results: [{
      types: ["postal_code"], address_components: [{ types: ["postal_code"], short_name: "32818" }],
      geometry: { location: { lat: 28.6, lng: -81.5 } },
    }, {
      types: ["postal_code"], address_components: [{ types: ["postal_code"], short_name: "32819" }],
      geometry: { location: { lat: 28.45, lng: -81.49 } },
    }] });
  };
  const result = await findNeighborhoodMapLocation({
    ...query, name: "Sand Lake Hills", postalCode: "32819", nearby: "Turkey Lake Road",
  }, "test-key", fetchFn);
  assert.deepEqual(result.location, { latitude: 28.45, longitude: -81.49, precision: "postal" });
  assert.deepEqual(calls, [
    "country:US",
    "Sand Lake Hills, Orlando, Florida, 32819, US",
    "Sand Lake Hills residential community, Turkey Lake Road, Orlando, Florida, 32819, US",
    "country:US",
    "Turkey Lake Road, Orlando, Florida, 32819, US",
    "country:US|postal_code:32819",
  ]);
});

test("Banyan Boulevard geocoding wins over ZIP 32819 without accepting a wrong ZIP or city", async () => {
  const input = { ...query, name: "Sand Lake Hills", postalCode: "32819", nearby: "Banyan Boulevard" };
  let requests = 0;
  const result = await findNeighborhoodMapLocation(input, "test-key", async (resource, init) => {
    requests++;
    if (init?.body) return json({ places: [] });
    const address = new URL(String(resource)).searchParams.get("address");
    const city = { types: ["locality"], geometry: { location: { lat: 28.5383, lng: -81.3792 } } };
    if (address === "Sand Lake Hills, Orlando, Florida, 32819, US") return json({ status: "OK", results: [city] });
    assert.equal(address, "Banyan Boulevard, Orlando, Florida, 32819, US");
    const route = (name: string, zip: string, lat: number) => ({
      types: ["route"], address_components: [
        { types: ["route"], short_name: name }, { types: ["postal_code"], short_name: zip },
      ], geometry: { location: { lat, lng: -81.49 } },
    });
    return json({ status: "OK", results: [city,
      route("Banyan Blvd", "32818", 28.6), route("Other Blvd", "32819", 28.7),
      route("Banyan Blvd", "32819", 28.45),
    ] });
  });
  assert.equal(requests, 4, "a verified street ends the search before postal lookup");
  assert.deepEqual(result.location, { latitude: 28.45, longitude: -81.49, precision: "landmark" });
});

test("a named nearby street can locate the map without replacing the neighborhood name", async () => {
  const fetchFn: typeof fetch = async (_resource, init) => {
    if (!init?.body) return json({ status: "OK", results: [{
      types: ["locality"], geometry: { location: { lat: 28.5383, lng: -81.3792 } },
    }] });
    const { textQuery } = JSON.parse(String(init.body));
    return json({ places: textQuery.startsWith("Turkey Lake Road") ? [{
      displayName: { text: "Turkey Lake Road" }, types: ["route"],
      location: { latitude: 28.46, longitude: -81.48 },
    }] : [] });
  };
  const result = await findNeighborhoodMapLocation({
    ...query, name: "Sand Lake Hills", nearby: "Turkey Lake Road", postalCode: "32819",
  }, "test-key", fetchFn);
  assert.deepEqual(result.location, { latitude: 28.46, longitude: -81.48, precision: "landmark" });
});

test("postal search can use Places when Geocoding is unavailable and bounds all misses", async () => {
  const input = { ...query, postalCode: "32819", nearby: "Turkey Lake Road" };
  const result = await findNeighborhoodMapLocation(input, "test-key", async (_resource, init) => {
    if (!init?.body) return json({ status: "REQUEST_DENIED" });
    const { textQuery } = JSON.parse(String(init.body));
    return json({ places: textQuery.startsWith("32819,") ? [{
      displayName: { text: "32819" }, types: ["postal_code"],
      location: { latitude: 28.45, longitude: -81.49 },
    }] : [] });
  });
  assert.equal(result.location?.precision, "postal");

  let calls = 0;
  await findNeighborhoodMapLocation(input, "test-key", async (_resource, init) => {
    calls++;
    return init?.body ? json({ places: [] }) : json({ status: "ZERO_RESULTS" });
  });
  assert.equal(calls, 9);
});

test("named neighborhood aliases retain international context and a bounded city fallback", async () => {
  const input = { name: "Neve Tzedek (נווה צדק)", city: "Tel Aviv", state: "Tel Aviv", country: "IL" };
  const calls: string[] = [];
  const fetchFn: typeof fetch = async (resource, init) => {
    const url = new URL(String(resource));
    const textQuery = init?.body ? JSON.parse(String(init.body)).textQuery : url.searchParams.get("address");
    calls.push(textQuery);
    if (textQuery.startsWith("נווה צדק")) return json({ places: [{
      displayName: { text: "נווה צדק" }, types: ["neighborhood"],
      addressComponents: [
        { types: ["country"], shortText: "IL" },
        { types: ["administrative_area_level_1"], longText: "Tel Aviv District" },
      ],
      location: { latitude: 32.061, longitude: 34.765 },
    }] });
    return init?.body ? json({ places: [] }) : json({ status: "ZERO_RESULTS" });
  };
  assert.deepEqual((await findNeighborhoodMapLocation(input, "test-key", fetchFn)).location,
    { latitude: 32.061, longitude: 34.765, precision: "neighborhood" });
  assert.equal(calls.length, 3);

  let misses = 0;
  const missing: typeof fetch = async (_resource, init) => {
    misses++;
    return init?.body ? json({ places: [] }) : json({ status: "ZERO_RESULTS" });
  };
  assert.equal((await findNeighborhoodMapLocation(input, "test-key", missing)).location, null);
  assert.equal(misses, 5);
});

test("Find neighborhood discloses an approximate city center rather than inventing a neighborhood", async () => {
  const fetchFn = (async (resource: RequestInfo | URL, init?: RequestInit) => {
    const url = String(resource);
    if (url.includes("geocode/json")) {
      const address = new URL(url).searchParams.get("address") ?? "";
      return address.startsWith("Doctor Phillips")
        ? json({ status: "ZERO_RESULTS" })
        : json({ status: "OK", results: [{
          types: ["locality", "political"], geometry: { location: { lat: 28.5383, lng: -81.3792 } },
        }] });
    }
    assert.ok(init?.method === "POST");
    return json({ places: [] });
  }) as typeof fetch;
  const result = await findNeighborhoodMapLocation(query, "test-key", fetchFn);
  assert.deepEqual(result.location, {
    latitude: 28.5383, longitude: -81.3792, precision: "city",
  });
  assert.equal(result.unavailable, false);
});

test("street-level geocoding results fall through to geographic lookup", async () => {
  const decisions: string[] = [];
  const fetchFn: typeof fetch = async (resource) => {
    const url = new URL(String(resource));
    const address = url.searchParams.get("address");
    decisions.push(address ?? "Places");
    if (!address) return json({ places: [] });
    return json({ status: "OK", results: [address.startsWith("Doctor Phillips") ? {
      types: ["street_address", "political"], geometry: { location: { lat: 28.1, lng: -81.1 } },
    } : {
      types: ["locality", "political"], geometry: { location: { lat: 28.5, lng: -81.4 } },
    }] });
  };
  const result = await findNeighborhoodMapLocation(query, "test-key", fetchFn);
  assert.deepEqual(decisions, ["Doctor Phillips, Orlando, Florida, US", "Places", "Places", "Orlando, Florida, US"]);
  assert.deepEqual(result.location, { latitude: 28.5, longitude: -81.4, precision: "city" });
});

test("Map search rejects named businesses and fails transparently on unavailable providers", async () => {
  const business = (async (resource: RequestInfo | URL) => {
    if (String(resource).includes("geocode/json")) return json({ status: "ZERO_RESULTS" });
    return json({ places: [{
      displayName: { text: "Doctor Phillips" }, types: ["restaurant", "establishment"],
      location: { latitude: 28.5, longitude: -81.4 },
    }] });
  }) as typeof fetch;
  const notFound = await findNeighborhoodMapLocation(query, "test-key", business);
  assert.deepEqual(notFound, { location: null, unavailable: false });
  const forbidden = (async () => json({ error: { message: "disabled" } }, 403)) as typeof fetch;
  const unavailable = await findNeighborhoodMapLocation(query, "test-key", forbidden);
  assert.deepEqual(unavailable, { location: null, unavailable: true });
});

test("Map viewport and un-applied corners round trip per user, page and browser tab", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
  const a = neighborhoodMapSessionKey("agent-a", "new");
  const b = neighborhoodMapSessionKey("agent-b", "new");
  const edit = neighborhoodMapSessionKey("agent-a", "existing");
  const state = { open: true, center: { lat: 28.446, lon: -81.491 }, zoom: 14,
    boundaryKey: "null", vertices: [[-81.49, 28.445], [-81.48, 28.445]] as [number, number][] };
  assert.equal(writeNeighborhoodMapSession(storage, a, state), true);
  assert.deepEqual(readNeighborhoodMapSession(storage, a), state);
  assert.equal(readNeighborhoodMapSession(storage, b), null);
  assert.equal(readNeighborhoodMapSession(storage, edit), null);
  data.set(a, '{"open":true,"center":{"lat":100,"lon":0},"zoom":14,"vertices":[],"boundaryKey":"null"}');
  assert.equal(readNeighborhoodMapSession(storage, a), null, "invalid browser state is ignored");
  writeNeighborhoodMapSession(storage, a, state);
  clearNeighborhoodMapSession(storage, a);
  assert.equal(readNeighborhoodMapSession(storage, a), null,
    "discarding clears stale corners before starting a different new neighborhood");
  assert.equal(readNeighborhoodMapSession(storage, b), null, "discard is scoped to the active owner");
  const ownerUi = readFileSync("client/src/components/agentPage/NeighborhoodPageSettings.tsx", "utf8");
  assert.ok(ownerUi.includes("clearNeighborhoodMapSession(window.sessionStorage"));
  assert.ok(ownerUi.includes("setMapEditorRevision((revision) => revision + 1)"),
    "discard remounts map with the saved boundary, not stale local vertices");
});

test("Unrelated-tab writes must not erase active unsaved guide text", () => {
  const activeDraft = { values: { ...EMPTY_NEIGHBORHOOD,
    name: "Doctor Phillips", city: "Orlando", state: "Florida",
    content: "The article I am still typing" }, baseVersion: null };
  const active: NeighborhoodDrafts = { active: "new", entries: { new: activeDraft } };
  const stale: NeighborhoodDrafts = { active: null, entries: {} };
  assert.deepEqual(mergeNeighborhoodDraftsPreservingActive(stale, active), active);
  const otherId = "0363978d-9770-4f3e-bb6e-a6ac5d992880";
  const other = { values: { ...EMPTY_NEIGHBORHOOD, name: "Victoria Park" },
    baseVersion: "2026-11-20T12:00:00.000Z" };
  const incoming: NeighborhoodDrafts = { active: otherId, entries: { [otherId]: other } };
  assert.deepEqual(mergeNeighborhoodDraftsPreservingActive(incoming, active),
    { active: "new", entries: { ...incoming.entries, new: activeDraft } });
});
