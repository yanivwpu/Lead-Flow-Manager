import type { Express, Request, Response } from "express";
import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../drizzle/db";
import { sendEmailDetailed } from "./email";
import { escapeHtml } from "./emailTemplates";
import { getAppOrigin } from "./urlOrigins";
import { storage } from "./storage";

export const EXTERNAL_SCHEMA = "CREATE TABLE IF NOT EXISTS rge_network_external_referrals (\n id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n sender_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n sender_name text NOT NULL, recipient_name text NOT NULL, recipient_email text NOT NULL,\n description text NOT NULL, proposed_percent numeric(5,2) CHECK (proposed_percent BETWEEN 0 AND 100),\n locale text NOT NULL CHECK (locale IN ('en','es','he')),\n token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL,\n delivery_status text NOT NULL DEFAULT 'sending' CHECK (delivery_status IN ('sending','sent','failed','unknown')),\n status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),\n created_at timestamptz NOT NULL DEFAULT now(), responded_at timestamptz, sender_seen_at timestamptz\n);\nCREATE INDEX IF NOT EXISTS rge_network_external_sender_idx ON rge_network_external_referrals(sender_id,created_at DESC);\n";
export const externalEnabled = () => process.env.RGE_AGENT_NETWORK_EXTERNAL_ENABLED === "1";
const copy = {
  "en": {
    "title": "Referral proposal",
    "intro": "A real estate professional has sent you a non-binding referral proposal via WhachatCRM.",
    "from": "From",
    "percent": "Proposed referral percentage",
    "review": "Review proposal",
    "accept": "Accept",
    "decline": "Decline",
    "confirm": "Confirm your response",
    "notice": "Acceptance is an expression of interest only. Referral agreements and commissions are handled independently by the respective brokers. WhachatCRM facilitates communication only.",
    "invalid": "This referral link is invalid, expired or no longer available.",
    "loading": "Loading proposal…",
    "error": "Unable to complete your request. Please try again.",
    "accepted": "Proposal accepted",
    "declined": "Proposal declined",
    "done": "Your response has been recorded. No account is required.",
    "emailSubject": "A real estate referral proposal",
    "responseSubject": "Your referral proposal has a new response",
    "incomingSubject": "New referral proposal",
    "open": "Open Agent Network",
    "pending": "Pending",
    "language": "Language"
  },
  "es": {
    "title": "Propuesta de referencia",
    "intro": "Un profesional inmobiliario te ha enviado una propuesta no vinculante mediante WhachatCRM.",
    "from": "De",
    "percent": "Porcentaje de referencia propuesto",
    "review": "Revisar propuesta",
    "accept": "Aceptar",
    "decline": "Rechazar",
    "confirm": "Confirma tu respuesta",
    "notice": "La aceptación solo expresa interés. Los acuerdos y comisiones se gestionan entre los corredores correspondientes. WhachatCRM solo facilita la comunicación.",
    "invalid": "Este enlace no es válido, ha caducado o ya no está disponible.",
    "loading": "Cargando propuesta…",
    "error": "No se pudo completar la solicitud. Inténtalo de nuevo.",
    "accepted": "Propuesta aceptada",
    "declined": "Propuesta rechazada",
    "done": "Tu respuesta se ha registrado. No necesitas una cuenta.",
    "emailSubject": "Una propuesta de referencia inmobiliaria",
    "responseSubject": "Tu propuesta de referencia tiene una nueva respuesta",
    "incomingSubject": "Nueva propuesta de referencia",
    "open": "Abrir red de agentes",
    "pending": "Pendiente",
    "language": "Idioma"
  },
  "he": {
    "title": "הצעת הפניה",
    "intro": "איש מקצוע בתחום הנדל״ן שלח לך הצעת הפניה שאינה מחייבת באמצעות WhachatCRM.",
    "from": "מאת",
    "percent": "אחוז הפניה מוצע",
    "review": "צפייה בהצעה",
    "accept": "אישור",
    "decline": "דחייה",
    "confirm": "אישור התגובה",
    "notice": "האישור הוא הבעת עניין בלבד. הסכמי הפניה ועמלות מוסדרים בין משרדי התיווך הרלוונטיים. WhachatCRM מספקת אמצעי תקשורת בלבד.",
    "invalid": "הקישור אינו תקף, פג תוקפו או אינו זמין עוד.",
    "loading": "טוען הצעה…",
    "error": "לא ניתן להשלים את הפעולה. נסו שוב.",
    "accepted": "ההצעה אושרה",
    "declined": "ההצעה נדחתה",
    "done": "התגובה נרשמה. אין צורך בחשבון.",
    "emailSubject": "הצעת הפניה בתחום הנדל״ן",
    "responseSubject": "התקבלה תגובה להצעת ההפניה שלך",
    "incomingSubject": "הצעת הפניה חדשה",
    "open": "פתיחת רשת המתווכים",
    "pending": "ממתינה",
    "language": "שפה"
  }
} as const;
type Locale = keyof typeof copy;
const localeOf = (value:unknown):Locale => value==="he"||value==="es"?value:"en";
const endpoint="/api/rge-referral-response";
const dashboard="/app/templates/realtor-growth-engine#agent-network";
export const hashReferralToken=(token:string)=>createHash("sha256").update(token).digest("hex");
export const tokenSchema=z.string().regex(/^[a-f0-9]{64}$/);
export const externalInput=z.object({
 recipientName:z.string().trim().min(1).max(120),recipientEmail:z.string().trim().email().max(254).transform(v=>v.toLowerCase()),
 description:z.string().trim().min(1).max(1500),proposedPercent:z.number().min(0).max(100).nullable(),
 locale:z.enum(["en","he","es"]),permission:z.literal(true)
}).strict();
export async function sendExternalProposal(id:string,version:string,input:z.infer<typeof externalInput>){
 const token=randomBytes(32).toString("hex");
 const tokenHash=hashReferralToken(token);
 const user=await storage.getUser(id);
 if(!user||user.email.trim().toLowerCase()===input.recipientEmail)return "invalid";
 const result=await db.transaction(async tx=>{
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${id}))`);
  const quota=await tx.execute(sql`SELECT (SELECT count(*) FROM rge_network_referrals WHERE sender_id=${id} AND created_at>now()-interval '24 hours')+(SELECT count(*) FROM rge_network_external_referrals WHERE sender_id=${id} AND created_at>now()-interval '24 hours') AS total, (SELECT count(*) FROM rge_network_external_referrals WHERE sender_id=${id} AND created_at>now()-interval '24 hours') AS external, (SELECT count(*) FROM rge_network_external_referrals WHERE sender_id=${id} AND recipient_email=${input.recipientEmail} AND status='pending' AND expires_at>now()) AS duplicate`);
  if(Number(quota.rows[0]?.total)>=20||Number(quota.rows[0]?.external)>=5)return {kind:"limit"} as const;
  if(Number(quota.rows[0]?.duplicate)>0)return {kind:"duplicate"} as const;
  const row=await tx.execute(sql`INSERT INTO rge_network_external_referrals(sender_id,sender_name,recipient_name,recipient_email,description,proposed_percent,locale,token_hash,expires_at) SELECT user_id,display_name,${input.recipientName},${input.recipientEmail},${input.description},${input.proposedPercent},${input.locale},${tokenHash},now()+interval '14 days' FROM rge_network_members WHERE user_id=${id} AND active AND consent_version=${version} RETURNING id,sender_name`);
  return row.rows.length?{kind:"created",id:String(row.rows[0].id),name:String(row.rows[0].sender_name)} as const:{kind:"unavailable"} as const;
 });
 if(result.kind!=="created")return result.kind;
 const c=copy[input.locale];
 const url=getAppOrigin()+endpoint+"?lang="+input.locale+"#"+token;
 const body=c.intro+"\n"+c.from+": "+result.name+"\n\n"+c.review+": "+url+"\n\n"+c.notice;
 const delivered=await sendEmailDetailed({to:input.recipientEmail,subject:c.emailSubject,text:body,html:'<div dir="'+(input.locale==="he"?"rtl":"ltr")+'"><p>'+escapeHtml(c.intro)+'</p><p>'+escapeHtml(c.from+": "+result.name)+'</p><p><a href="'+escapeHtml(url)+'">'+escapeHtml(c.review)+'</a></p><p>'+escapeHtml(c.notice)+'</p></div>',privacyContext:"team",idempotencyKey:"rge-external-"+result.id});
 const delivery=delivered.ok?"sent":delivered.acceptanceUnknown?"unknown":"failed";
 await db.execute(sql`UPDATE rge_network_external_referrals SET delivery_status=${delivery} WHERE id=${result.id}::uuid`);
 return delivery;
}
export async function notifyNetworkUser(userId:string,referralId:string,kind:"incoming"|"accepted"|"declined"){
 try{
  const user=await storage.getUser(userId);
  if(!user||user.deletionRequestedAt||!user.email)return;
  const lang=localeOf((user as {language?:string}).language);
  const c=copy[lang],subject=kind==="incoming"?c.incomingSubject:c.responseSubject;
  const detail=kind==="incoming"?c.intro:c[kind];
  const url=getAppOrigin()+dashboard;
  await sendEmailDetailed({to:user.email,subject,text:detail+"\n"+c.open+": "+url,html:'<div dir="'+(lang==="he"?"rtl":"ltr")+'"><p>'+escapeHtml(detail)+'</p><p><a href="'+escapeHtml(url)+'">'+escapeHtml(c.open)+'</a></p></div>',privacyContext:"team",idempotencyKey:"rge-notify-"+referralId+"-"+kind});
 }catch{ /* Proposal state is authoritative; notification failure never rolls it back. */ }
}
function headers(res:Response){
 res.set({"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"});
}
export function registerExternalReferralRoutes(app:Express){
 app.get(endpoint,(req,res)=>{
  headers(res);
  const lang=localeOf(req.query.lang),c=copy[lang],nonce=randomBytes(18).toString("base64");
  res.set("Content-Security-Policy","default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  // The secret is in the URL fragment, not in the HTTP request or access log. No third-party assets.
  const safeCopy=JSON.stringify(c).replace(/</g,"\\u003c");
  res.type("html").send('<!doctype html><html lang="'+lang+'" dir="'+(lang==="he"?"rtl":"ltr")+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escapeHtml(c.title)+'</title><style nonce="'+nonce+'">body{font:16px system-ui;background:#f1f5f9;color:#172033;margin:0;padding:24px}main{max-width:540px;margin:40px auto;background:white;border:1px solid #dbe3ed;border-radius:14px;padding:24px}h1{font-size:22px}p{white-space:pre-wrap;overflow-wrap:anywhere}button{font:inherit;padding:8px 16px;border:1px solid #94a3b8;border-radius:7px;background:white;cursor:pointer;margin:4px}button:first-child{background:#047857;color:white}button:disabled{opacity:.5}small{color:#475569}</style></head><body><main><small>WhachatCRM · Agent Network</small><h1>'+escapeHtml(c.title)+'</h1><p id="status" role="status">'+escapeHtml(c.loading)+'</p><section id="details" hidden><p id="sender"></p><p id="description"></p><p id="percent"></p><small>'+escapeHtml(c.notice)+'</small><p id="actions"><button id="accept">'+escapeHtml(c.accept)+'</button><button id="decline">'+escapeHtml(c.decline)+'</button></p></section></main><script nonce="'+nonce+'">const c='+safeCopy+';const token=location.hash.slice(1);history.replaceState(null,"",location.pathname+location.search);const el=id=>document.getElementById(id);async function call(path,data){const r=await fetch(location.pathname+path,{method:"POST",credentials:"omit",headers:{"Content-Type":"application/json"},body:JSON.stringify({token,...data})});if(!r.ok)throw Error();return r.json()}function finish(s){el("status").textContent=c[s]+" — "+c.done;el("actions").hidden=true}async function load(){try{const r=await call("/preview",{});el("status").textContent="";el("details").hidden=false;el("sender").textContent=c.from+": "+r.senderName;el("description").textContent=r.description;el("percent").textContent=r.proposedPercent===null?"":c.percent+": "+r.proposedPercent+"%";if(r.status!=="pending")finish(r.status)}catch{el("status").textContent=c.invalid}}async function respond(status){if(!confirm(c.confirm+" — "+c[status]))return;el("accept").disabled=el("decline").disabled=true;try{const r=await call("/respond",{status});finish(r.status)}catch{el("status").textContent=c.error;el("accept").disabled=el("decline").disabled=false}}el("accept").onclick=()=>respond("accepted");el("decline").onclick=()=>respond("declined");load();</script></body></html>');
 });
 app.post(endpoint+"/preview",async(req,res)=>{
  headers(res);
  const parsed=z.object({token:tokenSchema}).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:"invalid"});
  try{
   const rows=await db.execute(sql`SELECT sender_name AS "senderName",description,proposed_percent AS "proposedPercent",status FROM rge_network_external_referrals WHERE token_hash=${hashReferralToken(parsed.data.token)} AND expires_at>now() AND delivery_status IN ('sent','sending','unknown')`);
   if(!rows.rows.length)return res.status(404).json({error:"unavailable"});
   res.json(rows.rows[0]);
  }catch{res.status(500).json({error:"unavailable"});}
 });
 app.post(endpoint+"/respond",async(req,res)=>{
  headers(res);
  const parsed=z.object({token:tokenSchema,status:z.enum(["accepted","declined"])}).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:"invalid"});
  try{
   const rows=await db.execute(sql`UPDATE rge_network_external_referrals SET status=${parsed.data.status},responded_at=now(),sender_seen_at=null WHERE token_hash=${hashReferralToken(parsed.data.token)} AND expires_at>now() AND status='pending' AND delivery_status IN ('sent','sending','unknown') RETURNING id,sender_id`);
   if(!rows.rows.length)return res.status(409).json({error:"unavailable"});
   res.json({status:parsed.data.status});
   await notifyNetworkUser(String(rows.rows[0].sender_id),String(rows.rows[0].id),parsed.data.status);
  }catch{if(!res.headersSent)res.status(500).json({error:"unavailable"});}
 });
}
