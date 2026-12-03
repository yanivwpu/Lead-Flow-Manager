import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const documents = [
  { page: "PrivacyPolicy", copy: "privacy", count: 120, fingerprint: "b42d20050ae920eae1a647d20b71722a4e62293ec8703850de1e4c095e757492" },
  { page: "TermsOfUse", copy: "terms", count: 114, fingerprint: "4ea75e0bf573d5b0a085bee11b3eb342ec43621231bf72089c583276d53a38c2" },
];

for (const document of documents) {
  test(`${document.page} preserves source clauses, numbering and link markers in HE and ES`, () => {
    const file = `client/src/pages/${document.page}.tsx`;
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const clauses: Array<{ tag: string; body: string }> = [];
    function visit(node: ts.Node) {
      if (ts.isJsxElement(node)) {
        const tag = node.openingElement.tagName.getText(source);
        if (/^(?:h[1-4]|p|li)$/.test(tag)) {
          clauses.push({ tag, body: source.text.slice(node.openingElement.end, node.closingElement.getStart(source)).trim() });
          return;
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    assert.equal(clauses.length, document.count);
    const fingerprint = createHash("sha256").update(JSON.stringify(clauses.map(({ body }) => body.replace(/\s+/g, " ")))).digest("hex");
    assert.equal(fingerprint, document.fingerprint, "Review all translations when the English legal copy changes");

    const markers = {
      "/privacy-policy": "privacy",
      "/data-deletion": "deletion",
      "/terms-of-use": "terms",
      "mailto:support@whachatcrm.com": "support",
      "https://www.twilio.com/en-us/whatsapp/pricing": "twilio",
      "https://developers.facebook.com/docs/whatsapp/pricing": "meta",
    } as const;
    for (const language of ["he", "es"]) {
      const translations = readFileSync(`client/src/content/legal/${document.copy}.${language}.txt`, "utf8").trimEnd().split("\n");
      assert.equal(translations.length, clauses.length);
      clauses.forEach(({ tag, body }, index) => {
        const translation = translations[index];
        assert.ok(translation.trim(), `${language} clause ${index + 1}`);
        if (tag.startsWith("h")) assert.equal(translation.match(/^\d+(?:\.\d+)?/)?.[0], body.match(/^\d+(?:\.\d+)?/)?.[0]);
        const sourceMarkers = [...body.matchAll(/href="([^"]+)"/g)].map(([, href]) => {
          assert.ok(href in markers, `Missing translation marker for ${href}`);
          return markers[href as keyof typeof markers];
        });
        const translatedMarkers = [...translation.matchAll(/<([a-z]+)>/g)].map(([, marker]) => marker).filter(marker => marker !== "strong");
        assert.deepEqual(translatedMarkers, sourceMarkers, `${language} links in clause ${index + 1}`);
      });
    }
  });
}

test("Sales Portal payout policy translations preserve the existing clauses and rates", async () => {
  const { SALESPERSON_AGREEMENT_TEXT, SALESPERSON_AGREEMENT_VERSION } = await import("../shared/salespersonAgreement");
  const structure = (copy: string) => copy.trimEnd().split("\n").map(line =>
    line.match(/^\d+\./)?.[0] ?? (line.startsWith("- ") ? "bullet" : line ? "text" : ""),
  );
  assert.equal(SALESPERSON_AGREEMENT_VERSION, "2026-06-07");
  for (const language of ["he", "es"]) {
    const translated = readFileSync(`client/src/content/legal/sales-payout.${language}.txt`, "utf8");
    assert.deepEqual(structure(translated), structure(SALESPERSON_AGREEMENT_TEXT));
    assert.match(translated, /\b100\b/);
    assert.match(translated, /\b50\b/);
    assert.match(translated, /(?:פלורידה|Florida)/);
  }
});
