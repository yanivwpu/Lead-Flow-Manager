import type { ZodType, ZodTypeDef } from "zod";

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
