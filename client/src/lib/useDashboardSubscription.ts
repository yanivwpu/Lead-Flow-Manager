import { useQuery } from "@tanstack/react-query";
import { withUserQueryScope } from "./accountQueryScope";
import { useAuth } from "./auth-context";
import { getSubscriptionApiUrl, useShopifyShopHint } from "./shopifyBillingHint";

export function useDashboardSubscription<T>(enabled = true) {
  const { user, sessionAligned } = useAuth();
  const shopHint = useShopifyShopHint();

  return useQuery<T>({
    queryKey: withUserQueryScope(["/api/subscription", shopHint ?? ""], user?.id),
    enabled: enabled && Boolean(user?.id) && sessionAligned,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const res = await fetch(getSubscriptionApiUrl(), { credentials: "include", signal });
      if (res.status === 401) throw new Error("401");
      if (!res.ok) {
        const text = (await res.text()) || res.statusText;
        throw new Error(`${res.status}: ${text}`);
      }
      return res.json();
    },
  });
}
