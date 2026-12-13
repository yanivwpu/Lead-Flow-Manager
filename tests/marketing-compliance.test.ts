import assert from "node:assert/strict";
import { issueOptOutToken, readOptOutToken, normalizeMarketingEmail, normalizeMarketingPhone, addMarketingFooter, assertStagingMarketingRecipient, inboundStopIdentity, readProductionPilotConfig, marketingQueueProbeRecipient } from "../server/marketingCompliance/policy";
import { encodeMimeSubject, toRfc2822 } from "../server/emailChannel/gmailProvider";
import { safeTextLinks } from "../shared/safeTextLinks";
import { renderMarketingUnsubscribePage } from "../server/marketingCompliance/unsubscribePage";
import { isProspectEmailUnsubscribeSignal as isStop } from "../shared/prospectEmailSuppression";
const secret = "a sufficiently long isolated test secret 120";
assert.equal(normalizeMarketingEmail(" Person+list@Sub.Example.com "), "person+list@sub.example.com");
for (const invalid of ["x@@example.com", "x@.example", "x@example.", "a b@example.com", "x@" + "!.".repeat(20_000)]) {
  assert.throws(() => normalizeMarketingEmail(invalid), /Invalid recipient/);
}
const identity = { workspace: "tenant-a", email: "Person@Example.com" };
const token = issueOptOutToken(identity, secret);
assert.deepEqual(readOptOutToken(token, secret), { workspace: "tenant-a", email: "person@example.com" });
assert.notEqual(token, issueOptOutToken(identity, secret));
assert(!token.includes("person"));
assert.throws(() => readOptOutToken(token, "different sufficiently long secret for testing"));
assert.throws(() => readOptOutToken(token.slice(0, 20) + (token[20] === "X" ? "Y" : "X") + token.slice(21), secret));
assert.throws(() => readOptOutToken("invalid", secret));
assert.throws(() => issueOptOutToken(identity, "short"));

const confirmation = renderMarketingUnsubscribePage({
  kind: "confirm", actionPath: `/api/marketing/unsubscribe/${token}`, acceptLanguage: "en-US,en;q=0.8"
});
assert(confirmation.html.includes("<form method=\"post\""));
assert(confirmation.html.includes('name="List-Unsubscribe" value="One-Click"'));
assert(confirmation.html.includes(`action="/api/marketing/unsubscribe/${token}"`));
assert(confirmation.html.includes('name="viewport"'));
assert(confirmation.html.includes('meta name="robots" content="noindex,nofollow,noarchive"'));
assert(confirmation.html.includes("WhachatCRM"));
assert(confirmation.html.includes("Confirm unsubscribe"));
assert(!confirmation.html.includes("https://cdn."));
assert(confirmation.csp.includes("default-src 'none'"));
assert(confirmation.csp.includes("script-src 'none'"));
assert(confirmation.csp.includes("form-action 'self'"));
assert(confirmation.csp.includes("frame-ancestors 'none'"));
assert(/style-src 'nonce-[A-Za-z0-9+/=]+'/.test(confirmation.csp));
assert.match(confirmation.html, /<style nonce="[A-Za-z0-9+/=]+">/);
assert(!confirmation.html.includes("fetch(") && !confirmation.html.includes("<script"));
const done = renderMarketingUnsubscribePage({ kind: "success", acceptLanguage: "en" });
assert(done.html.includes("You&#39;re unsubscribed"), "HTML escapes apostrophes safely");
assert(!done.html.includes("<form"));
assert.notEqual(done.csp, confirmation.csp, "CSP style nonce must be fresh");
for (const [locale, phrase, direction] of [
  ["es-MX,es;q=0.9", "Cancelar suscripción", "ltr"],
  ["he-IL,he;q=0.9", "הסרה מרשימת", "rtl"],
] as const) {
  const localized = renderMarketingUnsubscribePage({ kind:"confirm", actionPath:`/api/marketing/unsubscribe/${token}`, acceptLanguage:locale });
  assert(localized.html.includes(phrase));
  assert(localized.html.includes(`dir="${direction}"`));
  assert(localized.html.includes(`action="/api/marketing/unsubscribe/${token}"`));
  const completed = renderMarketingUnsubscribePage({ kind:"success", acceptLanguage:locale });
  assert(!completed.html.includes("<form"));
}
assert.throws(() => renderMarketingUnsubscribePage({kind:"confirm",actionPath:"https://evil.example/x"}));
assert.throws(() => renderMarketingUnsubscribePage({kind:"confirm",actionPath:'/api/marketing/unsubscribe/bad" onsubmit="alert(1)'}));

