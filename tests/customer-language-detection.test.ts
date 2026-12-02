import assert from "node:assert/strict";
import test from "node:test";
import { languageForCountry, resolveCustomerLanguage, verificationLanguageQuery } from "../shared/languageDetection";
import { getTrustedLanguageCountry } from "../server/languageCountry";
import { languageCookieDomain, resolveAuthFlowLanguage } from "../client/src/lib/customerLanguage";

test("explicit URL, saved choice and browser languages precede country", () => {
  assert.equal(resolveCustomerLanguage({ explicit: "he", saved: "es", browser: ["en-US"], country: "MX" }), "he");
  assert.equal(resolveCustomerLanguage({ saved: "en", browser: ["he-IL"], country: "IL" }), "en");
  assert.equal(resolveCustomerLanguage({ browser: ["he-IL"], country: "US" }), "he");
  assert.equal(resolveCustomerLanguage({ browser: ["fr-CA", "es-MX", "en-US"], country: "CA" }), "es");
  assert.equal(resolveCustomerLanguage({ browser: ["es-ES"], country: "DE" }), "es");
  assert.equal(resolveCustomerLanguage({ browser: ["en-US", "he-IL"], country: "IL" }), "en");
});

test("country fills a missing supported browser preference and English is the final default", () => {
  for (const [country, expected] of [["IL", "he"], ["ES", "es"], ["MX", "es"], ["AR", "es"], ["CO", "es"], ["BR", "en"], ["US", "en"]]) {
    assert.equal(resolveCustomerLanguage({ browser: ["fr-CA"], country }), expected);
  }
  assert.equal(resolveCustomerLanguage({ browser: ["ja-JP"] }), "en");
  assert.equal(languageForCountry("XX"), null);
  assert.equal(languageForCountry("T1"), null);
});

test("country headers require a configured, matching edge credential", () => {
  const secret = "test-only-edge-secret-32-characters";
  assert.equal(getTrustedLanguageCountry({ "cf-ipcountry": "IL" }, secret), null);
  assert.equal(getTrustedLanguageCountry({ "x-country-code": "MX", "x-whachat-language-edge": secret }, secret), null);
  assert.equal(getTrustedLanguageCountry({ "cf-ipcountry": "IL", "x-whachat-language-edge": secret }, ""), null);
  assert.equal(getTrustedLanguageCountry({ "cf-ipcountry": "IL", "x-whachat-language-edge": `x${secret.slice(1)}` }, secret), null);
  assert.equal(getTrustedLanguageCountry({ "cf-ipcountry": "IL", "x-whachat-language-edge": secret }, secret), "IL");
  assert.equal(getTrustedLanguageCountry({ "cf-ipcountry": ["IL", "US"], "x-whachat-language-edge": secret }, secret), null);
});

test("language cookies share only the production web and app domain over HTTPS", () => {
  for (const host of ["whachatcrm.com", "www.whachatcrm.com", "app.whachatcrm.com"]) {
    assert.equal(languageCookieDomain(host, "https:"), "whachatcrm.com");
  }
  assert.equal(languageCookieDomain("www.whachatcrm.com", "http:"), null);
  assert.equal(languageCookieDomain("staging.whachatcrm.com", "https:"), null);
  assert.equal(languageCookieDomain("whachatcrm.com.example.com", "https:"), null);
});

test("verification email locale hints are validated and contain no account data", () => {
  assert.equal(verificationLanguageQuery("he-IL"), "&lang=he");
  assert.equal(verificationLanguageQuery("es"), "&lang=es");
  assert.equal(verificationLanguageQuery("es&redirect=ar"), "");
});

test("auth flows honor a manual choice before account and navigation hints", async (t) => {
  let cookie = "whachatcrm_ui_language=en; whachatcrm_auth_ui_language=es";
  const fetchCountry = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("auth with a saved preference should skip country detection");
  });
  const globals = {
    document: { get cookie() { return cookie; }, referrer: "https://www.whachatcrm.com/he/" },
    window: { location: { origin: "https://app.whachatcrm.com", search: "?redirect=%2Fes%2F&lang=es" } },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }

  assert.equal(await resolveAuthFlowLanguage("/auth", "he", "es"), "en");
  assert.equal(await resolveAuthFlowLanguage("/verify-email", null, null), "en");

  cookie = "whachatcrm_auth_ui_language=es";
  assert.equal(await resolveAuthFlowLanguage("/auth", "he", "es"), "es");
  assert.equal(await resolveAuthFlowLanguage("/check-email", null, null), "es");
  assert.equal(await resolveAuthFlowLanguage("/auth", null, null), "es");
  assert.equal(fetchCountry.mock.callCount(), 0);
});
