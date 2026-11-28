import { useTranslation } from "react-i18next";
import { ShopifyWebhookHealthSummary, webhookStatusLabel } from "./ShopifyWebhookHealthSummary";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronRight, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";
import type {
  ShopifyWebhookHealthReport,
} from "@shared/shopifyWebhookHealth";

type HealthResponse = {
  ok: boolean;
  report?: ShopifyWebhookHealthReport;
  error?: string;
};

type ReregisterResponse = {
  ok: boolean;
  report: ShopifyWebhookHealthReport;
  attempts: Array<{ topic: string; status: string; message?: string }>;
};

type DiagnosticsBodyProps = {
  enabled: boolean;
  onReregisterComplete?: () => void;
};

function ShopifyWebhookDiagnosticsBody({ enabled, onReregisterComplete }: DiagnosticsBodyProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [lastAttempts, setLastAttempts] = useState<ReregisterResponse["attempts"] | null>(null);

  const { data, isLoading, isFetching, refetch, error } = useQuery<HealthResponse>({
    queryKey: ["/api/shopify/webhooks/health"],
    enabled,
    queryFn: async () => {
      const res = await fetch("/api/shopify/webhooks/health", { credentials: "include" });
      const body = (await res.json().catch(() => ({}))) as HealthResponse;
      if (!res.ok) {
        return {
          ok: false,
          error: body.error || "Could not load webhook health",
          report: undefined,
        };
      }
      return body;
    },
    staleTime: 30_000,
    retry: false,
  });

  const reregisterMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/shopify/webhooks/reregister", {
        method: "POST",
        credentials: "include",
      });
      const body = (await res.json().catch(() => ({}))) as ReregisterResponse & { error?: string };
      if (!res.ok) {
        throw new Error(body.error || "Re-registration failed");
      }
      return body;
    },
    onSuccess: (result) => {
      setLastAttempts(result.attempts);
      queryClient.setQueryData(["/api/shopify/webhooks/health"], {
        ok: true,
        report: result.report,
      });
      onReregisterComplete?.();
      const blocked = result.attempts.filter(
        (a) =>
          a.status === "failed" ||
          a.status === "skipped_verification" ||
          a.status === "skipped_scope" ||
          a.status === "skipped_protected_data",
      ).length;
      toast({
        title: blocked > 0 ? t("shopifyWebhook.partial") : t("shopifyWebhook.updated"),
        description:
          blocked > 0
            ? t("shopifyWebhook.partialHelp")
            : t("shopifyWebhook.updatedHelp"),
        variant: blocked > 0 ? "destructive" : "default",
      });
    },
    onError: (err: Error) => {
      toast({
        title: t("shopifyWebhook.registerError"),
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const report = data?.report;
  const panelHealthy = report?.summary.healthy ?? false;
  const inlineError = data?.error || (error as Error | null)?.message;

  return (
    <div
      className={cn(
        "rounded-md border p-3 text-sm space-y-3",
        !report
          ? "border-gray-200 bg-gray-50/80"
          : panelHealthy
            ? "border-emerald-100 bg-emerald-50/80"
            : "border-amber-200 bg-amber-50/80",
      )}
      data-testid="shopify-webhook-diagnostics"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p
            className={cn(
              "font-medium",
              !report ? "text-gray-900" : panelHealthy ? "text-emerald-900" : "text-amber-950",
            )}
          >
            {t("shopifyWebhook.title")}
          </p>
          {report?.shop && (
            <p
              className={cn(
                "text-xs mt-0.5",
                panelHealthy ? "text-emerald-800/90" : "text-amber-900/90",
              )}
            >
              {report.shop}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            disabled={isFetching || reregisterMutation.isPending}
            onClick={() => refetch()}
            data-testid="button-shopify-webhook-refresh"
          >
            <RefreshCw className={cn("h-3 w-3 me-1", isFetching && "animate-spin")} />
            {t("common.refresh")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            disabled={reregisterMutation.isPending || isLoading || !report || report.permissionVerification === "unknown"}
            onClick={() => reregisterMutation.mutate()}
            data-testid="button-shopify-webhook-reregister"
          >
            {reregisterMutation.isPending ? (
              <>
                <RefreshCw className="h-3 w-3 me-1 animate-spin" />
                {t("shopifyWebhook.registering")}
              </>
            ) : (
              t("shopifyWebhook.register")
            )}
          </Button>
        </div>
      </div>

      {isLoading && <p className="text-xs text-muted-foreground">{t("shopifyWebhook.checking")}</p>}

      {inlineError && !isLoading && (
        <p className="text-xs text-gray-700" role="status">
          {t("shopifyWebhook.loadError")}
        </p>
      )}

      {report && <ShopifyWebhookHealthSummary report={report} />}
      {lastAttempts && <div className="break-words text-xs">{t("shopifyWebhook.attempts")}
        <ul>{lastAttempts.map(attempt => <li key={attempt.topic}>
          <bdi dir="ltr">{attempt.topic}</bdi>: {webhookStatusLabel(t, attempt.status)} {attempt.message && <bdi>{attempt.message}</bdi>}
        </li>)}</ul>
      </div>}

    </div>
  );
}

type AdvancedToolsProps = {
  enabled: boolean;
  onReregisterComplete?: () => void;
};

/** Collapsed by default; auto-expanded in local dev. Only mount when Shopify is linked. */
export function ShopifyWebhookAdvancedTools({ enabled, onReregisterComplete }: AdvancedToolsProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(import.meta.env.DEV);

  if (!enabled) return null;

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="pt-2 border-t border-gray-100">
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 px-2 text-xs text-gray-600 hover:text-gray-900 -ms-2"
          data-testid="button-shopify-advanced-toggle"
        >
          <ChevronRight className={cn("h-3.5 w-3.5 me-1 transition-transform", open ? "rotate-90" : "rtl:rotate-180")} />
          {t("shopifyWebhook.advanced")}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <ShopifyWebhookDiagnosticsBody enabled={enabled} onReregisterComplete={onReregisterComplete} />
      </CollapsibleContent>
    </Collapsible>
  );
}

/** @deprecated Use ShopifyWebhookAdvancedTools inside ShopifyManagePanel */
export function ShopifyWebhookDiagnostics() {
  return <ShopifyWebhookDiagnosticsBody enabled={true} />;
}
