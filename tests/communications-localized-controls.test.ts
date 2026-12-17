import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createInstance } from "i18next";

// Validate the controls checked at their call sites without English fallback.
const controls = [
  "auth.bookDemo",
  "brain3d.active",
  "brain3d.questionsTitle",
  "crmDetails.deleteContact",
  "finalProspectUi.contactFound",
  "finalProspectUi.manualQualified",
  "inboxUi.deleteContact",
  "knowledge3d.analyze",
  "knowledge3d.changedDetails",
  "knowledge3d.current",
  "knowledge3d.discard",
  "knowledge3d.hide",
  "knowledge3d.learnFrom",
  "knowledge3d.newDetails",
  "knowledge3d.publishSuccess",
  "knowledge3d.publishedDetails",
  "knowledge3d.removedDetails",
  "knowledge3d.reviewLearned",
  "knowledge3d.show",
  "knowledge3d.source",
  "knowledge3d.suggestedDetails",
  "knowledge3d.teach",
  "knowledge3d.toReview",
  "prospectAiDiscovery.notSent",
  "prospectAiManagement.queued",
  "prospectAiManagement.scanScopeCrmContactsToScan",
  "prospectAiManagement.selectCrmLocation",
  "prospectAiManagement.statusDefault",
  "prospectAiOutreach.emailSubject",
  "prospectAiOutreach.latestRefreshFailedPreviousAiReview",
  "prospectAiOutreach.messageCreation",
  "prospectAiOutreach.messageCreationSet",
  "prospectAiOutreach.reRunAiReview",
  "prospectAiOutreach.retryQualification",
  "prospectAiOutreach.retrying",
  "prospectAiOutreach.technicalDetails",
  "prospectAiUx.addDrafts",
  "prospectAiUx.addedToReview",
  "prospectAiUx.importContacts",
  "prospectAiUx.readyDrafts",
  "prospectAiUx.reviewBeforeSending"
];
for (const lng of ["en", "es", "he"]) {
  test("localized control labels and counters resolve in " + lng, async () => {
    const i18n = createInstance();
    const translation = JSON.parse(readFileSync("client/src/locales/" + lng + ".json", "utf8"));
    await i18n.init({ lng, fallbackLng: false, resources: { [lng]: { translation } } });
    for (const key of controls) {
      for (const count of [0, 1, 2, 17]) {
        const value = i18n.t(key, { count, name: "Fixture" });
        assert.ok(value.trim() && value !== key, key);
        assert.doesNotMatch(value, /{{/, key);
        if (["prospectAiUx.addDrafts", "prospectAiUx.readyDrafts", "knowledge3d.toReview"].includes(key)) {
          assert.ok(value.includes(String(count)), key);
        }
      }
    }
  });
}
