import assert from "node:assert/strict";
import test from "node:test";
import { assertQaPhoneRecipient } from "../server/rgeQaRecipientGuard";
import { validateStagingTarget } from "../scripts/bootstrap-staging-db.mjs";

test("QA phone sends require a valid exact E.164 recipient", () => {
  const approved = "+15550000101,+15550000102";
  for (const number of ["+15550000101", "15550000101", "whatsapp:+15550000102"]) {
    assert.doesNotThrow(() => assertQaPhoneRecipient(number, approved));
  }
  for (const number of ["+15550000103", "+15550000101,15550000103", "+155500001012", "1555-000-0101", ""]) {
    assert.throws(() => assertQaPhoneRecipient(number, approved), /rge_qa_recipient_blocked/);
  }
  for (const list of ["", approved + ",*", approved + ",", "15550000101"]) {
    assert.throws(() => assertQaPhoneRecipient("+15550000101", list), /rge_qa_recipient_blocked/);
  }
});

test("QA bootstrap accepts only the identified Railway application and private database", () => {
  const qa = {
    STAGING_DATABASE_BOOTSTRAP: "1",
    DATABASE_URL: "postgresql://rge_qa:fixture@postgres.railway.internal:5432/rge_qa",
    RAILWAY_PROJECT_ID: "628f296c-d744-4868-96b4-c5f7bbd06253",
    RAILWAY_ENVIRONMENT_ID: "a1b6e020-ede9-4c83-9652-e5ab6f185217",
    RAILWAY_SERVICE_ID: "354b8058-f60a-49e6-935d-7d834bbe5598",
    RAILWAY_ENVIRONMENT_NAME: "qa",
  };
  assert.equal(validateStagingTarget(qa).database, "rge_qa");
  for (const override of [
    { RAILWAY_PROJECT_ID: "1d22ff35-a259-4977-9375-377dda1cdd2b" },
    { RAILWAY_ENVIRONMENT_NAME: "production" }, { RAILWAY_SERVICE_ID: "other" },
    { DATABASE_URL: "postgresql://rge_qa:fixture@public.example:5432/rge_qa" },
    { DATABASE_URL: "postgresql://rge_qa:fixture@postgres.railway.internal:5432/railway" },
  ]) assert.throws(() => validateStagingTarget({ ...qa, ...override }), /staging_target_not_allowlisted/);
});

test("provider boundaries reject unapproved recipients before dispatch", async () => {
  process.env.DATABASE_URL = "postgresql://fixture@127.0.0.1:1/rge_qa";
  process.env.RGE_QA_ALLOWED_PHONE_RECIPIENTS = "+15550000101";
  const { withGlobalDncPhoneBoundary, withGlobalDncContactBoundary } = await import("../server/marketingCompliance/store");
  const { sendWhatsAppMessage } = await import("../server/twilio");
  let calls = 0;
  const provider = async () => { calls++; };
  assert.throws(() => withGlobalDncPhoneBoundary("qa", "+15550000103", provider), /rge_qa_recipient_blocked/);
  assert.throws(() => withGlobalDncContactBoundary("qa", { userId: "qa", phone: "+15550000103" }, provider), /rge_qa_recipient_blocked/);
  await assert.rejects(sendWhatsAppMessage("+15550000103", "fixture"), /rge_qa_recipient_blocked/);
  assert.equal(calls, 0);
});
