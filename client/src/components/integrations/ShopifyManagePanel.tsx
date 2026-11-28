import { useTranslation } from "react-i18next";
import { ShopifySimpleSetup } from "./ShopifySimpleSetup";
import { ShopifySupportContact } from "@/components/ShopifySupportContact";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { withUserQueryScope } from "@/lib/accountQueryScope";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { ShopifyWebhookAdvancedTools } from "./ShopifyWebhookDiagnostics";

export type ShopifyConnectionStatus = {
  connected: boolean;
  shop: string | null;
  syncEnabled: boolean;
  integrationId: string | null;
  uninstalled?: boolean;
};

type Props = {
  onConnect: () => void;
  onDisconnect: (integrationId: string) => void;
  disconnectPending?: boolean;
  onToggleSync: (integrationId: string, isActive: boolean) => void;
  toggleSyncPending?: boolean;
};

export function ShopifyManagePanel({
  onConnect,
  onDisconnect,
  disconnectPending,
  onToggleSync,
  toggleSyncPending,
}: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const { data: status, isLoading, isFetching, error } = useQuery<ShopifyConnectionStatus>({
    queryKey: withUserQueryScope(["/api/shopify/connection-status"], user?.id),
    queryFn: async () => {
      const res = await fetch("/api/shopify/connection-status", { credentials: "include" });
      const body = (await res.json().catch(() => ({}))) as ShopifyConnectionStatus & { error?: string };
      if (!res.ok) {
        throw new Error(body.error || "Could not load Shopify status");
      }
      return body;
    },
    staleTime: 30_000,
  });

  const connected = !!status?.connected;
  const integrationId = status?.integrationId ?? null;

  if (isLoading) {
    return <p className="text-sm text-muted-foreground py-2">{t("shopifyConnection.loading")}</p>;
  }

  if (error) {
    return (
      <p className="text-sm text-gray-600" role="status">
        {t("shopifyConnection.loadError")}
      </p>
    );
  }

  if (!connected) {
    return (
      <div className="space-y-4" data-testid="shopify-manage-not-connected">
        <div
          className="rounded-lg border border-gray-200 bg-gray-50/80 p-4 text-sm space-y-2"
          role="status"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-gray-900">{t("commerceEngine.disconnected")}</p>
            <Badge variant="outline" className="text-[10px] border-gray-300 text-gray-700">
              {t("shopifyConnection.disconnected")}
            </Badge>
          </div>
          <p className="text-xs text-gray-600 leading-relaxed">
            {status?.uninstalled
              ? t("shopifyConnection.uninstalled")
              : t("shopifyConnection.installHint")}
          </p>
          {status?.shop && (
            <p className="text-xs text-gray-500">
              {t("shopifyConnection.lastShop")}: <bdi dir="ltr" className="break-all font-medium text-gray-700">{status.shop}</bdi>
            </p>
          )}
        </div>
        <Button
          type="button"
          className="w-fit max-w-full whitespace-normal bg-brand-green hover:bg-brand-green/90"
          onClick={onConnect}
          data-testid="button-shopify-reconnect"
        >
          {status?.uninstalled ? t("shopifyConnection.reconnect") : t("commerceEngine.start")}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="shopify-manage-connected">
      <ShopifySimpleSetup syncEnabled={!!status.syncEnabled} />
      <ShopifySupportContact manage />
      <div className="rounded-lg border border-emerald-100 bg-emerald-50/80 p-4 text-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold text-emerald-950">{t("commerceEngine.connected")}</p>
          <Badge className="text-[10px] bg-emerald-600 text-white">{t("shopifyConnection.active")}</Badge>
        </div>
        {status?.shop && (
          <div className="grid gap-1 sm:grid-cols-[120px_minmax(0,1fr)] sm:items-start text-xs sm:text-sm">
            <span className="text-emerald-800">{t("shopifyConnection.shop")}</span>
            <bdi dir="ltr" className="font-medium text-emerald-950 break-all sm:text-end">{status.shop}</bdi>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 pt-1">
          <div>
            <p className="text-sm font-medium text-emerald-950">{t("shopifyConnection.sync")}</p>
            <p className="text-xs text-emerald-900/80 mt-0.5">
              {status.syncEnabled
                ? t("shopifyConnection.syncOn")
                : t("shopifyConnection.syncOff")}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Switch
              aria-label={t("shopifyConnection.sync")}
              checked={!!status.syncEnabled}
              disabled={!integrationId || toggleSyncPending}
              onCheckedChange={(checked) => {
                if (integrationId) onToggleSync(integrationId, checked);
              }}
              data-testid="switch-shopify-sync"
            />
            <span className={cn("text-xs font-medium", status.syncEnabled ? "text-emerald-900" : "text-gray-500")}>
              {status.syncEnabled ? t("shopifyConnection.on") : t("shopifyConnection.off")}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between pt-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="border-gray-200 text-gray-700 hover:bg-red-50 hover:text-red-600"
          disabled={!integrationId || disconnectPending}
          onClick={() => {
            if (integrationId) onDisconnect(integrationId);
          }}
          data-testid="button-disconnect-shopify"
        >
          {t("shopifyConnection.disconnect")}
        </Button>
        {isFetching && (
          <span className="text-xs text-muted-foreground">{t("shopifyConnection.updating")}</span>
        )}
      </div>

      <ShopifyWebhookAdvancedTools
        enabled={connected}
        onReregisterComplete={() => {
          void queryClient.invalidateQueries({ queryKey: ["/api/shopify/connection-status"] });
        }}
      />
    </div>
  );
}
