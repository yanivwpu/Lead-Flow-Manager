export type ConnectionState =
  | "disconnected"
  | "authorization_pending"
  | "setup_incomplete"
  | "connected"
  | "needs_attention"
  | "account_conflict"
  | "provider_restricted"
  | "temporarily_unavailable";
export type HealthEvidence = {
  isConnected: boolean;
  isEnabled: boolean;
  healthy: boolean | null;
  conflict?: boolean;
  restricted?: boolean;
  expired?: boolean;
  pending?: boolean;
  incomplete?: boolean;
  checks?: { tokenValid?: boolean | null; subscriptionOk?: boolean | null };
};
export function readiness(e: HealthEvidence): ConnectionState {
  if (e.conflict) return "account_conflict";
  if (e.restricted) return "provider_restricted";
  if (e.pending && !e.isConnected) return "authorization_pending";
  if (e.expired) return "needs_attention";
  if (e.incomplete) return "setup_incomplete";
  if (!e.isConnected) return "disconnected";
  if (!e.isEnabled) return "setup_incomplete";
  if (e.healthy === false || e.checks?.tokenValid === false)
    return "needs_attention";
  if (e.checks?.subscriptionOk === false) return "setup_incomplete";
  if (e.healthy !== true) return "temporarily_unavailable";
  return "connected";
}
