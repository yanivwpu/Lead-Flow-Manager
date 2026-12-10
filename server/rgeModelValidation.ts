import type { ZodType, ZodTypeDef } from "zod";
import { AsyncLocalStorage } from "node:async_hooks";

export type RgeModelFailure = "provider_unavailable" | "malformed_json" | "schema_mismatch" | "unsupported_evidence";
export type RgeModelStage = "contextual_intent" | "continuation" | "draft" | "review";

export function validateRgeModelOutput<T>(output: string | { content: string } | null, schema: ZodType<T, ZodTypeDef, unknown>) {
  if (output === null) return { failure: "provider_unavailable" } as const;
  let data: unknown;
  try {
    data = JSON.parse(typeof output === "string" ? output : output.content);
  } catch {
    return { failure: "malformed_json" } as const;
  }
  const parsed = schema.safeParse(data);
  return parsed.success ? { data: parsed.data } as const : { failure: "schema_mismatch" } as const;
}

export type RgeProviderFailure = {
  reason: "provider_credits_exhausted" | "provider_rate_limited" | "provider_unavailable" | "provider_configuration_error";
  retryAfterMs?: number;
};

export type RgeProviderObservation = { startedAt: number; observedAt: number; reason?: RgeProviderFailure["reason"] };

type ProviderState = { cooldown?: { until: number; failure: RgeProviderFailure } };
const liveProvider: ProviderState = {};
const silentReplay = new AsyncLocalStorage<ProviderState>();
let observer: ((observation: RgeProviderObservation) => void) | undefined;

export function setRgeProviderObserver(record: typeof observer) {
  observer = record;
}

export function replayWithoutProviderAlerts<T>(run: () => T): T {
  return silentReplay.run({}, run);
}

/** All RGE calls use the same configured provider credential in this process. */
export async function callRgeModel<T>(call: () => Promise<T>): Promise<{ output: T | null; provider?: RgeProviderFailure }> {
  const now = Date.now();
  const state = silentReplay.getStore() ?? liveProvider;
  if (state.cooldown && state.cooldown.until > now) {
    const { failure, until } = state.cooldown;
    return { output: null, provider: { ...failure, retryAfterMs: until - now } };
  }
  state.cooldown = undefined;
  try {
    const output = await call();
    if (state === liveProvider) observer?.({ startedAt: now, observedAt: Date.now() });
    return { output };
  } catch (error) {
    const response = error as { status?: number; code?: string; message?: string; headers?: { get?: (key: string) => string | null } };
    const status = response?.status;
    const provider: RgeProviderFailure = response?.code === "credit_balance_exhausted" || response?.code === "insufficient_quota"
      ? { reason: "provider_credits_exhausted" }
      : status === 429 ? { reason: "provider_rate_limited" }
      : (status && status < 500 && status !== 408) || response?.message?.startsWith("OpenAI API key is ") ? { reason: "provider_configuration_error" }
      : { reason: "provider_unavailable" };
    if (provider.reason === "provider_rate_limited") {
      const header = response?.headers?.get?.("retry-after");
      const seconds = header ? Number(header) : NaN;
      const delay = Number.isFinite(seconds) ? seconds * 1000 : header ? Date.parse(header) - Date.now() : NaN;
      provider.retryAfterMs = Math.max(45_000, Number.isFinite(delay) ? delay : 45_000);
    }
    const cooldownMs = provider.reason === "provider_credits_exhausted" || provider.reason === "provider_configuration_error"
      ? 5 * 60_000 : provider.retryAfterMs;
    if (cooldownMs) state.cooldown = { until: Date.now() + cooldownMs, failure: provider };
    if (state === liveProvider) observer?.({ startedAt: now, observedAt: Date.now(), reason: provider.reason });
    return { output: null, provider };
  }
}
