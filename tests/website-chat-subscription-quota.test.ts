import assert from "node:assert/strict";
import { test } from "node:test";
import { subscriptionService } from "../server/subscriptionService";
import { storage } from "../server/storage";

test("native Website Chat skips quota writes on Free and Pro; eligible channels still count", async () => {
  const getUserLimits = subscriptionService.getUserLimits;
  const increment = storage.incrementMonthlyConversations;
  const written: string[] = [];
  const checked: string[] = [];
  subscriptionService.getUserLimits = async id => {
    checked.push(id);
    return null;
  };
  storage.incrementMonthlyConversations = async id => { written.push(id); };
  try {
    await subscriptionService.incrementConversationUsage("free-workspace", "webchat");
    await subscriptionService.incrementConversationUsage("pro-workspace", "webchat");
    assert.deepEqual(checked, []);
    assert.deepEqual(written, []);
    for (const channel of ["whatsapp","sms","instagram","facebook","telegram"]) {
      await subscriptionService.incrementConversationUsage("eligible-workspace", channel);
    }
    assert.equal(written.length,5);
    assert.deepEqual(checked,written);
  } finally {
    subscriptionService.getUserLimits = getUserLimits;
    storage.incrementMonthlyConversations = increment;
  }
});
