import { useSyncExternalStore } from "react";
import type { SheetMapping, SheetPreview } from "@shared/inventory/googleSheetsInventory";

export type SheetsEditorScope = {
  accountId: string;
  workspaceId: string;
  workspaceRevision: string | null;
  pathname: string;
};

type Draft = {
  url: string;
  tabs: { id: number; title: string }[];
  tabId?: number;
  headers: string[];
  mapping: SheetMapping;
  result?: { preview: SheetPreview; proof: string };
  authorized: boolean;
  busy: boolean;
  message: string;
  error: string;
};

type EditorSession = { scope: SheetsEditorScope; draft: Draft };

// Document-local memory survives React remounts without writing private sheet data to browser storage.
let session: EditorSession | undefined;
let stopWatching: (() => void) | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(next: EditorSession | undefined) {
  session = next;
  for (const listener of listeners) listener();
}

export function closeSheetsEditor(scope: SheetsEditorScope) {
  if (session?.scope !== scope) return;
  stopWatching?.();
  stopWatching = undefined;
  publish(undefined);
}

export function openSheetsEditor(scope: Omit<SheetsEditorScope, "pathname">, url = "", oauthResult = "") {
  if (session) closeSheetsEditor(session.scope);
  const activeScope = { ...scope, pathname: window.location.pathname };
  const onNavigation = () => {
    if (window.location.pathname !== activeScope.pathname) closeSheetsEditor(activeScope);
  };
  const onPageHide = () => closeSheetsEditor(activeScope);
  const onWorkspaceChange = (event: StorageEvent) => {
    if (event.key === "inbox-workspace-changed") closeSheetsEditor(activeScope);
  };
  const routeEvents = ["pushState", "replaceState", "popstate"];
  for (const event of routeEvents) window.addEventListener(event, onNavigation);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("storage", onWorkspaceChange);
  stopWatching = () => {
    for (const event of routeEvents) window.removeEventListener(event, onNavigation);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("storage", onWorkspaceChange);
  };
  publish({
    scope: activeScope,
    draft: {
      url, tabs: [], headers: [], mapping: {},
      authorized: false, busy: false, message: "", error: oauthResult === "authorized" ? "" : oauthResult,
    },
  });
}

export function useSheetsEditorScope() {
  return useSyncExternalStore(subscribe, () => session?.scope, () => undefined);
}

export function useSheetsEditorDraft(scope: SheetsEditorScope) {
  return useSyncExternalStore(subscribe, () => session?.scope === scope ? session.draft : undefined, () => undefined);
}

export function updateSheetsDraft(scope: SheetsEditorScope, update: Partial<Draft> | ((draft: Draft) => Partial<Draft>)) {
  if (session?.scope !== scope) return;
  const patch = typeof update === "function" ? update(session.draft) : update;
  publish({ scope, draft: { ...session.draft, ...patch } });
}
