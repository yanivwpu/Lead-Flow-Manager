import assert from "node:assert/strict";
import test from "node:test";
import { renderTeamInvitationEmail, renderVerificationEmail } from "../server/accountAccessEmailCopy";

test("verification and invitation copy use a supported recipient locale and preserve capability URLs", () => {
  const verify = "https://app.example.invalid/verify-email?token=fixture%2Btoken";
  const invitation = "https://app.example.invalid/team-invitation#fixture.signature";
  for (const [language, dir] of [["en", "ltr"], ["he", "rtl"], ["es", "ltr"]]) {
    const first = renderVerificationEmail("<Fixture>", verify, language);
    const reminder = renderVerificationEmail("<Fixture>", verify, language, true);
    const invite = renderTeamInvitationEmail(invitation, language);
    for (const email of [first, reminder, invite]) assert.ok(email.html.includes(`<html lang="${language}" dir="${dir}"`));
    assert.notEqual(first.subject, reminder.subject);
    assert.ok(first.html.includes("&lt;Fixture&gt;"));
    assert.ok(reminder.html.includes(`href="${verify}"`));
    assert.ok(first.html.includes(`href="${verify}"`));
    assert.ok(invite.html.includes(`href="${invitation}"`));
    assert.ok(invite.text.endsWith(invitation));
  }
  assert.deepEqual(renderTeamInvitationEmail(invitation, undefined), renderTeamInvitationEmail(invitation, "en"));
  assert.deepEqual(renderVerificationEmail("Fixture", verify, "unknown"), renderVerificationEmail("Fixture", verify, "en"));
});
