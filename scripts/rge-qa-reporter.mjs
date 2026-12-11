// Node's test stream contains fixture text and error objects. Publish only the
// journey outcomes, the failing source assertion, and a recognized safe reason.
export default async function* report(source) {
  const journeys = [];
  const failedAssertions = [];
  let passing = 0;
  for await (const event of source) {
    if (event.type === "test:stdout") {
      for (const line of event.data.message.split("\n")) {
        const prefix = "RGE persisted journey ";
        if (!line.startsWith(prefix)) continue;
        const { locale, mode, turns, configuredModel, legacyReentry } = JSON.parse(line.slice(prefix.length));
        journeys.push({ locale, mode, turns, configuredModel, legacyReentry });
      }
    }
    if (event.type === "test:pass" && event.data.nesting === 0) passing++;
    if (event.type === "test:fail") {
      const cause = event.data.details?.error?.cause;
      const stack = cause?.stack ?? "";
      const source = /tests\/(?:fixtures\/)?[\w.-]+\.(?:ts|mjs):\d+:\d+/u.exec(stack)?.[0];
      const code = typeof cause?.code === "string" && /^[A-Z_]{1,64}$/u.test(cause.code) ? cause.code : null;
      const label = /^(legacy_[a-z_]+(?::(?:en|es|he):(?:true|false))?|(?:en|es|he) [a-z0-9-]+)(?=[:\n ]|$)/u.exec(cause?.message ?? "")?.[0];
      const reason = /\b(provider_unavailable|provider_configuration_error|provider_rate_limited|provider_credits_exhausted|revision_mismatch)\b/u.exec(cause?.message ?? "")?.[0];
      failedAssertions.push({ source: source ?? null, code, label: label ?? null, reason: reason ?? null });
    }
  }
  if (journeys.length !== 6) failedAssertions.push({ label: "six_multilingual_journeys", observed: journeys.length });
  const turns = journeys.reduce((count, journey) => count + journey.turns, 0);
  if (turns !== 129) failedAssertions.push({ label: "129_customer_turns", observed: turns });
  yield JSON.stringify({ result: failedAssertions.length ? "failed" : "passed", deliveryDisabled: true, passing, turns,
    journeys, failedAssertions }) + "\n";
}