assert.equal(normalizeMarketingEmail("  Üser@EXAMPLE.COM "), "üser@example.com");
assert.equal(normalizeMarketingPhone("+1 (202) 555-0123"), "+12025550123");
assert.throws(() => normalizeMarketingPhone("2025550123"));
const bodies = addMarketingFooter({ text: "Hello\nhttps://example.com/path?x=1&y=2", brand: "A & B", address: "123 Example Road\nLondon", url: `https://mail.example.com/api/marketing/unsubscribe/${token}` });
assert(bodies.text.includes("123 Example Road"));
assert(bodies.text.includes(`https://mail.example.com/api/marketing/unsubscribe/${token}`));
assert(bodies.html.includes("A &amp; B"));
assert(bodies.html.includes('<footer><table role="presentation"'));
assert.match(bodies.html, /<td dir="auto" style="[^"]*font-size:12px;font-weight:normal;line-height:18px;[^"]*">A &amp; B<br>123 Example Road<br>London<\/td>/);
assert.match(bodies.html, /<a href="https:\/\/mail\.example\.com\/api\/marketing\/unsubscribe\/[^"]+" style="[^"]*font-size:12px;font-weight:normal;[^"]*text-decoration:underline;">Unsubscribe from marketing emails<\/a>/);
assert.equal(bodies.text, `Hello\nhttps://example.com/path?x=1&y=2\n\nA & B\n123 Example Road\nLondon\nUnsubscribe: https://mail.example.com/api/marketing/unsubscribe/${token}`);
assert.throws(() => addMarketingFooter({ text: "Hi", address: "", brand: "B", url: "https://e.test" }));
assert.throws(() => addMarketingFooter({ text: "Hi", address: "Road", brand: "B", url: "javascript:alert(1)" }));
const raw = toRfc2822({ from: "sender@example.com", to: ["person@example.com"], subject: "Hello", textBody: bodies.text, htmlBody: bodies.html, unsubscribeUrl: `https://mail.example.com/api/marketing/unsubscribe/${token}` });
for (const expected of ["text/plain", "text/html", "List-Unsubscribe: <https://", "List-Unsubscribe-Post: List-Unsubscribe=One-Click", "123 Example Road"]) assert(raw.includes(expected), expected);
assert(!toRfc2822({ from: "sender@example.com", to: ["person@example.com"], subject: "Receipt", textBody: "Paid" }).includes("List-Unsubscribe"));

const decodeSubject = (header: string) =>
  [...header.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/gi)]
    .map(m => Buffer.from(m[1], "base64").toString("utf8")).join("");
for (const subject of [
  "[TEST] WhachatCRM Prospect AI — Gmail acceptance",
  "Hebrew אימייל חכם בעברית — ניסיון",
  "Español: información, programación y atención ✅",
  "🔔".repeat(30) + " — " + "פרטים".repeat(12),
]) {
  const message = toRfc2822({
    from: "sender@example.com", to: ["person@example.com"], subject,
    textBody: "Hello", htmlBody: "<p>Hello</p>"
  });
  assert(message.includes("Subject: =?UTF-8?B?"), "Unicode subject must be RFC 2047 encoded");
  assert.equal(decodeSubject(message.split("\r\nMIME-Version:")[0]), subject);
  const folded = message.match(/^Subject: .*?(?=\r\nMIME-Version:)/ms)?.[0] || "";
  assert(folded.startsWith("Subject: =?UTF-8?B?"), "subject found in MIME headers");
  assert(folded.split("\r\n").every(line => Buffer.byteLength(line, "utf8") <= 76), "RFC 2047 encoded header lines must be folded");
  assert(!folded.includes(" — "), "Unicode must not appear unencoded in the raw header");
}
assert.equal(encodeMimeSubject("Simple ASCII subject"), "Simple ASCII subject");

