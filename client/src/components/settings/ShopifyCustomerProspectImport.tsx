import { useTranslation } from "react-i18next";
import { formatRegionalNumber } from "@/lib/regionalFormatting";
import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { ShopifyProspectCustomerPreview, ShopifyProspectReviewImportResult } from "@shared/shopifyProspectCustomerGuard";

const BASE="/api/growth-tools/prospect-import";
async function request<T>(url:string,body?:unknown):Promise<T>{
  const response=await fetch(url,{
    method:body?"POST":"GET",credentials:"include",
    headers:body?{"Content-Type":"application/json"}:undefined,
    body:body?JSON.stringify(body):undefined,
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(String(data.error || ""));
  return data as T;
}
function consentLabel(t: TFunction, state:string) {
  return state==="subscribed"?t("prospectAiManagement.subscribed"):state==="unsubscribed"?t("prospectAiManagement.unsubscribed"):
    state==="not_subscribed"?t("prospectAiManagement.notSubscribed"):state==="pending"?t("prospectAiManagement.pending"):t("prospectAiManagement.notRecorded");
}
export function ShopifyCustomerProspectImport(){
  const { t, i18n } = useTranslation();
  const queryClient=useQueryClient();
  const [preview,setPreview]=useState<ShopifyProspectCustomerPreview|null>(null);
  const [result,setResult]=useState<ShopifyProspectReviewImportResult|null>(null);
  const [step,setStep]=useState<"source"|"review"|"confirm"|"complete">("source");
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [batchName,setBatchName]=useState("Shopify customer review");
  const [merchantConfirm,setMerchantConfirm]=useState(false);
  const [reviewConfirm,setReviewConfirm]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{setStep("source");},[]);
  async function load(offset=0){
    setBusy(true);setError("");setResult(null);setMerchantConfirm(false);setReviewConfirm(false);
    try{
      const {preview:p}=await request<{preview:ShopifyProspectCustomerPreview}>(`${BASE}/shopify/preview?offset=${offset}`);
      setPreview(p);setSelected(new Set(p.rows.filter(r=>!r.alreadyInReview).map(r=>r.contactId)));
      setStep("review");
    }catch(e){setError(e instanceof Error && e.message ? e.message :t("prospectAiManagement.couldNotLoadCustomers"));}
    finally{setBusy(false);}
  }
  async function submit(){
    if(!preview)return;
    setBusy(true);setError("");
    try{
      const {job}=await request<{job:ShopifyProspectReviewImportResult}>(`${BASE}/shopify/import`,{
        previewJobId:preview.previewJobId,fingerprint:preview.fingerprint,
        selectedContactIds:[...selected],batchName:batchName.trim(),
        confirmReviewOnly:reviewConfirm,confirmMerchantAuthority:merchantConfirm,
      });
      setResult(job);setStep("complete");
      void queryClient.invalidateQueries({queryKey:[`${BASE}/history`]});
      void queryClient.invalidateQueries({queryKey:[`${BASE}/dashboard`]});
      void queryClient.invalidateQueries({queryKey:["/api/growth-tools/prospect-intelligence"]});
    }catch(e){setError(e instanceof Error && e.message ? e.message :t("prospectAiManagement.couldNotImportSelectedCustomers"));}
    finally{setBusy(false);}
  }
  const toggle=(id:string,on:boolean)=>setSelected(previous=>{
    const next=new Set(previous);if(on)next.add(id);else next.delete(id);return next;
  });
  return <div dir={i18n.dir()} className="mt-5 min-w-0 space-y-4 rounded-xl border border-emerald-100 bg-emerald-50/30 p-4 sm:p-5">
    <div>
      <h3 className="font-semibold text-gray-900">{t("prospectAiManagement.importFromYourConnectedShopifyStore")}</h3>
      <p className="mt-1 text-sm text-gray-600">
        {t("prospectAiManagement.internalLinkHelp")}
      </p>
      <p className="mt-2 text-xs text-amber-800">{t("prospectAiManagement.thisPreviewShowsCurrentlySyncedCustomersOnly")}
      </p>
    </div>
    <div className="flex flex-wrap gap-2 text-xs">
      {[t("prospectAiManagement.shopifyConnectedStore"), t("prospectAiManagement.shopifyPreview"), t("prospectAiManagement.shopifyConfirm"), t("prospectAiManagement.shopifyComplete")].map((label,i)=>
        <span key={label} className={`rounded-full px-3 py-1 ${["source","review","confirm","complete"][i]===step?"bg-emerald-700 text-white":"border bg-white text-gray-600"}`}>
          {formatRegionalNumber(i + 1, i18n.language)}. {label}
        </span>
      )}
    </div>
    {step==="source"&&<div className="flex flex-col gap-3">
      <p className="text-sm text-gray-700">{t("prospectAiManagement.yourConnectedStoreIsResolvedFromThe")}</p>
      <Button type="button" disabled={busy} onClick={()=>void load()} className="self-start">{busy?t("prospectAiManagement.checkingConnectedStore"):t("prospectAiManagement.previewSyncedShopifyCustomers")}</Button>
    </div>}
    {step==="review"&&preview&&<>
      <p className="text-sm text-gray-700">{t("prospectAiManagement.store")} <strong>{preview.shop}</strong></p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {([
          [t("prospectAiManagement.shopifySynced"),preview.syncedTotal],[t("prospectAiManagement.shopifyShown"),preview.shown],
          [t("prospectAiManagement.shopifyAlreadyInReview"),preview.alreadyInReview],[t("prospectAiManagement.available"),preview.available],
        ] as const).map(([label,n])=><div key={label} className="rounded-lg border bg-white p-3 text-center"><p className="text-lg font-semibold">{formatRegionalNumber(n, i18n.language)}</p><p className="text-xs text-gray-600">{label}</p></div>)}
      </div>
      {preview.nextOffset!==null&&<p className="text-sm text-amber-700">{t("prospectAiManagement.shopifyBatchHelp", { batch: formatRegionalNumber(Math.floor(preview.offset / 250) + 1, i18n.language) })}</p>}
      <p className="text-xs text-gray-600">{t("prospectAiManagement.consentStatusesAreInformationalSubscribedToEmail")}</p>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={selected.size>0&&selected.size===preview.rows.filter(r=>!r.alreadyInReview).length}
          onCheckedChange={on=>setSelected(on===true?new Set(preview.rows.filter(r=>!r.alreadyInReview).map(r=>r.contactId)):new Set())}/>{t("prospectAiManagement.selectAllAvailable")}
      </label>
      <div className="max-h-80 overflow-auto rounded-lg border bg-white">
        <table className="w-full text-start text-xs"><thead className="sticky top-0 bg-gray-100">
          <tr><th className="p-2">{t("prospectAiManagement.select")}</th><th className="p-2">{t("prospectAiManagement.customer")}</th><th className="p-2">{t("prospectAiManagement.emailConsent")}</th><th className="p-2">{t("prospectAiManagement.smsConsent")}</th><th className="p-2">{t("prospectAiManagement.status")}</th></tr>
        </thead><tbody>{preview.rows.map(row=><tr className="border-t" key={row.contactId}>
          <td className="p-2"><Checkbox aria-label={t("prospectAiManagement.selectCustomer", { name: row.name })} disabled={row.alreadyInReview} checked={selected.has(row.contactId)} onCheckedChange={on=>toggle(row.contactId,on===true)}/></td>
          <td className="p-2"><span className="font-medium">{row.name}</span><div className="text-gray-500">{row.email || row.phone ? <bdi dir="ltr">{row.email || row.phone}</bdi> : t("prospectAiManagement.noContactDetails")}</div></td>
          <td className="p-2">{consentLabel(t, row.emailConsent)}</td><td className="p-2">{consentLabel(t, row.smsConsent)}</td>
          <td className="p-2">{row.alreadyInReview?t("prospectAiManagement.alreadyLinked"):t("prospectAiManagement.available")}</td>
        </tr>)}</tbody></table>
      </div>
      <div className="flex justify-between gap-2">
        <Button variant="outline" type="button" onClick={()=>setStep("source")}>{t("prospectAiManagement.back")}</Button>
        <div className="flex flex-wrap gap-2">
          {preview.offset>0&&<Button variant="outline" type="button" onClick={()=>void load(preview.offset-250)}>{t("prospectAiManagement.previous250")}</Button>}
          {preview.nextOffset!==null&&<Button variant="outline" type="button" onClick={()=>void load(preview.nextOffset!)}>{t("prospectAiManagement.next250")}</Button>}
          <Button type="button" disabled={!selected.size} onClick={()=>setStep("confirm")}>{t("prospectAiManagement.reviewImportOptions")}</Button>
        </div>
      </div>
    </>}
    {step==="confirm"&&preview&&<>
      <p className="text-sm font-medium">{t("prospectAiManagement.shopifySelected", { total: formatRegionalNumber(selected.size, i18n.language), shop: preview.shop })}</p>
      <label className="block text-sm">{t("prospectAiManagement.batchName2")}<Input className="mt-1" value={batchName} maxLength={120} onChange={e=>setBatchName(e.target.value)}/></label>
      <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <strong>{t("prospectAiManagement.reviewOnlyImport")}</strong> {t("prospectAiManagement.shopifyReviewOnlyHelp")}
      </div>
      <label className="flex items-start gap-2 text-sm">
        <Checkbox checked={merchantConfirm} onCheckedChange={v=>setMerchantConfirm(v===true)}/>
        <span>{t("prospectAiManagement.iManageThisConnectedStoreAndAuthorize")}</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <Checkbox checked={reviewConfirm} onCheckedChange={v=>setReviewConfirm(v===true)}/>
        <span>{t("prospectAiManagement.iUnderstandThisImportDoesNotGrant")}</span>
      </label>
      <div className="flex justify-between gap-2">
        <Button variant="outline" type="button" onClick={()=>setStep("review")}>{t("prospectAiManagement.back")}</Button>
        <Button type="button" disabled={busy||!merchantConfirm||!reviewConfirm||!batchName.trim()} onClick={()=>void submit()}>
          {busy?t("prospectAiManagement.linking"):t("prospectAiManagement.importForInternalReview")}
        </Button>
      </div>
    </>}
    {step==="complete"&&result&&<div className="rounded-lg border bg-white p-4">
      <p className="font-semibold text-emerald-800">{t("prospectAiManagement.shopifyCustomerReviewImportCompleted")}</p>
      <p className="mt-1 text-sm">{t("prospectAiManagement.linked")} {formatRegionalNumber(result.imported, i18n.language)}{t("prospectAiManagement.skippedAlreadyLinked")} {formatRegionalNumber(result.skipped, i18n.language)}{t("prospectAiManagement.errors2")} {formatRegionalNumber(result.errors, i18n.language)}</p>
      <p className="mt-2 text-sm text-gray-600">{t("prospectAiManagement.reviewTheseRecordsInProspectAiCrm")}</p>
      <Button type="button" variant="outline" className="mt-3" onClick={()=>void load()}>{t("prospectAiManagement.previewAnotherBatch")}</Button>
    </div>}
    {error&&<p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
  </div>;
}
