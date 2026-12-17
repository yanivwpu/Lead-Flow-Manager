import { and, eq, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import {
  activityEvents,
  contacts,
  channelSettings,
  users,
} from "@shared/schema";
import { leadInput } from "./providerLifecycle";
import { generateTiktokLeadPublicId } from "./opaquePublicId";
export async function receiveLead(
  owner: string,
  publicId: string,
  body: Record<string, unknown>,
) {
  const data = leadInput(body);
  if (!data) return null;
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, owner), eq(users.tiktokLeadPublicId, publicId)))
      .for("update");
    if (!user) return null;
    const [duplicate] = await tx
      .select({ id: activityEvents.contactId })
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.userId, owner),
          eq(activityEvents.eventType, "lead_created"),
          sql`${activityEvents.eventData}->>'tiktokKey'=${data.key}`,
          data.hasId
            ? undefined
            : sql`${activityEvents.createdAt} > now() - interval '24 hours'`,
        ),
      )
      .limit(1);
    if (duplicate) return { duplicate: true, id: duplicate.id };
    const [contact] = await tx
      .insert(contacts)
      .values({
        userId: owner,
        name: data.name,
        email: data.email,
        phone: data.phone,
        primaryChannel: "tiktok",
        source: "tiktok",
        notes: body.metadata
          ? JSON.stringify(body.metadata).slice(0, 4000)
          : null,
      })
      .returning({ id: contacts.id });
    await tx
      .insert(activityEvents)
      .values({
        userId: owner,
        contactId: contact.id,
        eventType: "lead_created",
        eventData: {
          source: "tiktok",
          originalSource: data.source,
          tiktokKey: data.key,
          isTest: false,
        },
      });
    const filter = and(
      eq(channelSettings.userId, owner),
      eq(channelSettings.channel, "tiktok"),
    );
    const patch = {
      isConnected: true,
      isEnabled: true,
      config: { lastExternalLeadAt: new Date().toISOString() },
      updatedAt: new Date(),
    };
    if (
      !(
        await tx
          .update(channelSettings)
          .set(patch)
          .where(filter)
          .returning({ id: channelSettings.id })
      ).length
    )
      await tx
        .insert(channelSettings)
        .values({ ...patch, userId: owner, channel: "tiktok" });
    return { duplicate: false, id: contact.id };
  });
}
export async function disableLeadIntake(owner: string) {
  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ tiktokLeadPublicId: generateTiktokLeadPublicId() })
      .where(eq(users.id, owner));
    await tx
      .update(channelSettings)
      .set({
        isConnected: false,
        isEnabled: false,
        config: {},
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(channelSettings.userId, owner),
          eq(channelSettings.channel, "tiktok"),
        ),
      );
  });
}
