import assert from "node:assert/strict";
import { test } from "node:test";
import { renderLocalizedPartnerWelcome } from "../server/partnerWelcomeEmailCopy";

test("partner welcome uses the requested direction and retains credentials and referral code", () => {
  const portal = "https://app.example.invalid/partner-portal";
  const email = "partner@example.invalid";
  for (const [locale, direction] of [["he", "rtl"], ["es", "ltr"]]) {
    const rendered = renderLocalizedPartnerWelcome("Fixture & Co", email, "ref-code-001", portal, "synthetic<value>", locale);
    assert.ok(rendered);
    assert.ok(rendered.html.includes(`href="${portal}"`));
    assert.ok(rendered.html.includes(email));
    assert.ok(rendered.html.includes("ref-code-001"));
    assert.ok(rendered.html.includes("synthetic&lt;value&gt;"));
    assert.ok(rendered.html.includes(`<html lang="${locale}" dir="${direction}"`));
  }
  assert.equal(renderLocalizedPartnerWelcome("Fixture", email, "ref-code-001", portal, undefined, undefined), undefined);
});
