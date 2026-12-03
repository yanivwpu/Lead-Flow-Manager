import assert from "node:assert/strict";
import { test } from "node:test";
import { renderLocalizedSubscriptionConfirmation } from "../server/subscriptionEmailCopy";

test("subscription confirmation preserves amount, plan and dashboard in translated emails", () => {
  const dashboard = "https://app.example.invalid/chats";
  for (const [locale, language, direction] of [["he-IL", "he", "rtl"], ["es-MX", "es", "ltr"]]) {
    const rendered = renderLocalizedSubscriptionConfirmation("Fixture", "Pro & Teams", "$49.00", dashboard, locale);
    assert.ok(rendered);
    assert.ok(rendered.subject.includes("Pro & Teams"));
    assert.ok(rendered.html.includes("Pro &amp; Teams"));
    assert.ok(rendered.html.includes("$49.00"));
    assert.ok(rendered.html.includes(`href="${dashboard}"`));
    assert.ok(rendered.html.includes(`<html lang="${language}" dir="${direction}"`));
  }
  assert.equal(renderLocalizedSubscriptionConfirmation("Fixture", "Pro", "$49.00", dashboard, undefined), undefined);
});
