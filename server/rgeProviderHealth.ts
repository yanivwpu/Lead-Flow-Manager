import { sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { setRgeProviderObserver, type RgeProviderObservation } from "./rgeModelValidation";
import { safeDatabaseErrorDiagnostic } from "./startupSchemaDiagnostics";

export const RGE_PROVIDER_HEALTH_SCHEMA = `
  CREATE TABLE IF NOT EXISTS rge_provider_health (
    scope text PRIMARY KEY,
    snapshot jsonb NOT NULL DEFAULT '{}'::jsonb
  );
`;

type Reason = NonNullable<RgeProviderObservation["reason"]>;
export type RgeProviderHealth = {
  observedAt?: number;
  lastSuccessAt?: number;
  lastFailureAt?: number;
  firstFailureAt?: number;
  consecutiveFailures?: number;
  latestFailure?: Reason;
  incident?: { openedAt: number; reason: Reason };
  recovered?: { openedAt: number; recoveredAt: number; reason: Reason };
};

const persistentFailureMs = 45_000;
const healthyUpdateIntervalMs = 60_000;
const scope = () => [process.env.RAILWAY_ENVIRONMENT_ID, process.env.RAILWAY_SERVICE_ID].filter(Boolean).join("/") || "local";

export function nextRgeProviderHealth(previous: RgeProviderHealth, observation: RgeProviderObservation): RgeProviderHealth {
  const { reason, observedAt, startedAt } = observation;
  if (observedAt < (previous.observedAt ?? 0)) return previous;
  if (!reason) {
    // A response to a request already in flight at the time of a failure
    // does not establish that the service has recovered.
    if (previous.lastFailureAt !== undefined && startedAt <= previous.lastFailureAt) return previous;
    return {
      observedAt, lastSuccessAt: observedAt, lastFailureAt: previous.lastFailureAt,
      recovered: previous.incident ? { ...previous.incident, recoveredAt: observedAt } : previous.recovered,
    };
  }
  const firstFailureAt = previous.firstFailureAt ?? observedAt;
  const consecutiveFailures = (previous.consecutiveFailures ?? 0) + 1;
  const openIncident = reason === "provider_credits_exhausted" || reason === "provider_configuration_error" ||
    (consecutiveFailures >= 3 && observedAt - firstFailureAt >= persistentFailureMs);
  const incident = previous.incident ?? (openIncident ? { openedAt: observedAt, reason } : undefined);
  return { ...previous, observedAt, lastFailureAt: observedAt, latestFailure: reason, firstFailureAt, consecutiveFailures, incident };
}

export async function readRgeProviderHealth() {
  const result = await db.execute<{ snapshot: RgeProviderHealth }>(sql`
    SELECT snapshot FROM rge_provider_health WHERE scope = ${scope()}
  `);
  return result.rows[0]?.snapshot ?? {};
}

export async function recordRgeProviderHealth(observation: RgeProviderObservation) {
  const key = scope();
  const transition = await db.transaction(async tx => {
    await tx.execute(sql`INSERT INTO rge_provider_health (scope) VALUES (${key}) ON CONFLICT DO NOTHING`);
    const result = await tx.execute<{ snapshot: RgeProviderHealth }>(sql`
      SELECT snapshot FROM rge_provider_health WHERE scope = ${key} FOR UPDATE
    `);
    const previous = result.rows[0].snapshot;
    const next = nextRgeProviderHealth(previous, observation);
    if (next === previous) return;
    await tx.execute(sql`UPDATE rge_provider_health SET snapshot = ${JSON.stringify(next)}::jsonb WHERE scope = ${key}`);
    if (next.incident && !previous.incident) return { event: "incident_opened", ...next.incident } as const;
    if (!next.incident && previous.incident && next.recovered) return { event: "incident_recovered", ...next.recovered } as const;
  });
  if (transition?.event === "incident_opened") console.warn("[RGE AI provider health]", transition);
  if (transition?.event === "incident_recovered") console.info("[RGE AI provider health]", transition);
}

export function startRgeProviderHealthMonitoring() {
  let lastHealthyUpdate: number | undefined;
  let lastMonitorWarning = 0;
  setRgeProviderObserver(observation => {
    if (observation.reason) lastHealthyUpdate = undefined;
    else {
      if (lastHealthyUpdate !== undefined && observation.observedAt - lastHealthyUpdate < healthyUpdateIntervalMs) return;
      lastHealthyUpdate = observation.observedAt;
    }
    void recordRgeProviderHealth(observation).catch(error => {
      lastHealthyUpdate = undefined;
      if (observation.observedAt - lastMonitorWarning < healthyUpdateIntervalMs) return;
      lastMonitorWarning = observation.observedAt;
      console.warn("[RGE AI provider health]", safeDatabaseErrorDiagnostic(error, "record_observation"));
    });
  });
}
