import { useSyncExternalStore } from "react";

// The workspace selector writes an opaque revision, with no account data, after a switch.
const workspaceRevisionKey = "inbox-workspace-changed";

function readWorkspaceRevision() {
  try { return window.localStorage.getItem(workspaceRevisionKey); }
  catch { return null; }
}

function subscribeToWorkspaceRevision(onChange: () => void) {
  const listener = (event: StorageEvent) => {
    if (event.key === workspaceRevisionKey || event.key === null) onChange();
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

export function useInventoryWorkspaceRevision() {
  return useSyncExternalStore(subscribeToWorkspaceRevision, readWorkspaceRevision, () => null);
}

export function sheetsConnectionQueryKey(accountId: string | undefined, workspaceRevision: string | null) {
  return ["/api/inventory/google-sheets", accountId, workspaceRevision] as const;
}
