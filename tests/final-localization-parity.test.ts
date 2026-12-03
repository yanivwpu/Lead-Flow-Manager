import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createInstance } from "i18next";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

const resources = { en: { translation: en }, he: { translation: he }, es: { translation: es } };
const source = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const paths = [
  "client/src/pages/Contact.tsx",
  "client/src/components/BookDemoModal.tsx",
  "client/src/pages/QrLanding.tsx",
  "client/src/components/inventory/InventoryHealthDiagnosticsPanel.tsx",
  "client/src/components/settings/ProspectIntelligencePanel.tsx",
  "client/src/components/ChannelSettings.tsx",
];

test("final customer-facing controls resolve real translations and preserve interpolation", async () => {
  const i18n = createInstance();
  await i18n.init({ lng: "en", resources, fallbackLng: false });
  const keys = new Set(paths.flatMap(path =>
    [...source(path).matchAll(/t\("(final(?:Public|Inventory|Prospect|Channel)Ui\.[a-zA-Z]+)"\)/g)].map(m => m[1]),
  ));
  assert.ok(keys.size >= 100, "all targeted UI groups are covered");
  for (const language of ["en", "he", "es"]) {
    await i18n.changeLanguage(language);
    assert.equal(i18n.dir(), language === "he" ? "rtl" : "ltr");
    for (const key of keys) {
      assert.ok(i18n.exists(key), language + ": " + key);
      assert.notEqual(i18n.t(key), key);
      assert.ok(i18n.t(key).trim());
    }
    for (const [key, vars, expected] of [
      ["finalInventoryUi.capReached", { scored: 17, candidates: 29, limit: 37 }, ["17","29","37"]],
      ["finalChannelUi.reconnectWith", { provider: "Instagram" }, ["Instagram"]],
      ["finalChannelUi.disconnectProvider", { provider: "Facebook Messenger" }, ["Facebook Messenger"]],
    ] as const) {
      const value = i18n.t(key, vars);
      for (const part of expected) assert.ok(value.includes(part), language + ": " + key);
      assert.ok(!value.includes("{{"));
    }
  }
  for (const key of ["finalPublicUi.demoTitle", "finalInventoryUi.title", "finalProspectUi.restoreQualified", "finalChannelUi.metaRefresh"]) {
    assert.equal(new Set(["en","he","es"].map(lng => i18n.t(key, { lng }))).size, 3);
  }
});

test("public form requests and existing destinations remain canonical", () => {
  const contact = source(paths[0]);
  const demo = source(paths[1]);
  const qr = source(paths[2]);
  assert.match(contact, /fetch\('\/api\/contact',/);
  assert.match(contact, /JSON\.stringify\(\{ name, email, message \}\)/);
  assert.match(contact, /<link rel="canonical" href=\{\x60\$\{MARKETING_URL\}\/contact\x60\}/);
  assert.match(demo, /fetch\("\/api\/demo\/book",/);
  assert.match(demo, /JSON\.stringify\(\{\s*name,\s*email,\s*phone,\s*consent,\s*source: bookingSource,/);
  assert.match(demo, /if \(!consent\)/);
  assert.match(demo, /window\.location\.assign\(data\.calendlyUrl\)/);
  assert.match(qr, /bookingSource="qr_code"/);
  assert.match(qr, /name="robots" content="noindex, nofollow"/);
});

test("prospect and channel localization retains action parameters and technical identifiers", () => {
  const prospect = source(paths[4]);
  const channel = source(paths[5]);
  assert.match(prospect, /qualificationMutation\.mutate\("qualified"\)/);
  assert.match(prospect, /qualificationMutation\.mutate\("not_qualified"\)/);
  assert.match(prospect, /reanalyzeMutation\.mutate\(\{ deliberateRerun: true \}\)/);
  assert.match(prospect, /window\.confirm\(\s*t\("finalProspectUi\.rerunConfirm"\)/);
  assert.match(channel, /disconnectFbIgMutation\.mutate\(\{ channel: "facebook" \}\)/);
  assert.match(channel, /https:\/\/t\.me\/BotFather/);
  assert.match(channel, /\/newbot/);
});
