import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Users, Search, Send, Check, X, RefreshCw, Settings2, MailPlus, Globe2, Handshake, ChevronDown, ChevronUp } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { withUserQueryScope } from "@/lib/accountQueryScope";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";

const base="/api/templates/realtor-growth-engine/network";
const version="2026-11-28-v1";
type Profile={displayName:string;brokerage:string;country:string;region:string;city:string};
type Agent=Profile & {id:string};
type Referral={external:boolean;deliveryStatus:"sending"|"sent"|"failed"|"unknown"|null;expired:boolean;id:string;senderName:string;recipientName:string;description:string;proposedPercent:string|null;status:"pending"|"accepted"|"declined";createdAt:string;respondedAt:string|null;senderSeenAt:string|null;outgoing:boolean};
type Snapshot={hasMore:boolean;pending:number;unread:number;externalEnabled:boolean;member:(Profile & {active:boolean;version:string})|null;referrals:Referral[]};
const fields=["displayName","brokerage","country","region","city"] as const;
const empty:Profile={displayName:"",brokerage:"",country:"",region:"",city:""};

export function AgentNetworkCard(){
  const {user}=useAuth();
  const {t,i18n}=useTranslation();
  const translations = {
    outsideAction: t("agentNetwork.outsideAction"),
    email: t("agentNetwork.email"),
    inviteLanguage: t("agentNetwork.inviteLanguage"),
    permission: t("agentNetwork.permission"),
    external: t("agentNetwork.external"),
    expired: t("agentNetwork.expired"),
    delivery_sending: t("agentNetwork.delivery_sending"),
    delivery_sent: t("agentNetwork.delivery_sent"),
    delivery_failed: t("agentNetwork.delivery_failed"),
    delivery_unknown: t("agentNetwork.delivery_unknown"),
    title: t("agentNetwork.title"),
    subtitle: t("agentNetwork.subtitle"),
    joined: t("agentNetwork.joined"),
    openNetwork: t("agentNetwork.openNetwork"),
    closeNetwork: t("agentNetwork.closeNetwork"),
    directory: t("agentNetwork.directory"),
    incoming: t("agentNetwork.incoming"),
    sent: t("agentNetwork.sent"),
    join: t("agentNetwork.join"),
    leave: t("agentNetwork.leave"),
    edit: t("agentNetwork.edit"),
    name: t("agentNetwork.name"),
    brokerage: t("agentNetwork.brokerage"),
    country: t("agentNetwork.country"),
    region: t("agentNetwork.region"),
    city: t("agentNetwork.city"),
    consentTitle: t("agentNetwork.consentTitle"),
    terms1: t("agentNetwork.terms1"),
    terms2: t("agentNetwork.terms2"),
    terms3: t("agentNetwork.terms3"),
    terms4: t("agentNetwork.terms4"),
    terms5: t("agentNetwork.terms5"),
    agree: t("agentNetwork.agree"),
    save: t("agentNetwork.save"),
    cancel: t("agentNetwork.cancel"),
    search: t("agentNetwork.search"),
    find: t("agentNetwork.find"),
    noAgents: t("agentNetwork.noAgents"),
    noReferrals: t("agentNetwork.noReferrals"),
    refer: t("agentNetwork.refer"),
    proposal: t("agentNetwork.proposal"),
    description: t("agentNetwork.description"),
    privacy: t("agentNetwork.privacy"),
    percent: t("agentNetwork.percent"),
    send: t("agentNetwork.send"),
    accept: t("agentNetwork.accept"),
    decline: t("agentNetwork.decline"),
    pending: t("agentNetwork.pending"),
    accepted: t("agentNetwork.accepted"),
    declined: t("agentNetwork.declined"),
    newResponse: t("agentNetwork.newResponse"),
    markRead: t("agentNetwork.markRead"),
    loadMore: t("agentNetwork.loadMore"),
    loading: t("agentNetwork.loading"),
    error: t("agentNetwork.error"),
    retry: t("agentNetwork.retry"),
    leaveConfirm: t("agentNetwork.leaveConfirm"),
    confirmResponse: t("agentNetwork.confirmResponse"),
    new: t("agentNetwork.new"),
    outside: t("agentNetwork.outside"),
    required: t("agentNetwork.required"),
    success: t("agentNetwork.success"),
    refresh: t("agentNetwork.refresh"),
    history: t("agentNetwork.history"),
    invalidPercent: t("agentNetwork.invalidPercent"),
    readTerms: t("agentNetwork.readTerms"),
    missingDetails: t("agentNetwork.missingDetails"),
    autoProfile: t("agentNetwork.autoProfile"),
    responseDate: t("agentNetwork.responseDate"),
    from: t("agentNetwork.from"),
    to: t("agentNetwork.to"),
  };
  const tx=(key:string)=>translations[key as keyof typeof translations];
  const [tab,setTab]=useState<"directory"|"incoming"|"sent">("directory");
  const [editing,setEditing]=useState(false);
  const [missingFields,setMissingFields]=useState<readonly (keyof Profile)[]>([]);
  const [loadingProfile,setLoadingProfile]=useState(false);
  const [profileError,setProfileError]=useState(false);
  const [profile,setProfile]=useState<Profile>(empty);
  const [consent,setConsent]=useState(false);
  const [search,setSearch]=useState("");
  const [query,setQuery]=useState("");
  const [target,setTarget]=useState<Agent|null>(null);
  const [description,setDescription]=useState("");
  const [percent,setPercent]=useState("");
  const [expanded,setExpanded]=useState(false);
  const [outside,setOutside]=useState(false);
  const [outsideName,setOutsideName]=useState("");
  const [outsideEmail,setOutsideEmail]=useState("");
  const [outsideLocale,setOutsideLocale]=useState<"en"|"he"|"es">("en");
  const [permission,setPermission]=useState(false);
  const [historyLimit,setHistoryLimit]=useState(200);
  const key=withUserQueryScope([base+"?limit="+historyLimit],user?.id);
  const snapshot=useQuery<Snapshot>({queryKey:key,enabled:!!user?.id,staleTime:0,refetchInterval:30000});
  const member=snapshot.data?.member;
  const joined=!!member?.active && member.version===version;
  const dirKey=withUserQueryScope([base+"/directory?q="+encodeURIComponent(query)],user?.id);
  const directory=useQuery<Agent[]>({queryKey:dirKey,enabled:!!user?.id&&joined&&expanded&&tab==="directory",staleTime:0});
  const mutation=useMutation({
    mutationFn:async ({method,url,data}:{method:string;url:string;data?:unknown})=>apiRequest(method,url,data),
    onSuccess:async()=>{await queryClient.invalidateQueries({queryKey:key});await queryClient.invalidateQueries({queryKey:dirKey});}
  });
  const referrals=snapshot.data?.referrals??[];
  const pending=snapshot.data?.pending??0;
  const unread=snapshot.data?.unread??0;
  const busy=mutation.isPending;
  const startEdit=()=>{setProfile(member?Object.fromEntries(fields.map(k=>[k,member[k]])) as Profile:empty);setConsent(joined);setMissingFields(joined?fields:[]);setProfileError(false);setEditing(true);mutation.reset();};
  const validProfile=fields.every(k=>profile[k].trim().length>0)&&consent;
  const saveProfile=(value:Profile)=>mutation.mutate({method:"PUT",url:base+"/membership",data:{...value,consent:true,version}},{onSuccess:()=>{setEditing(false);setTab("directory");}});
  const submitEnrollment=async()=>{
    if(!consent||busy||loadingProfile)return;
    if(joined||missingFields.length){if(validProfile)saveProfile(profile);return;}
    setLoadingProfile(true);setProfileError(false);
    try{
      const defaults=await (await apiRequest("GET",base+"/profile-defaults")).json() as Profile;
      const resolved={...defaults};
      if(member)for(const k of fields)if(member[k]?.trim())resolved[k]=member[k];
      setProfile(resolved);
      const missing=fields.filter(k=>!resolved[k]?.trim());
      setMissingFields(missing.some(k=>k==="country"||k==="region"||k==="city")?fields.filter(k=>missing.includes(k)||k==="country"||k==="region"||k==="city"):missing);
      if(!missing.length)saveProfile(resolved);
    }catch{setProfileError(true);}finally{setLoadingProfile(false);}
  };
  const validPercent=percent.trim()===""||(Number.isFinite(Number(percent))&&Number(percent)>=0&&Number(percent)<=100);
  const send=()=>{if(!target||!description.trim()||!validPercent)return;mutation.mutate({method:"POST",url:base+"/referrals",data:{recipientId:target.id,description:description.trim(),proposedPercent:percent.trim()===""?null:Number(percent)}},{onSuccess:()=>{setTarget(null);setDescription("");setPercent("");setTab("sent");}});};
  const date=(value:string)=>new Intl.DateTimeFormat(i18n.resolvedLanguage||"en",{dateStyle:"medium"}).format(new Date(value));
  return <Card id="agent-network" className="min-w-0 scroll-mt-24 overflow-hidden border-sky-200 bg-sky-50/70 dark:border-sky-900 dark:bg-sky-950/25" data-testid="rge-agent-network" onClick={e=>{if(!expanded&&!busy&&!loadingProfile&&!(e.target as Element).closest("button,a,input,select,textarea,label,[role=button]")){setExpanded(true);}}} style={!expanded&&!busy&&!loadingProfile?{cursor:"pointer"}:undefined}>
    <CardHeader className="relative p-4 pb-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-lg"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-900 dark:text-sky-200"><Users className="h-4 w-4" aria-hidden="true"/></span>{tx("title")}{joined&&<Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"><Check className="me-1 h-3 w-3" aria-hidden="true"/>{tx("joined")}</Badge>}{pending+unread>0&&<Badge variant="secondary">{pending+unread}</Badge>}</CardTitle>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" disabled={busy||loadingProfile} onClick={()=>{setExpanded(v=>!v);}} aria-expanded={expanded}>{expanded?tx("closeNetwork"):tx("openNetwork")}{expanded?<ChevronUp className="h-4 w-4" aria-hidden="true"/>:<ChevronDown className="h-4 w-4" aria-hidden="true"/>}</Button>
          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={tx("refresh")} onClick={()=>{void snapshot.refetch();if(joined&&expanded&&tab==="directory")void directory.refetch();}}><RefreshCw className="h-4 w-4"/></Button>
        </div>
      </div>
      <div className="flex min-w-0 items-center justify-between gap-3"><p className="text-sm text-muted-foreground">{tx("subtitle")}</p><div aria-hidden="true" className="hidden shrink-0 items-center gap-2 rounded-full border border-sky-200/80 bg-white/70 px-3 py-1.5 text-sky-600 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300 lg:flex"><Globe2 className="h-4 w-4"/><span className="h-px w-4 bg-sky-300 dark:bg-sky-700"/><Handshake className="h-5 w-5"/><span className="h-px w-4 bg-sky-300 dark:bg-sky-700"/><Users className="h-4 w-4"/></div></div>
    </CardHeader>
    <CardContent className="space-y-3 px-4 pb-4">
      {snapshot.isLoading&&<p className="text-sm">{tx("loading")}</p>}
      {snapshot.isError&&<div role="alert" className="text-sm text-destructive">{tx("error")} <Button size="sm" variant="ghost" onClick={()=>void snapshot.refetch()}>{tx("retry")}</Button></div>}
      {mutation.isError&&<p role="alert" className="text-sm text-destructive">{tx("error")}</p>}
      {snapshot.data&&!joined&&!editing&&<Button size="sm" onClick={()=>{setExpanded(true);startEdit();}}>{tx("join")}</Button>}
      {expanded&&editing&&<form className="space-y-3 rounded-lg border border-sky-200/80 bg-background p-3 dark:border-sky-900" onSubmit={e=>{e.preventDefault();void submitEnrollment();}}>
        {(joined||missingFields.length>0)&&<><p className="text-xs text-muted-foreground">{joined?tx("autoProfile"):tx("missingDetails")}</p><div className="grid gap-2 sm:grid-cols-6">{missingFields.map(k=><label key={k} className={k==="displayName"||k==="brokerage"?"space-y-1 text-xs font-medium sm:col-span-3":"space-y-1 text-xs font-medium sm:col-span-2"}>{tx(k==="displayName"?"name":k)}<Input required maxLength={120} value={profile[k]} onChange={e=>setProfile(p=>({...p,[k]:e.target.value}))}/></label>)}</div></>}
        {!joined&&missingFields.length===0&&<><p className="text-xs text-muted-foreground">{tx("autoProfile")}</p><div className="rounded-md border border-sky-100 bg-sky-50/80 p-3 text-xs leading-relaxed dark:border-sky-900 dark:bg-sky-950/30"><p className="mb-2 font-semibold">{tx("consentTitle")}</p><ul className="list-disc space-y-1 ps-4">{[1,2,3,4,5].map(n=><li key={n}>{tx("terms"+n)}</li>)}</ul></div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} className="mt-1" disabled={busy||loadingProfile}/>{tx("agree")}</label></>}
        {profileError&&<p role="alert" className="text-xs text-destructive">{tx("error")}</p>}<div className="flex flex-wrap justify-end gap-2"><Button type="button" size="sm" variant="ghost" disabled={busy||loadingProfile} onClick={()=>setEditing(false)}>{tx("cancel")}</Button><Button type="submit" size="sm" disabled={busy||loadingProfile||!consent||((joined||missingFields.length>0)&&!validProfile)}>{joined?tx("save"):tx("join")}</Button></div>
      </form>}
      {expanded&&snapshot.data&&!editing&&<><div className="flex flex-wrap items-center gap-1 border-b pb-2">
        {(["directory","incoming","sent"] as const).filter(x=>joined||x!=="directory").map(x=><Button key={x} size="sm" variant={tab===x?"secondary":"ghost"} onClick={()=>{setTab(x);setTarget(null);setOutside(false);mutation.reset();}} aria-pressed={tab===x}>{tx(x)}{x==="incoming"&&pending>0&&<Badge variant="secondary">{pending}</Badge>}{x==="sent"&&unread>0&&<Badge variant="secondary">{unread}</Badge>}</Button>)}
        {joined&&<div className="ms-auto flex items-center gap-1"><Button size="icon" variant="ghost" className="h-8 w-8" aria-label={tx("edit")} title={tx("edit")} onClick={startEdit}><Settings2 className="h-4 w-4"/></Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>{if(window.confirm(tx("leaveConfirm")))mutation.mutate({method:"DELETE",url:base+"/membership"},{onSuccess:()=>setTab("sent")});}}>{tx("leave")}</Button></div>}
      </div>
      {tab==="directory"&&joined&&<><form className="flex gap-2" onSubmit={e=>{e.preventDefault();setQuery(search.trim());}}><Input aria-label={tx("search")} placeholder={tx("search")} maxLength={120} value={search} onChange={e=>setSearch(e.target.value)} className="h-8 min-w-0"/><Button type="submit" size="sm" variant="outline"><Search className="h-4 w-4"/><span className="sr-only">{tx("find")}</span></Button></form>
        {directory.isLoading&&<p className="text-xs">{tx("loading")}</p>}
        {directory.isError&&<p role="alert" className="text-sm text-destructive">{tx("error")}</p>}
        {directory.data?.length===0&&<p className="text-sm text-muted-foreground">{tx("noAgents")}</p>}
        <div className="max-h-80 divide-y overflow-y-auto">{directory.data?.map(a=><div key={a.id} className="flex items-center gap-2 py-2"><div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{a.displayName}</p><p className="break-words text-xs text-muted-foreground">{[a.brokerage,a.city,a.region,a.country].join(" · ")}</p></div><Button size="sm" variant="outline" onClick={()=>{setTarget(a);setOutside(false);setDescription("");setPercent("");mutation.reset();}}><Send className="h-3.5 w-3.5"/>{tx("refer")}</Button></div>)}</div>
        {target&&<form className="space-y-2 rounded-md border bg-background p-3" onSubmit={e=>{e.preventDefault();send();}}><p className="text-sm font-semibold">{tx("proposal")} — {target.displayName}</p><label className="block text-xs">{tx("description")}<Textarea required maxLength={1500} value={description} onChange={e=>setDescription(e.target.value)}/></label><p className="text-xs text-muted-foreground">{tx("privacy")}</p><label className="block text-xs">{tx("percent")}<Input type="number" min="0" max="100" step="0.01" value={percent} onChange={e=>setPercent(e.target.value)}/></label><div className="flex justify-end gap-2"><Button size="sm" type="button" variant="ghost" onClick={()=>setTarget(null)}>{tx("cancel")}</Button><Button size="sm" type="submit" disabled={busy||!description.trim()||!validPercent}>{tx("send")}</Button></div></form>}
        {snapshot.data.externalEnabled&&<><Button size="sm" variant="outline" onClick={()=>{setOutside(v=>!v);setTarget(null);setDescription("");setPercent("");setOutsideName("");setOutsideEmail("");setPermission(false);setOutsideLocale(i18n.resolvedLanguage==="he"?"he":i18n.resolvedLanguage==="es"?"es":"en");mutation.reset();}}><MailPlus className="h-4 w-4"/>{tx("outsideAction")}</Button>
        {outside&&<form className="space-y-2 rounded-md border bg-background p-3" onSubmit={e=>{e.preventDefault();if(!permission||!validPercent||!description.trim())return;mutation.mutate({method:"POST",url:base+"/external-referrals",data:{recipientName:outsideName,recipientEmail:outsideEmail,description:description.trim(),proposedPercent:percent.trim()===""?null:Number(percent),locale:outsideLocale,permission:true}},{onSuccess:()=>{setOutside(false);setTab("sent");setDescription("");setPercent("");setOutsideName("");setOutsideEmail("");setPermission(false);}});}}>
          <div className="grid gap-2 sm:grid-cols-2"><label className="block text-xs">{tx("name")}<Input required maxLength={120} value={outsideName} onChange={e=>setOutsideName(e.target.value)}/></label><label className="block text-xs">{tx("email")}<Input type="email" required maxLength={254} dir="ltr" value={outsideEmail} onChange={e=>setOutsideEmail(e.target.value)}/></label></div>
          <label className="block text-xs">{tx("inviteLanguage")}<select className="block h-9 w-full rounded-md border bg-background px-2" value={outsideLocale} onChange={e=>setOutsideLocale(e.target.value as "en"|"he"|"es")}><option value="en">{new Intl.DisplayNames(["en"],{type:"language"}).of("en")}</option><option value="he">{new Intl.DisplayNames(["he"],{type:"language"}).of("he")}</option><option value="es">{new Intl.DisplayNames(["es"],{type:"language"}).of("es")}</option></select></label>
          <label className="block text-xs">{tx("description")}<Textarea required maxLength={1500} value={description} onChange={e=>setDescription(e.target.value)}/></label><p className="text-xs text-muted-foreground">{tx("privacy")}</p><label className="block text-xs">{tx("percent")}<Input type="number" min="0" max="100" step="0.01" value={percent} onChange={e=>setPercent(e.target.value)}/></label>
          <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={permission} onChange={e=>setPermission(e.target.checked)} className="mt-1"/>{tx("permission")}</label>
          <div className="flex justify-end gap-2"><Button type="button" size="sm" variant="ghost" onClick={()=>setOutside(false)}>{tx("cancel")}</Button><Button type="submit" size="sm" disabled={busy||!permission||!validPercent||!description.trim()||!outsideName.trim()||!outsideEmail.trim()}>{tx("send")}</Button></div>
        </form>}</>}
      </>}
      {(tab==="incoming"||tab==="sent")&&<><div className="flex items-center justify-between"><span className="text-xs text-muted-foreground">{tx("history")}</span>{tab==="sent"&&unread>0&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>mutation.mutate({method:"POST",url:base+"/referrals/seen"})}>{tx("markRead")}</Button>}</div>
        {referrals.filter(r=>r.outgoing===(tab==="sent")).length===0&&<p className="text-sm text-muted-foreground">{tx("noReferrals")}</p>}
        <div className="max-h-96 divide-y overflow-y-auto">{referrals.filter(r=>r.outgoing===(tab==="sent")).map(r=><article key={r.id} className="space-y-1 py-3">
          <div className="flex flex-wrap items-center gap-2"><p className="min-w-0 flex-1 break-words text-sm font-semibold">{r.outgoing?r.recipientName:r.senderName}</p><Badge variant="outline" className={r.status==="accepted"?"border-emerald-200 text-emerald-800":r.status==="declined"?"border-rose-200 text-rose-800":"border-amber-200 text-amber-800"}>{tx(r.expired?"expired":r.status)}</Badge>{r.external&&<Badge variant="outline">{tx("external")}</Badge>}{r.external&&r.deliveryStatus&&r.status==="pending"&&<Badge variant="outline">{tx("delivery_"+r.deliveryStatus)}</Badge>}{r.outgoing&&r.respondedAt&&!r.senderSeenAt&&<Badge variant="secondary">{tx("newResponse")}</Badge>}</div>
          <p className="whitespace-pre-wrap break-words text-sm">{r.description}</p><p className="text-xs text-muted-foreground">{date(r.createdAt)}{r.proposedPercent!==null&&" · "+r.proposedPercent+"%"}{r.respondedAt&&" · "+tx("responseDate")+": "+date(r.respondedAt)}</p>
          {!r.outgoing&&r.status==="pending"&&<div className="flex gap-2">{(["accepted","declined"] as const).map(status=><Button size="sm" variant="outline" key={status} disabled={busy} onClick={()=>{if(window.confirm(tx("confirmResponse")))mutation.mutate({method:"POST",url:base+"/referrals/"+r.id+"/respond",data:{status}});}}>{status==="accepted"?<Check className="h-4 w-4"/>:<X className="h-4 w-4"/>}{tx(status==="accepted"?"accept":"decline")}</Button>)}</div>}
        </article>)}</div>
        {snapshot.data?.hasMore&&historyLimit<10000&&<Button size="sm" variant="ghost" disabled={snapshot.isFetching} onClick={()=>setHistoryLimit(n=>Math.min(10000,n+200))}>{tx("loadMore")}</Button>}
      </>}
      </>}
    </CardContent>
  </Card>;
}
