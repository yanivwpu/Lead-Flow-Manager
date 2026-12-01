import { createHash } from "node:crypto";
import { and, eq, gt, isNotNull, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { users, type User } from "@shared/schema";
import {
  hasConfirmedWhatsAppBlock,
  parseWhatsAppHealthSignals,
  classifyWhatsAppGraphHealth,
  type WhatsAppHealthObservation,
} from "@shared/whatsappAccountHealth";
import { decryptMetaCredentialOrNull, isEncrypted } from "./metaCredentialCrypto";
import { getMetaGraphApiBase } from "./metaGraphVersion";

type Connection = Pick<User, "id" | "metaConnected" | "metaBusinessAccountId" |
  "metaPhoneNumberId" | "metaAccessToken" | "metaAccountHealth" | "metaIntegrationStatus">;

const connectionFields = {
  id: users.id,
  metaConnected: users.metaConnected,
  metaBusinessAccountId: users.metaBusinessAccountId,
  metaPhoneNumberId: users.metaPhoneNumberId,
  metaAccessToken: users.metaAccessToken,
  metaAccountHealth: users.metaAccountHealth,
  metaIntegrationStatus: users.metaIntegrationStatus,
};

function connectionKey(connection: Connection): string {
  return createHash("sha256").update(JSON.stringify([
    connection.metaBusinessAccountId, connection.metaPhoneNumberId,
  ])).digest("hex");
}

function credentialKey(connection: Connection): string {
  return createHash("sha256").update(connection.metaAccessToken ?? "").digest("hex");
}

function matchingHealth(connection: Connection) {
  return connection.metaAccountHealth?.modelVersion === 2 &&
    connection.metaAccountHealth.connectionKey === connectionKey(connection)
    ? connection.metaAccountHealth
    : null;
}

export function whatsappHealthMonitoringEnabled() {
  return process.env.WHATSAPP_HEALTH_MONITORING_ENABLED === "true";
}

export function publicWhatsAppHealth(connection: Connection) {
  const health = matchingHealth(connection);
  const credentialsChanged = health != null && health.credentialKey !== credentialKey(connection);
  const unavailable = credentialsChanged || (health?.temporarilyUnavailable ?? false);
  const state = health?.state ??
    (connection.metaIntegrationStatus === "needs_phone_registration" ? "verification_pending" : "unavailable");
  return {
    state: !connection.metaConnected ? "disconnected" :
      unavailable && state === "operational" ? "unavailable" : state,
    reason: health?.reason ?? null,
    changedAt: health?.changedAt ?? null,
    lastSuccessfulCheckAt: health?.lastSuccessfulCheckAt ?? null,
    lastAttemptAt: health?.lastAttemptAt ?? null,
    temporarilyUnavailable: unavailable,
    confirmedAccountBlock: !credentialsChanged && hasConfirmedWhatsAppBlock(health),
    enforcementActive: whatsappHealthMonitoringEnabled() &&
      process.env.WHATSAPP_HEALTH_ENFORCEMENT_ENABLED === "true" &&
      !credentialsChanged && hasConfirmedWhatsAppBlock(health),
    graphEntities: health?.graphEntities ?? [],
  };
}

async function loadConnection(userId: string) {
  const [connection] = await db.select(connectionFields).from(users).where(eq(users.id, userId));
  return connection;
}

async function recordHealth(
  connection: Connection, observation: WhatsAppHealthObservation, observedAt: string, fromGraph: boolean,
) {
  const { metaBusinessAccountId, metaPhoneNumberId, metaAccessToken } = connection;
  if (!metaBusinessAccountId || !metaPhoneNumberId || !metaAccessToken) return;
  await db.transaction(async (tx) => {
    const where = and(
      eq(users.id, connection.id),
      eq(users.metaConnected, true),
      eq(users.metaBusinessAccountId, metaBusinessAccountId),
      eq(users.metaPhoneNumberId, metaPhoneNumberId),
      eq(users.metaAccessToken, metaAccessToken),
    );
    const [current] = await tx.select(connectionFields).from(users).where(where).for("update");
    if (!current) return;
    const prior = matchingHealth(current);
    if (prior && prior.state !== "unavailable" && (prior.observedAt > observedAt ||
      (!fromGraph && prior.observedAt === observedAt && prior.state === observation.state))) return;
    const unavailable = observation.state === "unavailable";
    if (unavailable && prior?.lastAttemptAt && prior.lastAttemptAt > observedAt) return;
    const priorBlock = prior?.credentialKey === credentialKey(current) && hasConfirmedWhatsAppBlock(prior);
    const keepPrior = prior && (unavailable || (priorBlock && observation.state !== "operational" &&
      !hasConfirmedWhatsAppBlock(observation)));
    const confirmed = keepPrior ? prior : observation;
    const confirmedBlock = keepPrior ? !!priorBlock : hasConfirmedWhatsAppBlock(observation);
    const sameState = prior && prior.state === confirmed.state &&
      hasConfirmedWhatsAppBlock(prior) === confirmedBlock;
    const changedAt = sameState ? prior.changedAt : observedAt;
    await tx.update(users).set({
      metaAccountHealth: {
        state: confirmed.state,
        reason: confirmed.reason,
        signedAccountBlock: confirmedBlock,
        graphEntities: observation.graphEntities ?? (fromGraph && !unavailable ? [] : prior?.graphEntities),
        modelVersion: 2,
        connectionKey: connectionKey(current),
        credentialKey: unavailable && prior ? prior.credentialKey : credentialKey(current),
        observedAt: unavailable && prior ? prior.observedAt : observedAt,
        changedAt,
        lastSuccessfulCheckAt: fromGraph && !unavailable && !["190", "131031"].includes(observation.reason ?? "")
          ? observedAt : prior?.lastSuccessfulCheckAt ?? null,
        lastAttemptAt: fromGraph ? observedAt : prior?.lastAttemptAt ?? null,
        lastAttemptCredentialKey: fromGraph ? credentialKey(current) : prior?.lastAttemptCredentialKey ?? null,
        temporarilyUnavailable: unavailable,
      },
    }).where(where);
    if (unavailable || confirmed.reason === "APP_BLOCKED") return;
    const deliveryEnabled = process.env.WHATSAPP_HEALTH_EMAILS_ENABLED === "true";
    const kind = confirmedBlock ? confirmed.state :
      deliveryEnabled && confirmed.state === "operational" && priorBlock ? "restored" : null;
    if (kind && process.env.NODE_ENV === "production") {
      await tx.execute(sql`
        INSERT INTO whatsapp_health_notifications (user_id, changed_at, kind, verified_evidence)
        VALUES (${connection.id}, ${changedAt}, ${kind}, TRUE) ON CONFLICT DO NOTHING
      `);
    }
  });
}

async function probe(connection: Connection) {
  const observedAt = new Date().toISOString();
  let observation: WhatsAppHealthObservation = { state: "unavailable", reason: null };
  try {
    const storedToken = connection.metaAccessToken;
    const token = storedToken && isEncrypted(storedToken) ? decryptMetaCredentialOrNull(storedToken) : storedToken;
    if (token && connection.metaPhoneNumberId && connection.metaBusinessAccountId) {
      const url = new URL(`${getMetaGraphApiBase()}/${encodeURIComponent(connection.metaPhoneNumberId)}`);
      url.searchParams.set("fields", "health_status,code_verification_status");
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5_000),
        redirect: "error",
      });
      if (response.status < 500 && response.status !== 429) {
        observation = classifyWhatsAppGraphHealth(await response.json(), response.ok, {
          wabaId: connection.metaBusinessAccountId,
          phoneId: connection.metaPhoneNumberId,
        });
      }
    }
  } catch {
    // Transport, malformed responses and local credential configuration failures
    // cannot establish a provider restriction.
  }
  await recordHealth(connection, observation, observedAt, true);
}

