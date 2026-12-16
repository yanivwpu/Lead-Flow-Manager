import { z } from "zod";

export const aiLimitsSchema = z.object({
  daily: z.number().int().min(1).max(1_000_000_000_000).optional(),
  monthly: z.number().int().min(1).max(1_000_000_000_000).optional(),
}).strict();

export const aiSettingsSchema = z.object({
  enforceFinancialLimits: z.boolean().default(false),
  paused: z.boolean().default(false),
  unattendedPaused: z.boolean().default(false),
  backgroundPaused: z.boolean().default(false),
  platform: aiLimitsSchema.default({}),
  workspace: aiLimitsSchema.default({}),
  conversation: aiLimitsSchema.default({}),
  paidFiveMinuteWorkspace: z.number().int().min(1).max(100_000).default(200),
  paidFiveMinutePlatform: z.number().int().min(1).max(1_000_000).default(2_000),
  unattendedHourlyWorkspace: z.number().int().min(1).max(100_000).default(600),
  unattendedDailyConversation: z.number().int().min(1).max(10_000).default(40),
  workspaceOverrides: z.record(z.string().uuid(), aiLimitsSchema).default({}),
}).strict();

export type AiCostSettings = z.infer<typeof aiSettingsSchema>;
export const defaultAiCostSettings = aiSettingsSchema.parse({});

const priceMicrousdPerToken = {
  "gpt-4o": [2.5, 10],
  "gpt-4o-mini": [0.15, 0.6],
} as const;

export function estimateAiCost(model: string, input: number, output: number): number {
  const price = priceMicrousdPerToken[model as keyof typeof priceMicrousdPerToken];
  if (!price) throw new AiBudgetError("unpriced_model");
  return Math.ceil(input * price[0] + output * price[1]);
}

export class AiBudgetError extends Error {
  constructor(public readonly code: string) {
    super("AI assistance is temporarily unavailable.");
    this.name = "AiBudgetError";
  }
}

type Turn = {role: "system" | "user" | "assistant"; content: string};
// Bound the actual serialized provider input. UTF-8 bytes are also a conservative
// token estimate for these models. Preserve the first instruction and latest turn.
export function boundAiMessages(messages: Turn[], maxBytes = 48_000): Turn[] {
  const bytes = (turn: Turn) => {
    if (typeof turn?.content !== "string" || !["system","user","assistant"].includes(turn.role)) {
      throw new AiBudgetError("invalid_input");
    }
    return Buffer.byteLength(turn.content, "utf8") + 32;
  };
  if (messages.length <= 2) {
    if (messages.reduce((sum, message) => sum + bytes(message), 0) > maxBytes) {
      throw new AiBudgetError("input_too_large");
    }
    return messages.slice();
  }
  const first = messages[0];
  const last = messages[messages.length - 1];
  const tail = [last];
  let used = bytes(first) + bytes(last);
  if (used > maxBytes) throw new AiBudgetError("input_too_large");
  for (let index = messages.length - 2; index > 0 && tail.length < 47; index--) {
    const message = messages[index];
    const size = bytes(message);
    if (used + size > maxBytes) break;
    used += size;
    tail.push(message);
  }
  return [first, ...tail.reverse()];
}