for (const field of ["subject", "from"] as const) assert.throws(() => toRfc2822({ from: "a@b.test", to: ["p@b.test"], subject: "Hi", textBody: "Hi", [field]: "bad\r\nBcc: victim@example.com" }));
assert.throws(() => toRfc2822({ from: "a@b.test", to: ["p@b.test"], subject: "Hi", textBody: "Hi", unsubscribeUrl: "https://e.test/\r\nX: bad" }));
assert.throws(() => assertStagingMarketingRecipient(["person@example.com"], { NODE_ENV: "production", APP_ENV: "staging", MARKETING_SENDS_ENABLED: "staging-only", MARKETING_TEST_RECIPIENT: "person@example.com" }));
assert.throws(() => assertStagingMarketingRecipient(["person@example.com"], {}));
const env = { NODE_ENV: "test", APP_ENV: "staging", MARKETING_SENDS_ENABLED: "staging-only", MARKETING_TEST_RECIPIENT: "person@example.com" };
assertStagingMarketingRecipient(["Person@example.com"], env);
assert.throws(() => assertStagingMarketingRecipient(["other@example.com"], env));
assert.throws(() => assertStagingMarketingRecipient(["person@example.com", "person@example.com"], env));
const prodCtx = {workspace:"workspace-test",mailbox:"gmail-test",contactId:"contact-test",phase:"send" as const};
const prodEnv = {
  NODE_ENV:"production", APP_ENV:"production", MARKETING_SENDS_ENABLED:"production-test-only",
  MARKETING_TEST_RECIPIENT:"person@example.com",
  MARKETING_TEST_WORKSPACE_ID:"workspace-test",
  MARKETING_TEST_MAILBOX_ID:"gmail-test",
  MARKETING_TEST_CONTACT_ID:"contact-test",
};
assertStagingMarketingRecipient(["PERSON@EXAMPLE.COM"], prodEnv, prodCtx);
assertStagingMarketingRecipient(["person@example.com"], prodEnv, { ...prodCtx, contactId:undefined, phase:"queue" });
for (const changed of [
  {env:{...prodEnv,MARKETING_SENDS_ENABLED:"disabled"},ctx:prodCtx},
  {env:{...prodEnv,MARKETING_TEST_CONTACT_ID:""},ctx:prodCtx},
  {env:{...prodEnv,MARKETING_TEST_WORKSPACE_ID:""},ctx:prodCtx},
  {env:{...prodEnv,MARKETING_TEST_MAILBOX_ID:""},ctx:prodCtx},
  {env:{...prodEnv,APP_ENV:"staging"},ctx:prodCtx},
  {env:{...prodEnv,NODE_ENV:"development"},ctx:prodCtx},
  {env:prodEnv,ctx:{...prodCtx,workspace:"other"}},
  {env:prodEnv,ctx:{...prodCtx,mailbox:"other"}},
  {env:prodEnv,ctx:{...prodCtx,contactId:"other"}},
  {env:prodEnv,ctx:{...prodCtx,contactId:undefined}},
  {env:prodEnv,ctx:{...prodCtx,phase:undefined}},
  {env:prodEnv,ctx:{...prodCtx,phase:"queue" as const,mailbox:"other"}},
]) assert.throws(() => assertStagingMarketingRecipient(["person@example.com"], changed.env, changed.ctx), "fail closed for invalid production acceptance configuration");
assert.throws(() => assertStagingMarketingRecipient(["stranger@example.com"], prodEnv, prodCtx));
assert.throws(() => assertStagingMarketingRecipient(["person@example.com","person@example.com"], prodEnv, prodCtx));
assert.throws(() => assertStagingMarketingRecipient(["person@example.com"], prodEnv));

