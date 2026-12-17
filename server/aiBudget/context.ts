import { AsyncLocalStorage } from "node:async_hooks";
import type { Request } from "express";

export type AiCallMode = "interactive" | "unattended" | "background";
export type AiCallContext = {
  workspaceId?: string;
  conversationId?: string;
  feature: string;
  mode: AiCallMode;
  requestKey?: string;
  signal?: AbortSignal;
};

const context = new AsyncLocalStorage<AiCallContext>();
export const withAiCallContext = <T>(value: AiCallContext, fn: () => T): T => context.run(value, fn);
export const currentAiCallContext = (): AiCallContext | undefined => context.getStore();

export function requestAiCallContext(req: Request): AiCallContext {
  const path = req.path;
  const feature = /prospect/.test(path) ? "prospect_ai"
    : /shopping|checkout|shopify/.test(path) ? "shopping"
    : /test-chat/.test(path) ? "ai_test_chat"
    : /extract|summarize|memory|snapshot|suggest/.test(path) ? "inbox_assistance"
    : /knowledge|scan/.test(path) ? "website_knowledge"
    : /inventory|realtor|rge/.test(path) ? "rge"
    : /automation|workflow/.test(path) ? "workflows"
    : "app_ai";
  const unattended = path === "/api/ai/suggest-reply" &&
    (req.body?.autoDispatch === true || req.body?.automaticSuggestion === true);
  return { workspaceId: req.user?.id, feature, mode: unattended ? "unattended" : req.user ? "interactive" : "background" };
}
