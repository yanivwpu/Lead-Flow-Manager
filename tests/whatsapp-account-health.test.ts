import assert from "node:assert/strict";
import { test } from "node:test";
import {
  blocksWhatsAppSending,
  classifyWhatsAppGraphHealth,
  parseWhatsAppHealthSignals,
} from "../shared/whatsappAccountHealth";
import { renderWhatsAppHealthEmail } from "../shared/whatsappHealthEmail";

test("Meta operational health requires explicit send availability", () => {
  assert.equal(classifyWhatsAppGraphHealth({ health_status: { can_send_message: "AVAILABLE" } }, true).state, "operational");
  assert.equal(classifyWhatsAppGraphHealth({}, true).state, "unavailable");
  assert.equal(classifyWhatsAppGraphHealth({ health_status: { can_send_message: "BLOCKED" } }, true).state, "restricted");
  assert.equal(classifyWhatsAppGraphHealth({ code_verification_status: "NOT_VERIFIED", health_status: { can_send_message: "LIMITED" } }, true).state, "verification_pending");
  assert.equal(classifyWhatsAppGraphHealth({ error: { code: 190 } }, false).state, "reconnection_required");
  assert.equal(classifyWhatsAppGraphHealth({ error: { code: 131031 } }, false).state, "restricted");
  assert.equal(classifyWhatsAppGraphHealth({ error: { code: 4 } }, false).state, "unavailable");
  assert.equal(blocksWhatsAppSending("operational"), false);
  assert.equal(blocksWhatsAppSending("unavailable"), false);
  assert.equal(blocksWhatsAppSending("disabled"), true);
  assert.equal(blocksWhatsAppSending("restricted", "LIMITED"), false);
  assert.equal(classifyWhatsAppGraphHealth({
    health_status: { can_send_message: "AVAILABLE", entities: [
      { id: "another-waba", entity_type: "WABA" }, { id: "phone", entity_type: "PHONE_NUMBER" },
    ] },
  }, true, { wabaId: "saved-waba", phoneId: "phone" }).state, "unavailable");
});

test("signed webhook signal parser respects enforcement and partner asset identities", () => {
  const time = Math.floor(Date.now() / 1000);
  const change = (value: object) => ({ field: "account_update", value });
  const signals = parseWhatsAppHealthSignals({
    object: "whatsapp_business_account",
    entry: [
      { id: "100", time, changes: [
        change({ event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "DISABLE" } }),
        change({ event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "REINSTATE" } }),
        change({ event: "ACCOUNT_DELETED", waba_info: { waba_id: "200" } }),
      ] },
      { id: "300", time, changes: [
        change({ event: "PARTNER_REMOVED", waba_info: { waba_id: "200" } }),
        change({ event: "PARTNER_APP_UNINSTALLED", waba_info: { waba_id: "400", partner_app_id: "500" } }),
      ] },
    ],
  }, "600");
  assert.deepEqual(signals.map(({ wabaId, observation }) => [wabaId, observation?.state]), [
    ["100", "disabled"], ["100", undefined], ["200", "reconnection_required"],
  ]);
});

test("transactional support emails include localized copy and direction", () => {
  for (const lang of ["en", "es", "he"]) {
    const restriction = renderWhatsAppHealthEmail(lang, "restricted");
    assert.match(restriction.html, new RegExp(`lang="${lang}" dir="${lang === "he" ? "rtl" : "ltr"}"`));
    assert.match(restriction.text, /business-support-home/);
    assert.notEqual(restriction.subject, renderWhatsAppHealthEmail(lang, "reconnection_required").subject);
    assert.notEqual(restriction.subject, renderWhatsAppHealthEmail(lang, "restored").subject);
  }
});