const pilotConfig = {
  NODE_ENV: "production", APP_ENV: "production", MARKETING_SENDS_ENABLED: "production-pilot",
  MARKETING_PILOT_WORKSPACE_ID: "workspace-pilot",
  MARKETING_PILOT_MAILBOX_ID: "mailbox-pilot",
  MARKETING_PILOT_EXPIRES_AT: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  MARKETING_PILOT_CONTACTS_JSON: JSON.stringify([
    {contactId:"contact-pilot-1",email:"Pilot1@Example.com"},
    {contactId:"contact-pilot-2",email:"pilot2@example.com"},
  ]),
};
const approvedPilot = readProductionPilotConfig(pilotConfig);
assert.equal(approvedPilot.recipients.length, 2);
assert.equal(approvedPilot.recipients[0]?.email, "pilot1@example.com");
assert.equal(marketingQueueProbeRecipient(pilotConfig), "pilot1@example.com");
assert.equal(marketingQueueProbeRecipient(prodEnv), "person@example.com");
const pilotCtx = {workspace:"workspace-pilot",mailbox:"mailbox-pilot",phase:"send" as const,contactId:"contact-pilot-1"};
assertStagingMarketingRecipient(["PILOT1@example.com"], pilotConfig, pilotCtx);
assertStagingMarketingRecipient(["pilot2@example.com"], pilotConfig, {...pilotCtx,contactId:"contact-pilot-2"});
assertStagingMarketingRecipient(["pilot1@example.com"], pilotConfig, {...pilotCtx,phase:"queue",contactId:undefined});
for (const params of [
  {recipients:["pilot1@example.com"],ctx:{...pilotCtx,contactId:"contact-pilot-2"}},
  {recipients:["pilot2@example.com"],ctx:pilotCtx},
  {recipients:["stranger@example.com"],ctx:pilotCtx},
  {recipients:["pilot1@example.com","pilot2@example.com"],ctx:pilotCtx},
  {recipients:["pilot1@example.com"],ctx:{...pilotCtx,workspace:"other"}},
  {recipients:["pilot1@example.com"],ctx:{...pilotCtx,mailbox:"other"}},
  {recipients:["pilot1@example.com"],ctx:{...pilotCtx,phase:undefined}},
  {recipients:["pilot1@example.com"],ctx:{...pilotCtx,contactId:undefined}},
]) assert.throws(() => assertStagingMarketingRecipient(params.recipients,pilotConfig,params.ctx),"block non-pilot sends");
for (const change of [
  {MARKETING_SENDS_ENABLED:"disabled"},
  {NODE_ENV:"test"},
  {APP_ENV:"staging"},
  {MARKETING_PILOT_WORKSPACE_ID:""},
  {MARKETING_PILOT_MAILBOX_ID:""},
  {MARKETING_PILOT_EXPIRES_AT:new Date(Date.now() - 1000).toISOString()},
  {MARKETING_PILOT_EXPIRES_AT:new Date(Date.now() + 8 * 24 * 60 * 60 * 1000).toISOString()},
  {MARKETING_PILOT_CONTACTS_JSON:"[]"},
  {MARKETING_PILOT_CONTACTS_JSON:"not JSON"},
  {MARKETING_PILOT_CONTACTS_JSON:JSON.stringify(Array.from({length:6},(_,i)=>({contactId:"contact-item-"+i,email:"recipient"+i+"@example.com"})))},
  {MARKETING_PILOT_CONTACTS_JSON:JSON.stringify([{contactId:"contact-1-abc",email:"same@example.com"},{contactId:"contact-2-def",email:"same@example.com"}])},
  {MARKETING_PILOT_CONTACTS_JSON:JSON.stringify([{contactId:"contact-1-abc",email:"first@example.com"},{contactId:"contact-1-abc",email:"second@example.com"}])},
  {MARKETING_PILOT_CONTACTS_JSON:JSON.stringify([{contactId:"<script>bad",email:"pilot1@example.com"}])},
]) assert.throws(() => readProductionPilotConfig({...pilotConfig,...change}),"invalid pilot configuration must fail closed");
assert.throws(() => assertStagingMarketingRecipient(["pilot1@example.com"], pilotConfig),
  "missing provider context must fail closed");

