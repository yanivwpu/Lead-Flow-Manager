import { useMobileDataReadiness } from "@/hooks/use-mobile-data-readiness";
import { normalizeUserLanguage } from "@shared/userLanguage";
import { formatRegionalDate, formatRegionalNumber } from "@/lib/regionalFormatting";
import { CommerceGuide, CommerceGuideLink } from "@/components/ecommerce/CommerceGuide";
import { EcommerceWorkspaceBoundary, useEcommercePilot } from "@/lib/ecommercePilot";
import { useTranslation } from "react-i18next";
import { Link, useSearch } from "wouter";
import { ShoppingBag, Package, ShoppingCart, Brain, RefreshCw, Repeat2, Settings, CheckCircle2, ArrowRight, ListTodo } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { withUserQueryScope } from "@/lib/accountQueryScope";
import { ShopifySimpleSetup } from "@/components/integrations/ShopifySimpleSetup";
import { ShopifyPostPurchasePreview } from "@/components/ecommerce/ShopifyPostPurchasePreview";
import { ShopifyTemplateSetup } from "@/components/ecommerce/ShopifyTemplateSetup";
import { ShopifyCatalog } from "@/components/ShopifyCatalog";
import { ShoppingSettings } from "@/components/ShoppingSettings";
import { useEcommerceMerchantActivationStatus } from "@/lib/ecommerceMerchantActivation";
import { EcommerceGrowthEngineOnboarding } from "./EcommerceGrowthEngineOnboarding";

