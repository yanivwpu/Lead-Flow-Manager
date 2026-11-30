export const SHEETS_SYNC_INTERVAL_MS = 15 * 60_000;
export const SHEETS_FRESHNESS_MS = 60 * 60_000;

export type SheetsSyncAction = "activate" | "sync" | "pause" | "resume";
export type SheetsInventorySyncView = {
  mode: "inactive" | "active" | "paused";
  state: "idle" | "queued" | "running" | "success" | "failed";
  freshness: "fresh" | "unconfirmed";
  total: number;
  available: number;
  unavailable: number;
  invalid: number;
  warnings: number;
  lastSuccessfulAt: string | null;
  nextSyncAt: string | null;
  error: "retry" | "mapping" | "identity" | "reconnect" | "rateLimit" | null;
};

export function sheetsInventoryIsFresh(lastSuccess: Date | null, now: number): boolean {
  return !!lastSuccess && lastSuccess.getTime() <= now && now - lastSuccess.getTime() < SHEETS_FRESHNESS_MS;
}
