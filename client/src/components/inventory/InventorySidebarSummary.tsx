import { useTranslation } from "react-i18next";
import { RGE_INVENTORY_SETTINGS_HASH } from "@shared/rgePaths";
import { useQuery } from "@tanstack/react-query";
import { Home, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { fetchInventorySourcesBundle, fetchInventoryStatus } from "@/lib/inventoryApi";
import { inventorySourcesQueryKey, normalizeInventorySourcesQueryData } from "@/lib/inventorySourceFormState";
import { fetchSheetsConnection } from "./GoogleSheetsInventoryCard";
import { sheetsConnectionQueryKey, useInventoryWorkspaceRevision } from "@/lib/inventoryWorkspaceRevision";
import { isWorkspaceInventoryConnected } from "@shared/inventory/inventoryWorkspaceConnected";

export function InventorySidebarSummary() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { data: status, isLoading: statusLoading, isError: statusError } = useQuery({
    queryKey: ["/api/inventory/status"],
    queryFn: fetchInventoryStatus,
    staleTime: 30_000,
  });

  const { data: sources = [], isLoading: sourcesLoading, isError: sourcesError } = useQuery({
    queryKey: inventorySourcesQueryKey(user?.id),
    queryFn: fetchInventorySourcesBundle,
    select: (bundle) => normalizeInventorySourcesQueryData(bundle).sources,
    enabled: !!status?.canUse,
    staleTime: 5_000,
  });

  const workspaceRevision = useInventoryWorkspaceRevision();
  const { data: sheets, isLoading: sheetsLoading, isError: sheetsError } = useQuery({
    queryKey: sheetsConnectionQueryKey(user?.id, workspaceRevision),
    queryFn: fetchSheetsConnection,
    enabled: !!status?.canUse && !!user?.id,
    staleTime: 5_000,
    retry: 1,
  });

  const sheetsConnected = sheets?.status === "connected" &&
    sheets.sync?.mode === "active" && !!sheets.sync.lastSuccessfulAt;
  const connected = isWorkspaceInventoryConnected(sources) || sheetsConnected;
  const hasSource = sources.length > 0 || (sheets != null && ["connected", "configuring", "error"].includes(sheets.status));
  const isLoading = statusLoading || (status?.canUse && !connected && (sourcesLoading || sheetsLoading));
  const hasError = statusError || (!connected && (sourcesError || sheetsError));

  const statusLabel = !status?.canUse
    ? t("rgeApp.inventoryUnavailable")
    : connected
      ? t("rgeApp.connected")
      : hasSource
        ? t("rgeApp.setup")
        : t("rgeApp.notConnected");

  const statusClass = connected
    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
    : hasSource
      ? "bg-amber-50 text-amber-800 border-amber-200"
      : "bg-slate-50 text-slate-600 border-slate-200";

  return (
    <Card data-testid="inventory-sidebar-summary">
      <CardHeader className="p-4 pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <Home className="w-4 h-4 text-brand-green" />
          {t("rgeApp.inventorySources")}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-4 text-sm">
        {hasError ? <p role="alert" className="text-slate-700">{t("rgeApp.statusUnavailable")}</p> : isLoading ? (
          <div className="flex items-center text-muted-foreground text-xs">
            <Loader2 className="h-3.5 w-3.5 animate-spin me-1.5" />
            {t("common.loading")}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {status?.featureEnabled ? (
              <a href={`#${RGE_INVENTORY_SETTINGS_HASH}`} className="font-medium text-slate-700 underline-offset-4 hover:underline">{t("rgeApp.manageSources")}</a>
            ) : <span className="text-slate-700">{t("rgeApp.listingFeeds")}</span>}
            <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-semibold", statusClass)}>{statusLabel}</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
