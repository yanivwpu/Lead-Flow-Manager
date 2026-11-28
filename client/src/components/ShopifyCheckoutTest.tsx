import { useTranslation } from "react-i18next";
import { formatRegionalDate } from "@/lib/regionalFormatting";
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

type Preflight = {
  requestId:string; selectionSha256:string; expiresAt:string; productTitle:string;
  selection:{shop:string;productId:string;variantId:string;quantity:number;price:string;currency:string;options:{name:string;value:string}[]};
};
const base='/api/sales-catalog/commerce/checkout-test';
// Private local state only: never query cache, storage, transcripts, analytics or AI context.
export function ShopifyCheckoutTest() {
  const { t, i18n } = useTranslation();
  const [allowed,setAllowed]=useState(false), [preflight,setPreflight]=useState<Preflight>(),
    [approved,setApproved]=useState(false), [confirmed,setConfirmed]=useState(false),
    [busy,setBusy]=useState(false), [error,setError]=useState<{ action: 'preflight'|'approve'|'create'; code?: string } | null>(null), [url,setUrl]=useState(''),
    [attempted,setAttempted]=useState(false);
  useEffect(()=>{let active=true;fetch(`${base}/access`,{credentials:'include',cache:'no-store'})
    .then(r=>{if(active)setAllowed(r.ok);}).catch(()=>{});return()=>{active=false;};},[]);
  if(!allowed)return null;
  async function run(action:'preflight'|'approve'|'create') {
    setBusy(true);setError(null);
    if(action==='preflight'){setPreflight(undefined);setApproved(false);setConfirmed(false);setUrl('');}
    if(action==='create')setAttempted(true);
    try {
      const body=action==='preflight'?{}:{requestId:preflight!.requestId,selectionSha256:preflight!.selectionSha256,
        ...(action==='approve'?{confirmation:'CREATE EXACTLY ONE DEVELOPMENT STORE CART'}:{})};
      const r=await fetch(`${base}/${action}`,{method:'POST',credentials:'include',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const data=await r.json();
      if(!r.ok){setError({ action, code: typeof data.error === 'string' ? data.error : undefined });return;}
      if(action==='preflight')setPreflight(data);
      if(action==='approve')setApproved(true);
      if(action==='create')setUrl(data.checkoutUrl);
    } catch {setError({ action });}
    finally {setBusy(false);}
  }
  const expired=!!preflight&&Date.parse(preflight.expiresAt)<=Date.now();
  return <section dir={i18n.dir()} className="space-y-3 rounded-lg border p-4" aria-label={t("checkoutTest.title")}>
    <h4 className="font-semibold">{t("checkoutTest.title")}</h4>
    <p>{t("checkoutTest.notice")}</p>
    <p>{t("checkoutTest.store", { shop: "whachatcrm.myshopify.com", quantity: 1 })}</p>
    {!preflight && <p>{t("checkoutTest.target", { product: "The Collection Snowboard: Hydrogen" })}</p>}
    <Button className="h-auto max-w-full whitespace-normal" disabled={busy||attempted} onClick={()=>run('preflight')}>{t("checkoutTest.verify")}</Button>
    {preflight && <>
      <dl className="space-y-1 break-words text-sm">
        <dt>{t("checkoutTest.product")}</dt><dd><bdi>{preflight.productTitle}</bdi> (<bdi>{preflight.selection.productId}</bdi>)</dd>
        <dt>{t("checkoutTest.variant")}</dt><dd><bdi>{preflight.selection.variantId}</bdi></dd>
        <dt>{t("checkoutTest.options")}</dt><dd><bdi>{preflight.selection.options.map(o=>`${o.name} / ${o.value}`).join(', ')}</bdi></dd>
        <dt>{t("checkoutTest.price")}</dt><dd><bdi dir="ltr">{preflight.selection.price} {preflight.selection.currency}</bdi></dd>
        <dt>{t("checkoutTest.verification")}</dt><dd>{t("checkoutTest.verified")}</dd>
        <dt>{t("checkoutTest.readiness")}</dt><dd>{expired ? t("checkoutTest.expired") : t("checkoutTest.expires", {
          time: formatRegionalDate(new Date(preflight.expiresAt), i18n.language, { dateStyle: "medium", timeStyle: "short" }),
        })}</dd>
        <dt>{t("checkoutTest.digest")}</dt><dd className="break-all"><bdi dir="ltr">{preflight.selectionSha256}</bdi></dd>
      </dl>
      {!approved && <>
        <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} disabled={busy||expired} onChange={e=>setConfirmed(e.target.checked)}/>
          {t("checkoutTest.confirm")}</label>
        <Button className="h-auto max-w-full whitespace-normal" disabled={!confirmed||busy||expired} onClick={()=>run('approve')}>{t("checkoutTest.approve")}</Button>
      </>}
      {approved && <Button className="h-auto max-w-full whitespace-normal" disabled={busy||expired||attempted} onClick={()=>run('create')}>{t("checkoutTest.create")}</Button>}
    </>}
    {url && <p>{t("checkoutTest.result")}{" "}
      <a className="underline" href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{t("checkoutTest.open")}</a></p>}
    {error && <p role="alert">
      {error.action === "create" ? t("checkoutTest.uncertain") : error.code ? t("checkoutTest.unavailable") : t("checkoutTest.verifyError")}
      {error.code && <> · <bdi dir="ltr" className="break-all">{error.code}</bdi></>}
    </p>}
  </section>;
}