type View = "overview" | "products" | "orders" | "shopping" | "recovery" | "post" | "settings";
export function EcommerceGrowthEngineDashboardContent() {
 const {t,i18n}=useTranslation();
 const locale=normalizeUserLanguage(i18n.resolvedLanguage || i18n.language) ?? "en";
 const search=useSearch();
 const selected=new URLSearchParams(search).get("view");
 const view:View=(["overview","products","orders","shopping","recovery","post","settings"] as string[]).includes(selected || "") ? selected as View : "overview";
 const {user,sessionAligned}=useAuth();
 // Only the already-authorized private pilot sees in-development merchant controls.
 const {available:privatePilot}=useEcommercePilot();
 const {data,isLoading,isError,refetch,dataUpdatedAt}=useQuery<{connected:boolean;shop:string|null;syncEnabled:boolean}>({
   queryKey:withUserQueryScope(["/api/shopify/connection-status"],user?.id),
   queryFn:async()=>{const response=await fetch("/api/shopify/connection-status",{credentials:"include"});if(!response.ok)throw new Error("Connection unavailable");return response.json();},
   enabled:!!user?.id && sessionAligned,retry:false
 });
  useMobileDataReadiness(!isLoading && !isError, dataUpdatedAt);
 const activation = useEcommerceMerchantActivationStatus();
 const commerceStatus = useQuery<{publishedProductCount?:number;eligibleProductCount?:number;initialSyncCompleted?:boolean;sourceId?:string|null}>({
   queryKey:withUserQueryScope(["/api/sales-catalog/commerce/status"],user?.id),
   // Reuse the existing read-only catalog status for activated merchants, not only the private pilot.
   enabled:(privatePilot || activation.data?.activated === true) && !!user?.id && sessionAligned && data?.connected===true && view==="overview",
   retry:false,
   queryFn:async()=>{
     const response=await fetch("/api/sales-catalog/commerce/status",{credentials:"include",cache:"no-store"});
     if(!response.ok)throw new Error("Catalog unavailable");
     return response.json();
   }
 });
 const catalogMetrics = commerceStatus.data;
 const hasCatalogMetrics = Number.isFinite(catalogMetrics?.publishedProductCount) || Number.isFinite(catalogMetrics?.eligibleProductCount);
 const hasJourneyStatus=!activation.isLoading&&!activation.isError && typeof (activation.data as {outboundMessagingEnabled?:boolean}|undefined)?.outboundMessagingEnabled === "boolean";
 const journeyLabel=hasJourneyStatus ? ((activation.data as {outboundMessagingEnabled?:boolean}).outboundMessagingEnabled === true ? t("commerceEngine.enabledStatus") : t("commerceEngine.status")) : t("commerceEngine.unknownStatus");
 const labels:{id:View;label:string;icon:typeof ShoppingBag}[]=[
  {id:"overview",label:t("commerceEngine.overview"),icon:ShoppingBag},{id:"products",label:t("commerceEngine.products"),icon:Package},{id:"orders",label:t("commerceEngine.orders"),icon:ShoppingCart},
  {id:"shopping",label:t("commerceEngine.shopping"),icon:Brain},{id:"recovery",label:t("commerceEngine.recovery"),icon:RefreshCw},{id:"post",label:t("commerceEngine.post"),icon:Repeat2},{id:"settings",label:t("commerceEngine.settings"),icon:Settings}
 ];
 const catalog="/app/sales-catalog?source=shopify";
 const links=[{label:t("commerceEngine.seeCatalog"),href:catalog},{label:t("commerceEngine.seeContacts"),href:"/app/contacts"},{label:t("commerceEngine.seeTasks"),href:"/app/followups"},{label:t("commerceEngine.seeBrain"),href:"/app/ai-brain"}];
 const heading=labels.find(x=>x.id===view)?.label || t("commerceEngine.overview");
 return <main data-testid="ecommerce-growth-engine-dashboard" dir={locale==="he"?"rtl":"ltr"} lang={locale} className="mx-auto w-full max-w-6xl space-y-6 p-4 pb-16 sm:p-8">
   <header className="rounded-2xl border border-blue-100 bg-white p-5 sm:p-6">
     <div className="flex flex-wrap items-start justify-between gap-3">
       <div><div className="mb-2 flex items-center gap-2 text-xs font-semibold text-blue-700"><ShoppingBag className="h-4 w-4"/> Shopify</div><h1 className="text-2xl font-bold text-slate-950">{t("commerceEngine.title")}</h1><p className="mt-1 text-sm text-slate-600">{t("commerceEngine.subtitle")}</p></div>
       <CommerceGuideLink/><span data-testid="ecommerce-journey-status" className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">{journeyLabel}</span>
     </div>
     <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-slate-600">
       {!isLoading && !isError && data?.connected ? <CheckCircle2 className="h-4 w-4 text-emerald-600"/>:null}
       <span role="status" aria-busy={isLoading}>{isLoading?t("commerceEngine.checkingConnection"):isError?t("commerceEngine.unavailable"):data?.connected?t("commerceEngine.connected"):t("commerceEngine.disconnected")}</span>
       {data?.connected && data.shop && <bdi className="max-w-full break-all text-xs" dir="ltr">· {data.shop}</bdi>}
       {isError && <button type="button" className="font-medium text-blue-700 underline" onClick={() => void refetch()}>{t("common.tryAgain")}</button>}
       {!isError && !data?.connected && !isLoading && <Link href="/app/integrations?setup=shopify" className="font-medium text-blue-700">{t("commerceEngine.start")}</Link>}
     </div>
   </header>
   <section aria-label={heading} className="space-y-4">
     <h2 className="text-xl font-semibold text-slate-950">{heading}</h2>
     {view==="overview" && <>
       {privatePilot && data?.connected===true && hasCatalogMetrics && commerceStatus.data && !commerceStatus.isError &&
         <p data-testid="ecommerce-catalog-summary" className="text-sm text-slate-600">
           {t("commerceEngine.published")}: {typeof commerceStatus.data.publishedProductCount === "number" && Number.isFinite(commerceStatus.data.publishedProductCount) ? formatRegionalNumber(commerceStatus.data.publishedProductCount, locale) : "—"}
           <span className="mx-2" aria-hidden="true">·</span>
           {t("commerceEngine.available")}: {typeof commerceStatus.data.eligibleProductCount === "number" && Number.isFinite(commerceStatus.data.eligibleProductCount) ? formatRegionalNumber(commerceStatus.data.eligibleProductCount, locale) : "—"}
         </p>}
       {privatePilot && data?.connected === true && commerceStatus.isSuccess && !hasCatalogMetrics &&
         <p className="text-sm text-slate-600">{t("commerceEngine.noCatalogMetrics")}</p>}
       {activation.data?.activated === true && commerceStatus.data && commerceStatus.data.initialSyncCompleted !== true &&
         <div data-testid="ecommerce-first-catalog-sync" role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 sm:p-5">
           <div className="max-w-2xl"><h3 className="font-semibold text-blue-950">{t("commerceEngine.firstSyncTitle")}</h3><p className="mt-1 text-sm text-blue-900">{t("commerceEngine.firstSyncHelp")}</p></div>
           <Link href="/app/ecommerce-growth-engine?view=products" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">{t("commerceEngine.firstSyncAction")}<ArrowRight className="h-4 w-4 shrink-0 rtl:rotate-180"/></Link>
         </div>}
       <div className="grid gap-3 sm:grid-cols-3">
         {[{label:t("commerceEngine.products"),href:catalog,icon:Package},{label:t("commerceEngine.orders"),href:"/app/ecommerce-growth-engine?view=orders",icon:ShoppingCart},{label:t("commerceEngine.orderTasks"),href:"/app/followups",icon:ListTodo}].map(c=><Link key={c.href} href={c.href} className="block rounded-xl border border-slate-200 bg-white p-5 hover:border-blue-300"><c.icon className="mb-3 h-5 w-5 text-blue-600"/><div className="font-semibold">{c.label}</div><p className="mt-2 text-xs text-slate-500">{t("commerceEngine.manage")} <ArrowRight className="inline h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true"/></p></Link>)}
       </div>
       <div className="rounded-xl border border-slate-200 bg-white p-5"><h3 className="font-semibold">{t("commerceEngine.recent")}</h3><div className="mt-3 grid gap-2 sm:grid-cols-2">{links.map(l=><Link key={l.href} href={l.href} className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-sm text-blue-700 hover:bg-blue-50">{l.label}<ArrowRight className="h-4 w-4 shrink-0 rtl:rotate-180"/></Link>)}</div></div>
     </>}
     {view==="products" && <div className="rounded-xl border bg-white p-6"><p className="mb-4 text-slate-600">{t("commerceEngine.productDetail")}</p><ShopifyCatalog showShoppingSettings={!privatePilot} authorizationOrigin="ecommerce"/><p className="mt-4 text-xs text-slate-500">{t("commerceEngine.noDuplicate")}</p></div>}
     {view==="orders" && <div className="rounded-xl border bg-white p-6"><p className="mb-4 text-slate-600">{t("commerceEngine.ordersDetail")}</p><div className="flex flex-wrap gap-5"><Link href="/app/contacts" className="font-semibold text-blue-700">{t("commerceEngine.seeContacts")} <ArrowRight className="inline h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true"/></Link><Link href="/app/followups" className="font-semibold text-blue-700">{t("commerceEngine.seeTasks")} <ArrowRight className="inline h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true"/></Link></div></div>}
     {view==="shopping" && <div className="rounded-xl border bg-white p-6 space-y-4">
       <p className="text-sm text-slate-600">{t("commerceEngine.shoppingDetail")}</p>
       <ShoppingSettings showDiagnostics={privatePilot}/>
       <div className="flex flex-wrap gap-5"><Link href="/app/ai-brain" className="font-semibold text-blue-700">{t("commerceEngine.seeBrain")} <ArrowRight className="inline h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true"/></Link><Link href={catalog} className="font-semibold text-blue-700">{t("commerceEngine.seeCatalog")} <ArrowRight className="inline h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true"/></Link></div>
     </div>}
     {view==="recovery" && <div className="space-y-5 rounded-2xl border border-slate-200 bg-slate-50/40 p-4 text-sm text-slate-600 sm:p-6">
       <ShopifyTemplateSetup locale={locale}/>
       {privatePilot && <p data-testid="ecommerce-recovery-readiness" role="status" className="font-medium text-slate-700">
         {activation.isLoading || activation.isError || !activation.data || activation.data.recoverySchemaReady == null
           ? t("commerceEngine.recoveryUnknown")
           : activation.data.recoverySchemaReady === true ? t("commerceEngine.recoveryReady") : t("commerceEngine.recoveryMissing")}
       </p>}
       {activation.data?.recoveryObservations && <div data-testid="ecommerce-recovery-observations" className="rounded-lg border border-slate-200 p-4 space-y-2">
         <h3 className="font-semibold text-slate-900">{t("commerceEngine.observationsTitle")}</h3>
         {activation.data.recoveryObservations.total === 0
           ? <p>{t("commerceEngine.noneObserved")}</p>
           : <>
             <p>{t("commerceEngine.observedLabel")}: {formatRegionalNumber(activation.data.recoveryObservations.total, locale)}
               <span className="mx-2" aria-hidden="true">·</span>
               {t("commerceEngine.openLabel")}: {formatRegionalNumber(activation.data.recoveryObservations.open, locale)}
               <span className="mx-2" aria-hidden="true">·</span>
               {t("commerceEngine.dueLabel")}: {formatRegionalNumber(activation.data.recoveryObservations.dueForReview, locale)}
             </p>
             {activation.data.recoveryObservations.latestAt && <p className="text-xs text-slate-500">
               {t("commerceEngine.latestLabel")}: <time dateTime={activation.data.recoveryObservations.latestAt}>
                 {formatRegionalDate(new Date(activation.data.recoveryObservations.latestAt), locale, { dateStyle: "short", timeStyle: "short" })}
               </time>
             </p>}
           </>}
       </div>}
     </div>}
     {view==="post" && <div className="space-y-4"><ShopifyTemplateSetup locale={locale}/><ShopifyPostPurchasePreview connected={data?.connected === true}/></div>}
     {view==="settings" && <div className="space-y-4"><p className="text-sm text-slate-600">{t("commerceEngine.settingsDetail")}</p>{data?.connected ? <ShopifySimpleSetup syncEnabled={data.syncEnabled === true}/> : <Link href="/app/integrations?setup=shopify" className="font-semibold text-blue-700">{t("commerceEngine.setup")} <ArrowRight className="inline h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true"/></Link>}</div>}
   </section>
 </main>;
}
export function EcommerceGrowthEngineDashboard(){
 const requestedView = new URLSearchParams(useSearch()).get("view");
 // Pre-install setup and details are available to signed-in merchants.
 // All operational pages still require the existing pilot/activation boundary.
 if(requestedView === "guide") return <CommerceGuide/>;
 if(requestedView === "setup" || requestedView === "about")
   return <EcommerceGrowthEngineOnboarding mode={requestedView}/>;
 return <EcommerceWorkspaceBoundary><EcommerceGrowthEngineDashboardContent/></EcommerceWorkspaceBoundary>;
}