assert.equal(safeTextLinks('<img src=x onerror=bad> https://example.com/a?x=1&y=2. javascript:alert(1)').filter(p => p.href).length, 1);
assert.equal(safeTextLinks("https://user:password@example.com").filter(p => p.href).length, 0);
for (const body of ["Stop", "Please remove me from your list.", "unsubscribe", "Do not contact me", "STOP MESSAGING ME"]) assert(isStop({ body }), body);
for (const body of ["Please stop by tomorrow.", "We use the word unsubscribe in our footer", "> Stop", "Thanks\nOn Monday Alice wrote:\nStop", "Can we stop discussing this and book a call?"]) assert(!isStop({ body }), body);
console.log("ok - opaque tokens, staging hold, MIME headers/footer, XSS, explicit STOP classification");

const { prospectMarketingQualityIssues } = await import("../shared/prospectMarketingQuality");
assert.deepEqual(prospectMarketingQualityIssues("שלום", "שלום, אפשר לדבר?"), []);
assert.deepEqual(prospectMarketingQualityIssues("Una idea", "Hola. ¿Te interesa una demo?"), []);
assert(prospectMarketingQualityIssues("Re: Demo", "As we discussed, happy to").length >= 2);
assert(prospectMarketingQualityIssues("Hi", "Want a demo? Can we call?").length > 0);
assert.deepEqual(prospectMarketingQualityIssues("Idea", "See https://example.com/?a=1&b=2. Would a demo help?"), []);

