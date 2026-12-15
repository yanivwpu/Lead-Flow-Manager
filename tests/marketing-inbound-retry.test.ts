/** STOP processing must be retryable independently of message persistence. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
await mkdir("work", { recursive: true });
const scratch = await mkdtemp(join(process.cwd(), "work", "marketing-inbound-"));
const state = { fail: true, attempts: 0, reads: 0, identities: [] as any[] };
(globalThis as any).__inboundRetry = state;
try {
  const output = join(scratch, "inbound.mjs");
  await build({ stdin: {contents:'export {persistNormalizedEmailMessage} from "./server/emailChannel/persistInbound"; export {normalizeGmailApiMessage} from "./server/emailChannel/gmailProvider";',resolveDir:process.cwd(),loader:"ts"}, outfile: output, bundle: true, platform: "node", format: "esm", packages: "external", plugins: [{ name: "fixtures", setup(b) {
    b.onLoad({ filter: /[/\\]drizzle[/\\]db\.ts$/ }, () => ({ contents: "export const db={};", loader: "ts" }));
    b.onLoad({ filter: /[/\\]server[/\\]storage\.ts$/ }, () => ({ contents: "export const storage={getMessageByUserExternalId:async()=>{globalThis.__inboundRetry.reads++;return {id:'already-persisted',conversationId:'conv',contactId:'contact'}}};", loader: "ts" }));
    b.onLoad({ filter: /prospectIntelligenceService\.ts$/ }, () => ({ contents: "export async function markProspectOutreachReplied(){}", loader: "ts" }));
    b.onLoad({ filter: /prospectEmailSuppressionService\.ts$/ }, () => ({ contents: "export async function applyProspectEmailSuppression(){};export async function suppressCorrelatedGmailBounce(mailbox,message){return suppressContactByEmailInWorkspace({workspaceUserId:mailbox.workspaceUserId,email:message.permanentDeliveryFailure.recipient,reason:'bounce'})};export async function suppressContactByEmailInWorkspace(input){const s=globalThis.__inboundRetry;s.attempts++;if(s.fail){s.fail=false;throw new Error('transient ledger failure')}s.identities.push({workspace:input.workspaceUserId,email:input.email,reason:input.reason,scope:'email'})}", loader: "ts" }));
    b.onLoad({ filter: /[/\\]presence\.ts$/ }, () => ({ contents: "export function notifyUser(){}", loader: "ts" }));
    b.onLoad({ filter: /[/\\]mailboxStore\.ts$/ }, () => ({ contents: "export async function insertEmailMessageDetail(){}", loader: "ts" }));
    b.onLoad({ filter: /[/\\]contactMatch\.ts$/ }, () => ({ contents: "export async function resolveEmailContact(){throw new Error('dedup should return first')};export function shouldSuppressEmailContactCreation(email){return /mailer-daemon|postmaster|noreply/i.test(email)?'noreply_or_system':null}", loader: "ts" }));
    b.onLoad({ filter: /[/\\]marketingCompliance[/\\]store\.ts$/ }, () => ({ contents: "export async function suppressMarketingIdentity(input){const s=globalThis.__inboundRetry;s.attempts++;if(s.fail){s.fail=false;throw new Error('transient ledger failure')}s.identities.push(input)}", loader: "ts" }));
  } }] });
  const { persistNormalizedEmailMessage, normalizeGmailApiMessage } = await import(pathToFileURL(output).href);
  const params = { mailbox: { workspaceUserId: "workspace-a", emailAddress: "sender@example.com" }, normalized: { providerMessageId: "already-persisted", direction: "inbound", subject: "Re: hello", textBody: "Stop", from: { email: "person@example.com" }, to: [] } };
  await assert.rejects(persistNormalizedEmailMessage(params), /transient ledger failure/);
  assert.equal(state.reads, 0, "dedup must not prevent a retryable suppression write");
  const retry = await persistNormalizedEmailMessage(params);
  assert.equal(retry.created, false);
  assert.equal(retry.messageId, "already-persisted");
  assert.equal(state.attempts, 2);
  assert.equal(state.reads, 1);
  assert.equal(state.identities[0].workspace, "workspace-a");
  assert.equal(state.identities[0].scope, "all");
  await persistNormalizedEmailMessage({...params, normalized:{...params.normalized,from:{email:"noreply@vendor.example"},replyTo:{email:"visitor@example.com"}}});
  assert.equal(state.identities.at(-1).email,"visitor@example.com","pre-dedup suppression must use authoritative Reply-To visitor identity");
  await persistNormalizedEmailMessage({...params, normalized:{...params.normalized,subject:"Unsubscribe",textBody:"Sent from my iPhone"}});
  assert.equal(state.identities.at(-1).scope,"email");
  assert.equal(state.identities.at(-1).email,"person@example.com");
  await persistNormalizedEmailMessage({...params, normalized:{...params.normalized,subject:"STOP",textBody:"Sent from my iPhone"}});
  assert.equal(state.identities.at(-1).scope,"all");
  await persistNormalizedEmailMessage({...params,normalized:{...params.normalized,textBody:"Please stop sending me emails."}});
  assert.equal(state.identities.at(-1).scope,"email");
  for(const textBody of ["Stop texting me", "Stop sending me texts", "Stop sending me text messages", "Do not text me again"]) {
    await persistNormalizedEmailMessage({...params,normalized:{...params.normalized,textBody}});
    assert.equal(state.identities.at(-1).scope,"all",textBody);
  }
  const attemptsBeforeQuotes = state.attempts;
  for (const quoted of ['<blockquote><div>Unsubscribe from marketing emails</div></blockquote>','<div class="gmail_quote"><div><p>Stop sending me text messages</p></div></div>','<div class="yahoo_quoted">Unsubscribe</div>','<div id="divRplyFwdMsg">From: old sender</div><div>Unsubscribe</div>']) {
    await persistNormalizedEmailMessage({...params,normalized:{...params.normalized,textBody:null,htmlBody:'<div>Sounds good</div>'+quoted,snippet:"Unsubscribe"}});
    await persistNormalizedEmailMessage({...params,normalized:{...params.normalized,textBody:"Sounds good\nUnsubscribe",textBodySource:"html",htmlBody:'<div>Sounds good</div>'+quoted,snippet:"Unsubscribe"}});
  }
  await persistNormalizedEmailMessage({...params,normalized:{...params.normalized,textBody:null,htmlBody:'<blockquote>Unsubscribe</blockquote>',snippet:"Unsubscribe"}});
  assert.equal(state.attempts,attemptsBeforeQuotes,"quoted HTML and snippet fallbacks must not invent opt-outs");
  await persistNormalizedEmailMessage({...params,normalized:{...params.normalized,textBody:null,htmlBody:'<p>Please stop sending me text messages.</p><blockquote>old mail</blockquote>'}});
  assert.equal(state.identities.at(-1).scope,"all");
  await persistNormalizedEmailMessage({...params,normalized:{...params.normalized,textBody:"Unsubscribe",textBodySource:"plain",htmlBody:'<div>Plaintext counterpart omitted request</div>'}});
  assert.equal(state.identities.at(-1).scope,"email","native plain-text requests remain authoritative");
  const beforeNormalizedHtml = state.attempts;
  const normalizedHtml = normalizeGmailApiMessage({id:"already-persisted",threadId:"thread",snippet:"Unsubscribe",payload:{mimeType:"text/html",headers:[{name:"From",value:"person@example.com"},{name:"To",value:"sender@example.com"}],body:{data:Buffer.from('<div>Sounds good</div><blockquote>Unsubscribe from marketing emails</blockquote>').toString("base64url")}}});
  assert.equal(normalizedHtml.textBodySource,"html");
  assert(normalizedHtml.textBody.includes("Unsubscribe"),"retain full display/audit text");
  await persistNormalizedEmailMessage({...params,normalized:normalizedHtml});
  assert.equal(state.attempts,beforeNormalizedHtml,"actual Gmail HTML fallback must preserve quote provenance");
  const dsn = {...params,normalized:{...params.normalized,subject:"Delivery failure",textBody:"Final-Recipient: rfc822; bounced@example.com",from:{email:"mailer-daemon@vendor.example"}}};
  const readsBeforeBounce = state.reads; state.fail = true;
  await assert.rejects(persistNormalizedEmailMessage(dsn),/transient ledger failure/);
  assert.equal(state.reads,readsBeforeBounce,"bounce ledger failure must happen before dedup and remain retryable");
  assert.equal((await persistNormalizedEmailMessage(dsn)).created,false);
  assert.equal(state.identities.at(-1).email,"bounced@example.com");
  assert.equal(state.identities.at(-1).reason,"bounce");
  // Reconstructed Gmail API payload using the QA recipient and observed SMTP reply.
  // The original MIME body was not available to this test.
  const body = (value: string) => ({ data: Buffer.from(value).toString("base64url") });
  const failedRecipient = "prospect-qa-bounce-01@whachatcrm.com";
  const gmailDsn = {
    id: "already-persisted", threadId: "gmail-dsn-thread", labelIds: ["INBOX"],
    payload: {
      mimeType: "multipart/report",
      headers: [
        {name:"From",value:"Mail Delivery Subsystem <mailer-daemon@googlemail.com>"},
        {name:"To",value:"yahabegood@gmail.com"},
        {name:"Subject",value:"Delivery Status Notification (Failure)"},
      ],
      parts: [
        {mimeType:"text/plain",body:body("Your message was rejected.")},
        {mimeType:"message/global-delivery-status",body:body(
          `Reporting-MTA: dns; googlemail.com\r\n\r\nFinal-Recipient: rfc822; ${failedRecipient}\r\nAction: failed\r\nStatus: 5.1.1\r\nDiagnostic-Code: smtp; 550 5.1.1 Recipient address rejected: undeliverable address\r\n`,
        )},
        {mimeType:"message/global-headers",body:body("Message-ID: <qa-fixture@example.com>\r\n")},
      ],
    },
  };
  const normalizedDsn = normalizeGmailApiMessage(gmailDsn);
  assert.deepEqual(normalizedDsn.permanentDeliveryFailure, {
    recipient: failedRecipient, originalMessageId: "<qa-fixture@example.com>",
  });
  const readsBeforeGmailDsn = state.reads;
  assert.equal(await persistNormalizedEmailMessage({...params, normalized:normalizedDsn}), null);
  assert.equal(state.reads, readsBeforeGmailDsn, "a Gmail delivery report must not create an incoming message or unread reply");
  assert.deepEqual(state.identities.at(-1), {
    workspace:"workspace-a", email:failedRecipient, reason:"bounce", scope:"email",
  });
  const gmailFull = structuredClone(gmailDsn);
  const statusPart = gmailFull.payload.parts[1] as typeof gmailFull.payload.parts[number] & {
    parts: Array<{mimeType: string; body: {data: string}}>;
  };
  statusPart.parts = [{mimeType:"text/plain", body:statusPart.body}];
  statusPart.body = body("");
  assert.deepEqual(normalizeGmailApiMessage(gmailFull).permanentDeliveryFailure, normalizedDsn.permanentDeliveryFailure);
  const temporary = structuredClone(gmailDsn);
  temporary.payload.parts[1].body = body(
    `Final-Recipient: rfc822; ${failedRecipient}\r\nAction: delayed\r\nStatus: 4.2.0\r\n`,
  );
  assert.equal(normalizeGmailApiMessage(temporary).permanentDeliveryFailure, undefined);
  const policyRejection = structuredClone(gmailDsn);
  policyRejection.payload.parts[1].body = body(
    `Final-Recipient: rfc822; ${failedRecipient}\r\nAction: failed\r\nStatus: 5.7.1\r\n`,
  );
  assert.equal(normalizeGmailApiMessage(policyRejection).permanentDeliveryFailure, undefined);
  const gmailHeaderOnly = structuredClone(gmailDsn);
  gmailHeaderOnly.payload.headers.push({name:"X-Failed-Recipients",value:failedRecipient});
  gmailHeaderOnly.payload.parts = [
    {mimeType:"text/plain",body:body("550 5.1.1 Recipient address rejected: undeliverable address")},
  ];
  assert.equal(normalizeGmailApiMessage(gmailHeaderOnly).permanentDeliveryFailure.recipient, failedRecipient);
  const ordinary = structuredClone(gmailDsn);
  ordinary.payload.headers[0].value = "A prospect <person@example.com>";
  assert.equal(normalizeGmailApiMessage(ordinary).permanentDeliveryFailure, undefined);
  console.log("ok - persisted STOP is suppressed on replay after a transient ledger failure, before message deduplication");
} finally { delete (globalThis as any).__inboundRetry; await rm(scratch, { recursive: true, force: true }); }
