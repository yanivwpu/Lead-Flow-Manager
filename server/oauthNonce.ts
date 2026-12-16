import { and, eq, gt } from "drizzle-orm";
import { createHash } from "node:crypto";
import { emailOauthStates } from "@shared/schema";
import { db } from "../drizzle/db";

// Reuse the expiring nonce store without exposing Meta codes to Gmail's consumer.
type Purpose = "meta-code" | "meta-picker" | "instagram-direct";
const key = (purpose: Purpose, value: string) =>
  purpose + ":" + createHash("sha256").update(value).digest("hex");
export async function issueNonce(
  purpose: Purpose,
  value: string,
  owner: string,
  expiresAt: number,
) {
  await db
    .insert(emailOauthStates)
    .values({
      state: key(purpose, value),
      workspaceUserId: owner,
      connectedByUserId: owner,
      expiresAt: new Date(expiresAt),
    });
}
export async function takeNonce(
  purpose: Purpose,
  value: string,
  owner: string,
) {
  const rows = await db
    .delete(emailOauthStates)
    .where(
      and(
        eq(emailOauthStates.state, key(purpose, value)),
        eq(emailOauthStates.workspaceUserId, owner),
        eq(emailOauthStates.connectedByUserId, owner),
        gt(emailOauthStates.expiresAt, new Date()),
      ),
    )
    .returning({ state: emailOauthStates.state });
  return rows.length === 1;
}
