import { prospectImportStatus } from "@/lib/prospectImportPresentation";
import { formatRegionalNumber } from "@/lib/regionalFormatting";
import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ProspectImportPreviewResult, ProspectImportJobSummary } from "@shared/prospectImport";
import { PROSPECT_CSV_MAX_BYTES } from "@shared/prospectCsvImport";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";

async function request<T>(url:string,body?:unknown):Promise<T> {
  const res=await fetch(url,{
    method:body?"POST":"GET",credentials:"include",
    headers:body?{"Content-Type":"application/json"}:undefined,
    body:body?JSON.stringify(body):undefined,
  });
  const data=await res.json().catch(()=>({}));
  if(!res.ok) throw new Error(String(data.error||"Request failed"));
  return data as T;
}
const BASE="/api/growth-tools/prospect-import";
export function CsvProspectImport({ onReviewImport }: { onReviewImport?: (jobId: string) => void } = {}) {
  const { t, i18n } = useTranslation();
  const number = (value: number) => formatRegionalNumber(value, i18n.language);
  const queryClient=useQueryClient();
  const [fileName,setFileName]=useState("");
  const [csvText,setCsvText]=useState("");
  const [preview,setPreview]=useState<ProspectImportPreviewResult|null>(null);
  const [step,setStep]=useState<"upload"|"preview"|"options"|"progress">("upload");
  const [search,setSearch]=useState("");
  const [limit,setLimit]=useState(100);
  const [emailOnly,setEmailOnly]=useState(false);
  const [batchName,setBatchName]=useState("");
  const [importReason,setImportReason]=useState("General prospecting");
  const [all,setAll]=useState(true);
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [authorized,setAuthorized]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [job,setJob]=useState<ProspectImportJobSummary|null>(null);

  useEffect(()=>{
    if (!job||!["pending","running"].includes(job.status)) return;
    const timer=setInterval(()=>{
      void request<{job:ProspectImportJobSummary}>(`${BASE}/jobs/${job.id}`)
        .then(result=>{
          setJob(result.job);
          if(result.job.status==="completed"){
            void queryClient.invalidateQueries({queryKey:[`${BASE}/dashboard`]});
            void queryClient.invalidateQueries({queryKey:[`${BASE}/history`]});
            void queryClient.invalidateQueries({queryKey:["/api/growth-tools/prospect-intelligence"]});
          }
        }).catch(()=>{ /* polling errors do not retry imports */ });
    },2000);
    return ()=>clearInterval(timer);
  },[job?.id,job?.status,queryClient]);

  async function selectFile(file:File|undefined) {
    setPreview(null);setCsvText("");setError("");setJob(null);setStep("upload");
    if(!file)return;
    if(file.size>PROSPECT_CSV_MAX_BYTES){setError(t("prospectAiManagement.csvSize"));return;}
    try {
      const text=await file.text();
      setCsvText(text);setFileName(file.name);
    }catch{setError(t("prospectAiManagement.csvRead"));}
  }

  async function doPreview() {
    if(!csvText)return;
    setLoading(true);setError("");
    try {
      const result=await request<{preview:ProspectImportPreviewResult}>(`${BASE}/csv/preview`,{
        csvText,filters:{search,importLimit:limit,hasEmail:emailOnly},
      });
      setPreview(result.preview);setSelected(new Set(result.preview.contacts.map(r=>r.externalId)));
      setAll(true);setStep("preview");
    } catch(e){setError(e instanceof Error?e.message:t("prospectAiManagement.previewFailed"));}
    finally{setLoading(false);}
  }

  async function doImport() {
    if(!preview?.previewJobId||!preview.filterFingerprint||!authorized)return;
    setLoading(true);setError("");
    try{
      const result=await request<{job:ProspectImportJobSummary}>(`${BASE}/csv/import`,{
        previewJobId:preview.previewJobId,filterFingerprint:preview.filterFingerprint,
        confirmOwnedData:authorized,
        importOptions:{batchName,importReason,selectedExternalIds:all?undefined:[...selected]},
      });
      setJob(result.job);setStep("progress");setCsvText("");
      void queryClient.invalidateQueries({queryKey:[`${BASE}/history`]});
    }catch(e){setError(e instanceof Error?e.message:t("prospectAiManagement.importFailed"));}
    finally{setLoading(false);}
  }

  return (
    <div dir={i18n.dir()} className="mt-5 min-w-0 space-y-5 rounded-xl border border-emerald-100 bg-emerald-50/30 p-4 sm:p-5">
      <div>
        <h3 className="font-semibold text-gray-900">{t("prospectAiManagement.importProspectsFromCsv")}</h3>
        <p className="mt-1 text-sm text-gray-600">{t("prospectAiManagement.uploadYourOwnBusinessProspectListReview")}</p>
        <p className="mt-1 text-xs text-gray-500">{t("prospectAiManagement.supportsNameOrFirstLastNameEmail")}</p>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {(["upload","preview","options","progress"] as const).map((s,i)=>
          <span key={s} className={`rounded-full px-3 py-1 ${s===step?"bg-emerald-700 text-white":"bg-white text-gray-600 border"}`}>{i+1}. {s==="upload"?t("prospectAiManagement.upload"):s==="preview"?t("prospectAiManagement.review"):s==="options"?t("prospectAiManagement.options"):t("prospectAiManagement.import")}</span>
        )}
      </div>
      {step==="upload"&&<>
        <label className="block text-sm font-medium text-gray-700" htmlFor="prospect-csv-file">{t("prospectAiManagement.chooseCsvFile")}</label>
        <Input id="prospect-csv-file" type="file" accept=".csv,text/csv" onChange={e=>{void selectFile(e.target.files?.[0]);}} />
        {fileName&&<p className="text-xs text-gray-600">{t("prospectAiManagement.selected")} {fileName}</p>}
        <div className="flex flex-col gap-3 sm:flex-row">
          <label className="flex-1 text-sm">{t("prospectAiManagement.searchNameCompanyEmail2")}
            <Input value={search} onChange={e=>setSearch(e.target.value)} placeholder={t("prospectAiManagement.optionalFilter")} className="mt-1" />
          </label>
          <label className="text-sm">{t("prospectAiManagement.maximumToImport")}
            <select className="mt-1 block h-10 w-full rounded-md border bg-white px-3" value={limit} onChange={e=>setLimit(Number(e.target.value))}>
              {[10,50,100,250,500,1000].map(n=><option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={emailOnly} onCheckedChange={v=>setEmailOnly(v===true)} />{t("prospectAiManagement.onlyRowsWithEmail")}</label>
        <div className="flex justify-end"><Button type="button" disabled={!csvText||loading} onClick={()=>void doPreview()}>{loading?t("prospectAiManagement.checking"):t("prospectAiManagement.previewCsvNoImportYet")}</Button></div>
      </>}
      {step==="preview"&&preview&&<>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {([[t("prospectAiManagement.contactsScanned"),preview.stats.totalContactsScanned],[t("prospectAiManagement.matchingFilters"),preview.stats.totalMatching],[t("prospectAiManagement.new"),preview.stats.willImportNew],[t("prospectAiManagement.alreadyExists"),preview.stats.alreadyExists]] as const).map(([label,count])=>
            <div key={label} className="rounded-lg border bg-white p-3 text-center"><p className="text-xl font-bold">{number(count)}</p><p className="text-xs text-gray-600">{label}</p></div>
          )}
        </div>
        <p className="text-xs text-gray-600">{t("prospectAiManagement.dryRunOnlyDuplicateContactsAreAlways")} {preview.truncated?t("prospectAiManagement.showingTheFirst250Rows"):" "}</p>
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={all} onCheckedChange={v=>{setAll(v===true);setSelected(v===true?new Set(preview.contacts.map(r=>r.externalId)):new Set());}} />{t("prospectAiManagement.includeAllMatchingRowsUpToSelected")}</label>
        <div className="max-h-64 overflow-auto rounded-lg border bg-white">
          <table className="w-full text-start text-xs"><thead className="sticky top-0 bg-gray-100"><tr><th className="p-2">{t("prospectAiManagement.select")}</th><th className="p-2">{t("prospectAiManagement.name")}</th><th className="p-2">{t("prospectAiManagement.emailPhone")}</th><th className="p-2">CRM</th></tr></thead>
          <tbody>{preview.contacts.map(row=><tr key={row.externalId} className="border-t">
            <td className="p-2"><Checkbox aria-label={t("prospectAiManagement.selectProspect", {name: row.name})} checked={all||selected.has(row.externalId)} onCheckedChange={v=>{setAll(false);setSelected(old=>{const next=new Set(old);if(v===true)next.add(row.externalId);else next.delete(row.externalId);return next;});}}/></td>
            <td className="p-2"><bdi>{row.name}</bdi></td><td className="p-2"><bdi dir="ltr">{row.email||row.phone||"—"}</bdi></td><td className="p-2">{row.isDuplicate?t("prospectAiManagement.duplicate"):t("prospectAiManagement.new")}</td>
          </tr>)}</tbody></table>
        </div>
        <div className="flex justify-between gap-2"><Button type="button" variant="outline" onClick={()=>setStep("upload")}>{t("prospectAiManagement.back")}</Button><Button type="button" disabled={!all&&selected.size===0} onClick={()=>setStep("options")}>{t("prospectAiManagement.importOptions")}</Button></div>
      </>}
      {step==="options"&&preview&&<>
        <label className="block text-sm">{t("prospectAiManagement.batchName")}<Input value={batchName} onChange={e=>setBatchName(e.target.value)} maxLength={120} placeholder={t("prospectAiManagement.csvBatchPlaceholder")} className="mt-1"/></label>
        <label className="block text-sm">{t("prospectAiManagement.purpose")} <Input value={importReason} onChange={e=>setImportReason(e.target.value)} maxLength={120} className="mt-1"/></label>
        <p className="text-sm text-gray-600">{t("prospectAiManagement.newContactsWillBeTaggedImportedCsv")}</p>
        <label className="flex items-start gap-2 text-sm"><Checkbox checked={authorized} onCheckedChange={v=>setAuthorized(v===true)}/> <span>{t("prospectAiManagement.iAmAuthorizedToUploadTheseContacts")}</span></label>
        <div className="flex justify-between gap-2"><Button variant="outline" type="button" onClick={()=>setStep("preview")}>{t("prospectAiManagement.back")}</Button><Button type="button" disabled={!batchName.trim()||!authorized||loading} onClick={()=>void doImport()}>{loading?t("prospectAiManagement.importing"):t("prospectAiManagement.startCsvImport")}</Button></div>
      </>}
      {step==="progress"&&job&&<div className="rounded-lg border bg-white p-4">
        <p className="font-semibold">{job.batchName} — {prospectImportStatus(t, job.status)}</p>
        <p className="mt-1 text-sm text-gray-600">{t("prospectAiManagement.importProgress", {
          current: number(job.progressCurrent), total: number(job.progressTotal),
          imported: number(job.imported), duplicates: number(job.duplicates), errors: number(job.errors),
        })}</p>
        {job.status==="completed"&&<p className="mt-2 text-sm text-emerald-700">{t("prospectAiManagement.importFinishedNewContactsCanBeReviewed")}</p>}
        {job.status === "completed" && job.imported > 0 && onReviewImport ? <Button className="mt-2" onClick={() => onReviewImport(job.id)}>{t("prospectAiUx.openReview")}</Button> : null}
        {job.status==="failed"&&<p className="mt-2 text-sm text-red-700">{job.errorMessage||t("prospectAiManagement.importFailed")}</p>}
      </div>}
      {error&&<p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    </div>
  );
}