export async function readWhatsAppHealth(userId: string) {
  const connection = await loadConnection(userId);
  return connection ? publicWhatsAppHealth(connection) : null;
}

export async function refreshWhatsAppHealth(userId: string, minIntervalMs = 30_000) {
  const connection = await loadConnection(userId);
  if (!connection) return null;
  const health = matchingHealth(connection);
  const lastAttempt = health?.lastAttemptCredentialKey === credentialKey(connection) ? health.lastAttemptAt : null;
  if (whatsappHealthMonitoringEnabled() && connection.metaConnected && (!lastAttempt || Date.now() - Date.parse(lastAttempt) >= minIntervalMs)) {
    await probe(connection);
    const refreshed = await loadConnection(userId);
    return refreshed ? publicWhatsAppHealth(refreshed) : null;
  }
  return publicWhatsAppHealth(connection);
}

export async function runWhatsAppAccountHealthCheck() {
  if (!whatsappHealthMonitoringEnabled()) return;
  let afterId = "";
  for (;;) {
    const batch = await db.select(connectionFields).from(users).where(and(
      eq(users.metaConnected, true), isNotNull(users.metaBusinessAccountId),
      isNotNull(users.metaPhoneNumberId), gt(users.id, afterId),
    )).orderBy(users.id).limit(50);
    if (!batch.length) return;
    afterId = batch[batch.length - 1].id;
    for (let index = 0; index < batch.length; index += 5) {
      await Promise.all(batch.slice(index, index + 5).map(probe));
    }
  }
}

