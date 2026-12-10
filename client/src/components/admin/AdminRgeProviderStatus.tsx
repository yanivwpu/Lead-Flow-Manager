import { useQuery } from "@tanstack/react-query";

type ProviderReason = "provider_credits_exhausted" | "provider_rate_limited" |
  "provider_unavailable" | "provider_configuration_error";
type Incident = { openedAt: number; reason: ProviderReason };
type ProviderHealth = {
  latestFailure?: ProviderReason;
  lastSuccessAt?: number;
  incident?: Incident;
  recovered?: Incident & { recoveredAt: number };
};

const messages: Record<ProviderReason, string> = {
  provider_credits_exhausted: "The AI provider reported exhausted API credits.",
  provider_rate_limited: "The AI provider is rate limiting requests.",
  provider_unavailable: "The AI provider reported a connection or service failure.",
  provider_configuration_error: "The AI provider rejected the request configuration.",
};

export function AdminRgeProviderStatus({ request }: { request: (url: string) => Promise<Response> }) {
  const diagnostics = useQuery({
    queryKey: ["/api/admin/diagnostics/rge-provider"],
    queryFn: async (): Promise<ProviderHealth> => {
      const response = await request("/api/admin/diagnostics/rge-provider");
      if (!response.ok) throw new Error("Provider diagnostics unavailable");
      return response.json();
    },
    refetchInterval: 60_000,
    retry: false,
  });
  const health = diagnostics.data;
  const incident = health?.incident;
  const recovered = health?.recovered;
  const date = (time: number) => new Date(time).toLocaleString();
  return (
    <section aria-label="RGE AI provider health" className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm">
      <h2 className="font-semibold">RGE AI provider health</h2>
      {incident ? (
        <p role="alert" className="mt-1 text-red-700">
          {messages[health?.latestFailure === "provider_credits_exhausted" ? health.latestFailure : incident.reason]} Incident opened {date(incident.openedAt)}.
        </p>
      ) : (
        <p role="status" className="mt-1 text-gray-700">
          {diagnostics.isError ? "Provider diagnostics unavailable."
            : diagnostics.isPending ? "Loading provider status…"
            : health?.latestFailure ? messages[health.latestFailure]
            : recovered ? `Provider service recovered ${date(recovered.recoveredAt)}.`
            : health?.lastSuccessAt ? `Last successful provider request ${date(health.lastSuccessAt)}.`
            : "Awaiting the first provider request."}
        </p>
      )}
    </section>
  );
}
