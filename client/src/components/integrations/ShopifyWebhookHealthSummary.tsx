import React from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { formatRegionalDate } from "@/lib/regionalFormatting";
import type { ShopifyWebhookHealthReport } from "@shared/shopifyWebhookHealth";

export function webhookStatusLabel(t: TFunction, status: string) {
  switch (status) {
    case "registered": return t("shopifyWebhook.registered");
    case "missing": return t("shopifyWebhook.missing");
    case "wrong_url": return t("shopifyWebhook.wrong_url");
    case "blocked_scope": return t("shopifyWebhook.blocked_scope");
    case "app_config": return t("shopifyWebhook.app_config");
    case "permissions_unknown": return t("shopifyWebhook.permissions_unknown");
    case "registration_unknown": return t("shopifyWebhook.registration_unknown");
    case "blocked_shopify": return t("shopifyWebhook.blocked_shopify");
    case "protected_data_unconfirmed": return t("shopifyWebhook.protected_data_unconfirmed");
    case "already_registered": return t("shopifyWebhook.already_registered");
    case "failed": return t("shopifyWebhook.failed");
    case "skipped_verification": return t("shopifyWebhook.skipped_verification");
    case "skipped_scope": return t("shopifyWebhook.skipped_scope");
    case "skipped_protected_data": return t("shopifyWebhook.skipped_protected_data");
    default: return t("shopifyWebhook.unknown");
  }
}

export function ShopifyWebhookHealthSummary({ report }: { report: ShopifyWebhookHealthReport }) {
  const { t, i18n } = useTranslation();
  const status = report.summary.status === "Healthy" ? t("shopifyWebhook.healthy")
    : report.summary.status === "Action Required" ? t("shopifyWebhook.action") : t("shopifyWebhook.unavailable");
  const approveDate = formatRegionalDate(new Date(report.protectedCustomerData.reportedApprovalDate), i18n.language || "en",
    { dateStyle: "long", timeZone: "UTC" });
  const recommendations = new Map([
    ["Retry read-only verification and check Shopify authentication. Do not infer missing permissions or re-register during the audit.", t("shopifyWebhook.verifyAgain")],
    ["Approve the missing OAuth scopes in Shopify Admin, then refresh verification.", t("shopifyWebhook.authorize")],
    ["Confirm active app-level compliance subscriptions in Shopify Partner Dashboard. Review missing or incorrect callbacks and any explicit registration failures before a separately authorized correction.", t("shopifyWebhook.confirm")],
  ]);
  return <div className="space-y-2 break-words text-xs" data-testid="shopify-health-summary">
    <p className="font-medium">{status}</p>
    <p>{t("shopifyWebhook.requested")}: <bdi>{report.oauthScopesRequested.join(", ") || t("shopifyWebhook.none")}</bdi></p>
    <p>{t("shopifyWebhook.granted")}: <bdi>{report.permissionVerification === "verified" ? report.grantedScopes.join(", ") || t("shopifyWebhook.none") : t("shopifyWebhook.unavailable")}</bdi></p>
    <p>{t("shopifyWebhook.missingScopes")}: <bdi>{report.missingScopes.join(", ") || (report.permissionVerification === "unknown" ? t("shopifyWebhook.unknown") : t("shopifyWebhook.none"))}</bdi></p>
    {report.unknownScopes.length > 0 && <p>{t("shopifyWebhook.unknownScopes")}: <bdi dir="ltr">{report.unknownScopes.join(", ")}</bdi></p>}
    <p>{t("shopifyWebhook.protected", { date: approveDate })}</p>
    <ul className="space-y-1">
      {report.webhooks.map(item => {
        const requiredScopes = /^Requires ([a-z_, ]+)\.$/.exec(item.scopeNotes ?? "");
        return <li key={item.topic}>
          <strong><bdi dir="ltr">{item.restTopic}</bdi></strong> ({item.required ? t("shopifyWebhook.required") : t("shopifyWebhook.optional")}): {webhookStatusLabel(t, item.status)}
          <div>{t("shopifyWebhook.method")}: {item.registrationMethod === "graphql" ? t("shopifyWebhook.graphql") : t("shopifyWebhook.toml")}</div>
          <div>{t("shopifyWebhook.expected")}: <bdi dir="ltr">{item.expectedCallbackUrl}</bdi></div>
          <div>{t("shopifyWebhook.callback")}: {item.registeredCallbackUrl ? <bdi dir="ltr">{item.registeredCallbackUrl}</bdi> : t("shopifyWebhook.unconfirmed")}</div>
          {requiredScopes ? <div>{t("shopifyWebhook.scopeNote", { scopes: requiredScopes[1] })}</div>
            : item.status === "app_config" ? <div>{t("shopifyWebhook.tomlNote")}</div>
            : item.scopeNotes && item.status !== "permissions_unknown" && <div dir="auto">{item.scopeNotes}</div>}
        </li>;
      })}
    </ul>
    <p>{t("shopifyWebhook.failures")}: {report.failedRegistrations.length ? report.failedRegistrations.map(attempt =>
      <span className="block" key={attempt.topic}><bdi dir="ltr">{attempt.topic}</bdi>: {webhookStatusLabel(t, attempt.status)} {attempt.message && <bdi>{attempt.message}</bdi>}</span>,
    ) : t("shopifyWebhook.noFailures")}</p>
    <p>{t("shopifyWebhook.recommendation")}: <bdi>{recommendations.get(report.recommendedAction) ?? report.recommendedAction}</bdi></p>
    <p className="text-muted-foreground">{t("shopifyWebhook.audit")}</p>
  </div>;
}