// Exercise the actual Gmail send/reply code with fetch replaced by a fake provider.
const { gmailEmailProvider } = await import("../server/emailChannel/gmailProvider");
const originalFetch = globalThis.fetch;
let providerCalls = 0;
try {
  globalThis.fetch = (async (url, init) => {
    assert(String(url).endsWith("/users/me/messages/send"));
    providerCalls++;
    const request = JSON.parse(String(init?.body));
    const mime = Buffer.from(request.raw, "base64url").toString("utf8");
    for (const expected of ["text/plain", "text/html", "List-Unsubscribe-Post: List-Unsubscribe=One-Click", "123 Example Road"]) assert(mime.includes(expected));
    return new Response(JSON.stringify({ id: "fake-message", threadId: "fake-thread" }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const params = { accessToken: "fake-token-not-a-credential", from: "sender@example.com", textBody: bodies.text, htmlBody: bodies.html, payload: { mailboxId: "fake-mailbox", to: ["person@example.com"], subject: "Hello", marketingUnsubscribeUrl: `https://mail.example.com/api/marketing/unsubscribe/${token}` } };
  assert((await gmailEmailProvider.sendNewEmail(params)).success);
  assert((await gmailEmailProvider.replyToThread({ ...params, threadId: "fake-thread" })).success);
  assert.equal(providerCalls, 2);
  globalThis.fetch = (async () => { throw new Error("network fixture"); }) as typeof fetch;
  await assert.rejects(gmailEmailProvider.sendNewEmail(params), /ambiguous_provider_delivery/);
} finally { globalThis.fetch = originalFetch; }

assert.equal(safeTextLinks("See https://example.com/path_(balanced)").find(p => p.href)?.href, "https://example.com/path_(balanced)");
assert.equal(safeTextLinks("https://example.com/path").find(p => p.href)?.href, "https://example.com/path");

const { prospectEmailUnsubscribeScope } = await import("../shared/prospectEmailSuppression");
assert.equal(prospectEmailUnsubscribeScope("Stop emailing me"), "email");
assert.equal(prospectEmailUnsubscribeScope("STOP\n\nOn Monday wrote:\nold mail"), "all");

assert.equal(safeTextLinks("See https://example.com!", true).find(p => p.href)?.href, "https://example.com");

assert.equal(prospectEmailUnsubscribeScope("Please stop contacting me"), "all");
assert.equal(prospectEmailUnsubscribeScope("Stop messaging me"), "all");

assert.deepEqual(inboundStopIdentity("12025550123", "malformed legacy email"), {phone:"+12025550123",email:undefined});
assert.deepEqual(inboundStopIdentity("+12025550123", " Person@Example.com "), {phone:"+12025550123",email:"person@example.com"});

for (const request of ["Please unsubscribe me from future emails", "STOP please", "Hi, please remove me from your list. Thanks!", "Not interested. Could you please unsubscribe me?"]) assert(isStop({body:request}),request);
for (const prose of ["Stop by tomorrow", "The unsubscribe link is broken", "I do not want to unsubscribe", "Please do not unsubscribe me"]) assert(!isStop({body:prose}),prose);
assert.equal(prospectEmailUnsubscribeScope("STOP please"),"all");

for (const subject of ["Unsubscribe", "Re: Unsubscribe", "STOP", "Please remove me from your list"]) {
  assert(isStop({subject,body:"Sent from my iPhone",fromEmail:"person@example.com"}),subject);
}
assert.equal(prospectEmailUnsubscribeScope("Sent from my iPhone","STOP"),"all");
assert.equal(prospectEmailUnsubscribeScope("STOP","Unsubscribe"),"all");
assert(!isStop({subject:"Stop by tomorrow",body:"Sent from my iPhone"}));
assert(!isStop({subject:"Delivery failure",body:"Unsubscribe",fromEmail:"mailer-daemon@example.com"}));

const {isTransientOutreachFailure} = await import("../shared/prospectOutreachFailureScope");
assert(!isTransientOutreachFailure("ambiguous_provider_delivery: timeout; reconcile before retry"));

for (const request of ["Please stop sending me emails.","Stop sending emails to me", "Please stop sending me any more marketing emails.","Stop sending me messages!"]) {
 assert(isStop({body:request}),request);
 assert(isStop({subject:request,body:"Sent from my iPhone"}),request);
}
assert.equal(prospectEmailUnsubscribeScope("Please stop sending me emails."),"email");
assert.equal(prospectEmailUnsubscribeScope("Stop sending me messages!"),"all");
for(const body of ["Please stop sending me code snippets.","Please do not stop sending me emails.","> Please stop sending me emails."]) assert(!isStop({body}),body);

for(const body of ["Stop texting me", "Stop sending me texts", "Please stop sending me any more promotional messages.", "Stop sending me marketing texts."]) {
 assert(isStop({body}),body);
 assert.equal(prospectEmailUnsubscribeScope(body),"all",body);
}
assert.equal(prospectEmailUnsubscribeScope("Stop sending me marketing emails."),"email");

const optOutExamples: Array<[string,"all"|"email"]> = [
 ["Stop sending me text messages","all"],["Please stop sending me SMS messages.","all"],
 ["Please stop sending me any more promotional text messages.","all"],
 ["Stop sending me email messages.","email"],["Stop receiving marketing emails.","email"],
 ["Please do not email me again.","email"],["Don't send me any more emails.","email"],
 ["Do not text me again.","all"],["Never message me again.","all"],
 ["I would like to unsubscribe from your mailing list.","email"],
 ["Take me off your email list please.","email"],["No more text messages please.","all"],
 ["No more emails please.","email"],["Stop everything.","all"],
];
for(const [body,scope] of optOutExamples) {
 assert(isStop({body}),body);assert.equal(prospectEmailUnsubscribeScope(body),scope,body);
 assert(isStop({subject:body,body:"Sent from my iPhone"}),body);
}
for(const body of ["Please do not unsubscribe me.","Don't stop sending me emails.","I don't want to unsubscribe.","The text messages feature has a stop button.","Stop sending me code samples.","> Stop sending me text messages","Thanks\nOn Monday Alice wrote:\nStop sending me text messages"]) assert(!isStop({body}),body);

for(const [body,scope] of [["Please stop sending me these text messages.","all"],["Stop sending me mail.","email"],["Please opt me out of your emails.","email"],["I'd like to unsubscribe.","email"],["Stop sending me WhatsApp messages.","all"]] as const) {assert(isStop({body}),body);assert.equal(prospectEmailUnsubscribeScope(body),scope,body);}
