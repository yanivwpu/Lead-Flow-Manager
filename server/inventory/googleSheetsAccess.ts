import { evaluateGrowthEngineAccess } from "../growthEngineEntitlements";
import { canUseInventoryConnector } from "./inventoryGate";

export function sheetsPilotWorkspaceIds(configuredIds = process.env.RGE_GOOGLE_SHEETS_PILOT_WORKSPACE_IDS): string[] {
  const ids = (configuredIds ?? "").split(",").map(id => id.trim());
  return ids.every(id => /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) ? [...new Set(ids)] : [];
}

export function sheetsPilotWorkspaceAllowed(workspace: string, configuredIds?: string): boolean {
  return sheetsPilotWorkspaceIds(configuredIds).includes(workspace);
}

/** An unset restriction enables self-service for entitled workspaces. */
export function sheetsWorkspaceRestriction(): string[] | undefined {
  const configured = process.env.RGE_GOOGLE_SHEETS_PILOT_WORKSPACE_IDS;
  return configured === undefined ? undefined : sheetsPilotWorkspaceIds(configured);
}

export async function canManageSheets(
  workspace: string,
  manager: boolean,
  inventoryAccess: (workspace: string) => Promise<{ ok: boolean }> = canUseInventoryConnector,
  entitlement: (workspace: string, options: { readOnly: boolean }) => Promise<{ ok: boolean }> = evaluateGrowthEngineAccess,
) {
  const restriction = sheetsWorkspaceRestriction();
  return manager && (restriction === undefined || restriction.includes(workspace)) &&
    (await inventoryAccess(workspace)).ok && (await entitlement(workspace, { readOnly: true })).ok;
}
