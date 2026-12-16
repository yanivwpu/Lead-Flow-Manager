import { createHash } from "node:crypto";
export function leadInput(body: Record<string, unknown>) {
  const field = (v: unknown, n: number) =>
    typeof v === "string" ? v.trim().slice(0, n) : "";
  const email = field(body.email, 254).toLowerCase(),
    phone = field(body.phone, 40);
  if (
    (!email && !phone) ||
    (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
    (phone && !/^\+?[\d ().-]{6,40}$/.test(phone))
  )
    return null;
  const id = field(body.lead_id ?? body.leadId, 160);
  const name = field(body.name, 180) || "TikTok Lead";
  const source = field(body.source, 80);
  const key = createHash("sha256")
    .update(
      JSON.stringify(id ? ["id", id] : ["content", name, phone, email, source]),
    )
    .digest("hex");
  return {
    key,
    name,
    phone: phone || null,
    email: email || null,
    source,
    hasId: !!id,
  };
}
export async function botRequest(
  token: string,
  method: "getMe" | "getWebhookInfo" | "setWebhook" | "deleteWebhook",
  params: Record<string, unknown> = {},
) {
  if (!/^\d+:[a-zA-Z0-9_-]+$/.test(token)) throw Error("invalid_bot");
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(6000),
    redirect: "error",
  });
  if (r.status === 401 || r.status === 404) throw Error("invalid_bot");
  if (!r.ok) throw Error("unavailable");
  const data = await r.json();
  if (!data.ok) throw Error("unavailable");
  return data.result;
}
export function assertBotOwnership(
  botId: string,
  owner: string,
  active: { userId: string; config: unknown }[],
  currentUrl: string,
  expectedUrl: string,
) {
  if (!botId || !/^\d+$/.test(botId)) throw Error("invalid_bot");
  for (const row of active) {
    const id = String((row.config as any)?.botId ?? "");
    if ((id === botId) !== (owner === row.userId)) throw Error("bot_conflict");
  }
  if (currentUrl && currentUrl !== expectedUrl) throw Error("webhook_conflict");
}
