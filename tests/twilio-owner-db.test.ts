import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import twilio from "twilio";
import {
  prepareDbTestEnvironment,
  deleteTestUser,
} from "./helpers/dbTestGuard";

test(
  "only one workspace may connect an online Twilio WhatsApp sender",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    prepareDbTestEnvironment("Twilio owner");
    process.env.CHANNEL_V2_WRITES_ENABLED = "true";
    const { db } = await import("../drizzle/db");
    const { users } = await import("@shared/schema");
    const {
      connectUserTwilio,
      readTwilioProvider,
      getUserTwilioClient,
      getUserTwilioNumber,
      validateTwilioCredentials,
    } = await import("../server/userTwilio");
    const credentials = {
      accountSid: "AC" + "a".repeat(32),
      authToken: "synthetic",
      whatsappNumber: "+15550100310",
    };
    let status = "OFFLINE";
    const transport = t.mock.method(
      twilio.Twilio.prototype,
      "request",
      async () => ({
        statusCode: 200,
        headers: {},
        body: {
          meta: { key: "senders" },
          senders: [
            {
              sid: "XE" + "a".repeat(32),
              sender_id: "whatsapp:" + credentials.whatsappNumber,
              status,
            },
          ],
        },
      }),
    );
    assert.equal((await validateTwilioCredentials(credentials)).valid, false);
    status = "ONLINE";
    assert.equal(
      (
        await validateTwilioCredentials({
          ...credentials,
          whatsappNumber: "+15550100311",
        })
      ).valid,
      false,
    );
    assert.equal((await validateTwilioCredentials(credentials)).valid, true);
    assert.equal(transport.mock.calls.length, 3);
    const rows = await db
      .insert(users)
      .values(
        [1, 2].map(() => ({
          name: "QA",
          password: "unused",
          email: randomUUID() + "@example.test",
        })),
      )
      .returning({ id: users.id });
    t.after(async () => {
      for (const row of rows) await deleteTestUser(row.id);
    });
    const outcomes = await Promise.all(
      rows.map((row) => connectUserTwilio(row.id, credentials)),
    );
    assert.equal(outcomes.filter((r) => r.success).length, 1);
    const winner = rows[outcomes.findIndex((r) => r.success)].id;
    const config = await readTwilioProvider(winner);
    assert.notEqual(config.twilioAuthToken, credentials.authToken);
    assert.ok(await getUserTwilioClient(winner));
    assert.equal(await getUserTwilioNumber(winner), credentials.whatsappNumber);
  },
);
