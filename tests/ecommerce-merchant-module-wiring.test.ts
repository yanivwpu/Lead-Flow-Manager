import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const localeCopy = (["en", "es", "he"] as const).map(language =>
  JSON.parse(readFileSync(`client/src/locales/${language}.json`, "utf8")).commerceEngine);
const dashboard=readFileSync("client/src/pages/EcommerceGrowthEngineDashboard.tsx","utf8");
const catalog=readFileSync("client/src/components/ShopifyCatalog.tsx","utf8");
const activation=readFileSync("server/ecommerceMerchantActivationRoutes.ts","utf8");
const privatePilot=readFileSync("client/src/lib/ecommercePilot.tsx","utf8");
const consent=readFileSync("client/src/components/ecommerce/ShopifyConsentEnrollment.tsx","utf8");

test("merchant dashboard reuses existing authenticated catalog and shopping components, without new sending",()=>{
 assert.match(dashboard,/import \{ ShopifyCatalog \} from "@\/components\/ShopifyCatalog"/);
 assert.match(dashboard,/import \{ ShoppingSettings \} from "@\/components\/ShoppingSettings"/);
 assert.match(dashboard,/view==="products"[\s\S]*?<ShopifyCatalog showShoppingSettings=\{!privatePilot\}/);
 assert.match(dashboard,/view==="shopping"[\s\S]*?<ShoppingSettings showDiagnostics=\{privatePilot\}\/>/);
 assert.match(catalog,/showShoppingSettings = true/);
 assert.match(catalog,/showShoppingSettings && <ShoppingSettings\s*\/>/);
 assert.doesNotMatch(dashboard,/fetch\([^\n]*method:\s*["']POST["']/);
 assert.doesNotMatch(dashboard,/ECOMMERCE_RECOVERY_SEND_ENABLED|ECOMMERCE_POST_PURCHASE_SEND_ENABLED|sendRecoveryViaMeta/);
});

test("overview only shows authenticated catalog-source metrics, never fabricated sales or inferred purchase eligibility",()=>{
 assert.match(dashboard,/withUserQueryScope\(\["\/api\/sales-catalog\/commerce\/status"\],user\?\.id\)/);
 assert.match(dashboard,/enabled:\(privatePilot \|\| activation\.data\?\.activated === true\) && !!user\?\.id && sessionAligned && data\?\.connected===true && view==="overview"/);
 assert.match(dashboard,/activation\.data\?\.activated === true && commerceStatus\.data && commerceStatus\.data\.initialSyncCompleted !== true/);
 assert.match(dashboard,/data-testid="ecommerce-catalog-summary"/);
 assert.match(dashboard,/publishedProductCount/);
 assert.match(dashboard,/eligibleProductCount/);
 assert.doesNotMatch(dashboard,/recoveredRevenue|conversionRate|totalOrders/);
});

test("automation status distinguishes actual API readiness from merchant workspace access, localized EN ES HE",()=>{
 assert.match(dashboard,/useEcommerceMerchantActivationStatus\(\)/);
 assert.match(dashboard,/outboundMessagingEnabled\?:boolean/);
 assert.match(dashboard,/const journeyLabel=hasJourneyStatus/);
 assert.match(dashboard,/data-testid="ecommerce-journey-status"/);
 assert.match(dashboard, /t\("commerceEngine.status"\)/);
 assert.match(dashboard, /t\("commerceEngine.unknownStatus"\)/);
 assert.deepEqual(localeCopy.map(copy => copy.status), ["Customer journeys off", "Recorridos de clientes desactivados", "מסעות לקוח מושבתים"]);
 assert.equal(localeCopy[0].unknownStatus, "Status unavailable");
 assert.ok(localeCopy.every(copy => copy.status !== "Workspace active"));
});

test("recovery readiness reuses the existing strict runtime schema guard without any writes or sending",()=>{
 assert.match(activation,/import \{ recoveryRuntimeSchemaReadyQuery \} from/);
 assert.match(activation,/await db\.execute\(recoveryRuntimeSchemaReadyQuery\(\)\)/);
 assert.match(activation,/recoverySchemaReady = schema\.rows\[0\]\?\.ready === true/);
 assert.match(activation,/catch \{ recoverySchemaReady = null; \}/);
 assert.match(activation,/cartExecutionEnabled: false, outboundMessagingEnabled: false/);
 assert.match(dashboard,/data-testid="ecommerce-recovery-readiness"/);
 assert.match(dashboard,/activation\.data\.recoverySchemaReady === true/);
 for (const key of ["recoveryReady", "recoveryMissing", "recoveryUnknown"]) assert.ok(dashboard.includes(`t("commerceEngine.${key}")`));
 assert.equal(localeCopy[0].recoveryReady, "Infrastructure ready. Customer delivery remains off.");
 assert.match(localeCopy[1].recoveryMissing, /Falta completar la configuración\./);
 assert.match(localeCopy[2].recoveryMissing, /משלוח הודעות מושבת\./);
 assert.doesNotMatch(activation,/\bstartCheckoutRecoveryRuntime\b|\bsendRecoveryViaMeta\b/);
});

test("shopping settings are available to merchants while private diagnostics remain pilot scoped",()=>{
 assert.match(dashboard,/useEcommercePilot\(\)/);
 assert.match(dashboard,/\{available:privatePilot\}/);
 assert.match(dashboard,/showShoppingSettings=\{!privatePilot\}/);
 assert.match(dashboard,/<ShoppingSettings showDiagnostics=\{privatePilot\}\/>/);
 assert.match(dashboard,/\{privatePilot && <p data-testid="ecommerce-recovery-readiness"/);
 assert.match(dashboard,/\{privatePilot && data\?\.connected===true && hasCatalogMetrics && commerceStatus\.data/);
});

test("cart recovery displays only existing owner-scoped checkout observation aggregates, never a send claim",()=>{
 assert.match(activation,/FROM ecommerce_abandoned_checkout_observations/);
 assert.ok(activation.includes('WHERE account_id = ${accountId} AND shop = ${state.shop}'));
 assert.ok(activation.includes("state.activated && state.connected && state.shop && recoverySchemaReady === true"));
 assert.match(activation,/due_for_review/);
 assert.doesNotMatch(activation,/INSERT INTO ecommerce_abandoned_checkout_observations|UPDATE ecommerce_abandoned_checkout_observations/);
 assert.match(dashboard,/data-testid="ecommerce-recovery-observations"/);
 assert.ok(dashboard.includes("activation.data?.recoveryObservations"));
 assert.match(dashboard, /t\("commerceEngine.observationsTitle"\)/);
 assert.deepEqual(localeCopy.map(copy => copy.observationsTitle), ["Detected checkouts", "Checkouts detectados", "תשלומים שזוהו"]);
});


test("denied Shopify private setup requests do not produce repeated background 404/409 polling",()=>{
 assert.match(privatePilot,/staleTime: 60_000/);
 assert.match(privatePilot,/refetchOnWindowFocus: false/);
 assert.match(privatePilot,/response.status === 401 \|\| response.status === 404/);
 assert.match(consent,/current\.state\.status === 'error' \? false : 15_000/);
 assert.match(consent,/retry: false/);
});
