import { currentAiCallContext, type AiCallContext } from "./aiBudget/context";
import { aiCostLedger } from "./aiBudget/ledger";
import { boundAiMessages } from "./aiBudget/policy";
import OpenAI from "openai";
import { resolveOpenAiApiKey } from "@shared/openaiApiKey";

export type AIProviderType = "openai" | "anthropic" | "google";
export type AIModelCapability = "reply" | "extraction" | "summarization" | "automation";

export interface AIProviderConfig {
  provider: AIProviderType;
  model: string;
  maxTokens?: number;
}

export interface AIModelRegistry {
  reply: AIProviderConfig;
  extraction: AIProviderConfig;
  summarization: AIProviderConfig;
  automation: AIProviderConfig;
}

const DEFAULT_MODEL_REGISTRY: AIModelRegistry = {
  reply: { provider: "openai", model: "gpt-4o", maxTokens: 250 },
  extraction: { provider: "openai", model: "gpt-4o-mini", maxTokens: 400 },
  summarization: { provider: "openai", model: "gpt-4o-mini", maxTokens: 400 },
  automation: { provider: "openai", model: "gpt-4o", maxTokens: 1000 },
};

function buildOpenAiClient(): OpenAI {
  const resolved = resolveOpenAiApiKey();
  if (!resolved.ok) {
    // Construct with a placeholder; complete() will throw the actionable reason.
    return new OpenAI({
      apiKey: "missing-openai-key",
      baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
    });
  }
  return new OpenAI({
    apiKey: resolved.apiKey,
    baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
  });
}

type CompletionOptions = {
  jsonMode?: boolean;
  maxTokens?: number;
  returnUsage?: boolean;
  timeoutMs?: number;
  logErrors?: boolean;
  model?: string;
  temperature?: number;
  context?: Partial<AiCallContext>;
};

export class AIProvider {
  private openaiClient: OpenAI;
  private modelRegistry: AIModelRegistry;

  constructor(private readonly ledger: typeof aiCostLedger = aiCostLedger) {
    this.openaiClient = buildOpenAiClient();
    this.modelRegistry = { ...DEFAULT_MODEL_REGISTRY };
  }

  getModelConfig(capability: AIModelCapability): AIProviderConfig {
    return this.modelRegistry[capability];
  }

  setModelConfig(capability: AIModelCapability, config: AIProviderConfig): void {
    this.modelRegistry[capability] = config;
  }

  private ensureOpenAiKey(): void {
    const resolved = resolveOpenAiApiKey();
    if (!resolved.ok) {
      throw new Error(resolved.reason);
    }
    // Rebuild client if env was corrected after boot (e.g. tests).
    this.openaiClient = new OpenAI({
      apiKey: resolved.apiKey,
      baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
    });
  }

  async complete(
    capability: AIModelCapability,
    messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
    options?: CompletionOptions,
  ): Promise<string | { content: string; usage?: { promptTokens: number; completionTokens: number } }> {
    const config = { ...this.getModelConfig(capability), ...(options?.model ? { model: options.model } : {}) };
    
    if (config.provider === "openai") {
      this.ensureOpenAiKey();
      return this.openaiComplete(config, capability, messages, options);
    }
    
    throw new Error(`Provider ${config.provider} not yet implemented`);
  }

  private async openaiComplete(
    config: AIProviderConfig,
    capability: AIModelCapability,
    messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
    options?: CompletionOptions
  ): Promise<string | { content: string; usage?: { promptTokens: number; completionTokens: number } }> {
    const bounded = boundAiMessages(messages);
    const maxOutput = Math.max(1, Math.min(3_000, options?.maxTokens || config.maxTokens || 500));
    const context: AiCallContext = {
      feature: capability, mode: "background", ...currentAiCallContext(), ...options?.context,
    };
    const reservation = await this.ledger.reserve({
      ...context, model: config.model, maxOutput,
      estimatedInput: bounded.reduce((sum, turn) => sum + Buffer.byteLength(turn.content, "utf8") + 32, 16),
    });
    try {
      const response = await this.openaiClient.chat.completions.create({
        model: config.model,
        messages: bounded,
        store: false,
        max_completion_tokens: maxOutput,
        ...(options?.temperature === undefined ? {} : { temperature: options.temperature }),
        ...(options?.jsonMode ? { response_format: { type: "json_object" as const } } : {}),
      }, { timeout: options?.timeoutMs ?? 30_000, maxRetries: 0, signal: context.signal });
      await this.ledger.settle(reservation, config.model, response.usage).catch(() => {
        console.warn("[AIProvider] Usage settlement pending");
      });

      const content = response.choices[0]?.message?.content || "";
      if (options?.returnUsage) {
        return {
          content,
          usage: {
            promptTokens: response.usage?.prompt_tokens ?? 0,
            completionTokens: response.usage?.completion_tokens ?? 0,
          },
        };
      }
      return content;
    } catch (error) {
      await this.ledger.settle(reservation, config.model).catch(() => {});
      const status = error instanceof OpenAI.APIError ? error.status : undefined;
      if (options?.logErrors !== false) console.warn("[AIProvider] Request failed", { status, model: config.model });
      // Callers also log or persist errors. Never propagate provider response text.
      throw Object.assign(new Error(status ? `OpenAI request failed (HTTP ${status})` : "OpenAI request failed"), { status });
    }
  }
}

export const aiProvider = new AIProvider();
