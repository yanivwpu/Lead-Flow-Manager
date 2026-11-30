import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { partnerAgreementTranslations } from "../client/src/content/partnerAgreementTranslations";

test("both review drafts retain the numbered clauses, bullets, paragraphs, rate and governing venue", () => {
  const page = readFileSync("client/src/pages/PartnerPortal.tsx", "utf8");
  const original = /const PARTNER_AGREEMENT_TEXT = `([\s\S]*?)`/.exec(page)?.[1];
  assert.ok(original);
  const counts = (text: string) => ({
    headings: [...text.matchAll(/^(\d+)\. /gm)].map(match => match[1]),
    bullets: (text.match(/^• /gm) ?? []).length,
    paragraphs: text.split(/\n\n/).length,
  });
  for (const draft of Object.values(partnerAgreementTranslations)) {
    assert.deepEqual(counts(draft), counts(original));
    assert.match(draft, /30%/);
    assert.match(draft, /פלורידה|Florida/);
    assert.match(draft, /Stripe/);
    assert.match(draft, /2026/);
  }
});