export async function processWhatsAppHealthWebhook(body: unknown) {
  if (!whatsappHealthMonitoringEnabled()) return;
  for (const signal of parseWhatsAppHealthSignals(body, process.env.META_APP_ID?.trim())) {
    const rows = await db.select(connectionFields).from(users)
      .where(and(eq(users.metaBusinessAccountId, signal.wabaId), eq(users.metaConnected, true),
        signal.phoneId ? eq(users.metaPhoneNumberId, signal.phoneId) : undefined))
      .limit(2);
    if (rows.length !== 1) {
      console.info("[WhatsApp Health] WABA match missing or ambiguous", {
        wabaIdTail: signal.wabaId.slice(-6), matchCount: rows.length,
      });
      continue;
    }
    const connection = rows[0];
    console.info("[WhatsApp Health] Account update matched", {
      wabaIdTail: signal.wabaId.slice(-6), signal: signal.observation?.state ?? "revalidate",
    });
    if (signal.observation && signal.time && signal.time <= Date.now()) {
      await recordHealth(connection, signal.observation, new Date(signal.time).toISOString(), false);
    } else {
      await probe(connection);
    }
  }
}

export async function recordWhatsAppSendError(userId: string, phoneId: string, token: string, code: unknown) {
  if (!whatsappHealthMonitoringEnabled()) return;
  if (code !== 190 && code !== 131031) return;
  const connection = await loadConnection(userId);
  if (!connection?.metaAccessToken || connection.metaPhoneNumberId !== phoneId) return;
  const storedToken = connection.metaAccessToken;
  const currentToken = isEncrypted(storedToken) ? decryptMetaCredentialOrNull(storedToken) : storedToken;
  if (token !== currentToken) return;
  await recordHealth(connection, classifyWhatsAppGraphHealth({ error: { code } }, false),
    new Date().toISOString(), false);
}

export async function processWhatsAppFailedDelivery(wabaId: unknown, phoneId: string, code: unknown) {
  if (!whatsappHealthMonitoringEnabled()) return;
  if (typeof wabaId !== "string" || code !== 131031) return;
  const connections = await db.select(connectionFields).from(users).where(and(
    eq(users.metaBusinessAccountId, wabaId), eq(users.metaPhoneNumberId, phoneId),
    eq(users.metaConnected, true),
  )).limit(2);
  // A delayed delivery event describes its original attempt. Revalidate the
  // current connection so it cannot undo a later restoration.
  if (connections.length === 1) {
    const connection = connections[0];
    const lastAttempt = matchingHealth(connection)?.lastAttemptAt;
    if (!lastAttempt || Date.now() - Date.parse(lastAttempt) >= 30_000) await probe(connection);
  }
}
