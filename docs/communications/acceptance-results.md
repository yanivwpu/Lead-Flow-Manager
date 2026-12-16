# Controlled QA handoff • 16 December 2026

**Updated candidate** — see [Website Chat recovery and deployment gates](widget-recovery.md) for the replacement revision and browser evidence. The following results describe the earlier revision.

**Release hold.** Synthetic acceptance only. The combined [review branch](https://github.com/yanivwpu/Lead-Flow-Manager/tree/qa/communications-acceptance) is not deployed. Production main remained at `0c48b273`. No services, variables, credentials or customer connections were changed. No real messages or verification emails were sent.

## Decision on candidate 368a6dc8

The [tested commit](https://github.com/yanivwpu/Lead-Flow-Manager/commit/368a6dc84d4e3374065a568e9b0bda2e5134199d) has exactly the tree of [#516](https://github.com/yanivwpu/Lead-Flow-Manager/pull/516) at `0bc6b226` plus [#503](https://github.com/yanivwpu/Lead-Flow-Manager/pull/503) at `ada9fced`. #516 depends on #515. The combined tree includes #480 and #504 through #513. The build and clean TypeScript check passed. [102 test files](controlled-regression-files.txt) passed 584 tests with zero failures and zero skips. Chromium and provider rehearsals are separate from those totals.

| Priority | Gate | Disposition |
|---|---|---|
| P0 | Website Chat on an unrelated merchant domain | **Blocked under third-party IndexedDB denial.** The frame opens and retains the draft in the current tab. It makes no inbound POST. Do not count this as delivery or assume the draft survives reload. |
| P0 | Messenger | Simulated lifecycle passed. External non-role authorization, provider events, remote receipt and revocation still require controlled assets. |
| P0 | Hosted CRM and external signup | No deployment approved. Confirm Turnstile, mail delivery and isolated callbacks before customer testing. |
| P0 | #503 | Signed HTTP acceptance passed locally. Provider and proxy checks remain before independent release. |
| P0 | #504 | Reader compatibility rehearsed. Writes held. Connecting or refreshing credentials may fail in reader-only mode. Isolated QA requires a separate test-only writer and synthetic keys. |
| P1 | Gmail and Marketing | Keep #502 out of the candidate. Resolve its one assertion conflict when authorized and rerun against the then-current main. |

### Website Chat diagnostic and next engineering decision

Two different origins on the same registrable site, `https://crm.example.test` and `https://merchant.example.test`, completed setup, copy, visitor send and agent reply. The harness forwarded the CRM HTTPS origin to a local app and served the copied snippet on the merchant page. It denied localStorage and sessionStorage inside the frame. IndexedDB was available. The different-site test at `https://merchant.example.org` failed to send in this Chromium environment because IndexedDB was denied. The browser check confirmed the unsent text remained in the composer. These reserved domains are fixtures, never customer links.

`client/src/pages/WidgetFrame.tsx` waits for `saveWebchatPending` in `client/src/lib/webchatOutbox.ts` before sending. This prevents silent loss and untracked retries. Preserve that requirement. Before broad release, review a first-party hosted chat recovery path that keeps the visitor's text available, requires an explicit user action, validates tenant and website identity, and avoids copy in URLs. Verify continuity and deduplication before permitting retries. Test Chrome, Safari, Firefox and private browsing on unrelated registrable domains, including denied or exhausted storage. Report blocked storage distinctly from a service outage. Never tell visitors to disable browser protections.

## Owner checklist

### Existing Facebook discovery service

1. Use [the QA health URL](https://facebook-page-picker-qa-qa.up.railway.app/health). Expect HTTP 200 with `qa-picker`. Stop on any other result. Railway shows SUCCESS and the managed domain. The audit computer's proxy denied CONNECT twice, so current reachability is unverified.
2. After authorizing a disposable Page and non-app-role customer, open [the picker](https://facebook-page-picker-qa-qa.up.railway.app/) in a private window. Use the existing QA access key from the secure store. Do not share the key, browser URL after login or screenshots of unrelated Pages. The registered return path must be https://facebook-page-picker-qa-qa.up.railway.app/api/integrations/facebook/callback.
3. Select **Authorize with Facebook**, sign in as the test customer, decline once and retry with **Re-request declined permissions**. Grant only intended test assets. Verify the token shows business_management present, the permission endpoint reports granted, pagination finishes and the assigned test Page appears. Record only yes/no and sanitized error categories. Ignore the hardcoded 360 indicator. No 360 customer interaction is authorized.
4. This tool ends at discovery. It cannot connect a CRM workspace or test Messenger replies. A successful result does not resolve the historical 360 grant.

### Full CRM acceptance after a separately approved QA deployment

There is no hosted full-candidate URL today. The existing RGE QA host serves a different branch. The Marketing QA service was assigned to `qa/google-oauth-502-attachments` and its latest deployment showed FAILED. Do not use either as evidence for this candidate. Leave those assignments intact until their owners release a slot. Reserve one isolated app and database, verify restore evidence, record prior revision and credential reference names, ensure no real destinations or live queues, and confirm callbacks and Turnstile for the selected host. Use a separate merchant HTTPS origin. Never repoint production webhook subscriptions.

The following links are **proposed for a future reserved RGE QA window only**. They are inactive for this release. Do not sign in or change anything there before the candidate SHA is verified. The owner must authorize the window and deployment first. If another host is chosen, reissue the links before testing.

| Destination | Proposed URL |
|---|---|
| Customer signup | `https://whachatcrm-qa.up.railway.app/auth` |
| Widget setup | `https://whachatcrm-qa.up.railway.app/app/widget` |
| Channels | `https://whachatcrm-qa.up.railway.app/app/settings?section=channels` |
| Unified Inbox | `https://whachatcrm-qa.up.railway.app/app/inbox` |
| Facebook OAuth return | `https://whachatcrm-qa.up.railway.app/api/integrations/facebook/callback` |
| Signed event endpoint | `https://whachatcrm-qa.up.railway.app/api/webhook/meta` |

1. **Signup** — use a new ordinary customer account, complete the email link and confirm an empty Inbox. Keep a second unrelated workspace open in another browser profile.
2. **Website Chat** — enter the exact test shop HTTPS origin, switch on the widget, reload, copy the JavaScript snippet and paste it before the shop's closing body tag. Use an independent visitor browser. Send a unique test phrase, confirm one thread, reply in Inbox and verify receipt. Reload the visitor tab and check continuity when storage is available. Disable, verify the launcher disappears and the other workspace still works. Re-enable, retest and remove only the test installation.
3. **Messenger** — connect Facebook in Channels with the authorized profile. Select the disposable Page. Verify the subscribed app ID and messages field, then have a consenting sender initiate a DM. Check one thread, send a reply inside the messaging window and confirm receipt in Messenger. Try claiming the same Page in the other workspace and expect a refusal. Revoke only the test grant, verify the reconnect prompt, renew and verify the original thread. Disconnect the test Page and check the unrelated workspace again.
4. Repeat critical actions in English, Spanish and Hebrew. Log the revision, UTC, language and restricted evidence reference in [the blank acceptance sheet](acceptance.csv). Stop on wrong recipients, real traffic, missing events, cross-workspace visibility or exposed secrets.

## Technical evidence

### Website Chat

- Used local PostgreSQL, Express application routes and the production-mode client bundle. The isolated browser signup form failed closed without VITE_TURNSTILE_SITE_KEY. Synthetic signup via API returned 201 and the emailed verification link captured by the fake mail provider returned 200 in Chromium. Confirm real Turnstile and actual email delivery separately.
- Real local browser logins and independent visitor contexts exchanged messages and replies in English desktop, Spanish mobile and Hebrew RTL mobile. Reload preserved the reply in those loopback contexts. Disabling the widget changed public settings from 200 to 404 and re-enabling restored 200. A separate workspace stayed at 200.
- The HTTPS merchant rehearsal exposed three defects hidden by the earlier intercepted test. An immediate save could read an unset React updater result. The public settings response lacked merchant CORS. Shopify startup and cookie consent could throw when a third-party iframe denied storage. The frame now renders independently of those providers. The new browser check exercises the actual copied snippet. The browser harness routes CRM requests to loopback and blocks unrelated networking. No external merchant site was used.

### Facebook Messenger

- Tested the standalone picker code at `15e841d0` with external networking blocked. Chromium verified bad-key rejection, authorization, cancellation, consumed-state replay, re-request and two mock Graph batches with a terminal page. Synthetic discovery showed the expected grant. No real grant was inspected.
- The CRM test exercised authenticated HTTP authorization, denial reporting, token exchange, sanitized Page list, Page selection, app subscription readback and reauthorization with a synthetic Graph provider. A second workspace received 409 on the same Page. Replay failed with 404 or 410. Unsigned and wrongly signed callbacks returned 403. The original and duplicate valid deliveries returned 200 and the duplicate was ignored. The agent browser replied to the expected mock recipient once. Disconnect stopped routing. Reconnection and a second message used the original thread. This test did not simulate actual Meta expiry timing or establish remote delivery.
- Direct Instagram status returned disabled and start returned 404 in the local candidate. Production settings were untouched. The production credential writer was never enabled. Only isolated synthetic writer processes used the opt-in.

### Credential compatibility

Separate processes used the #504 reader module and the candidate writer against a disposable local schema. Verified plaintext, legacy Twilio AES-GCM, v2 integration and owner-bound Page credentials. The reader refused writes, rejected tampering and owner substitution, and retained the same stored values. A local table snapshot was restored and read again in a fresh process. This rehearses application compatibility. A restricted production-format backup restore, pinned rollback image, confirmed key precedence across replicas and approved maintenance window remain required under the [rollback plan](credential-response.md).

### Production timestamp check

Read only the Neon WhachatCRM production branch catalog, settings and two synthetic timestamps. Both public.inventory_sources.last_sync_at and public.inventory_listings.synced_at are **timestamp with time zone**. The session reported GMT, zero applicable timezone overrides were found in pg_db_role_setting, and summer and winter literals retained +00. The local America/New_York discrepancy remains reproducible in the earlier isolated run. The Drizzle fields use plain timestamp mappings. The production inspection does not prove that every worker has identical connection options. Check the application session before changing mappings. No migration or production data query was performed.

### Independent delivery release

[#503](https://github.com/yanivwpu/Lead-Flow-Manager/pull/503) at `ada9fced` passed all ten GitHub workflows and 11 focused local tests. The new signed HTTP test reproduced a 503 for a persisted outbound SID before the fix. A dedicated lookup now checks direction, channel and both workspace bindings, requiring one match. Missing and invalid signatures and mismatched signed query strings were refused. Missing and ambiguous rows returned 503. Valid callbacks returned 204 and old or repeated receipts could not regress status. The SMS failure and WhatsApp delivery/read cases remained separate.

Release gate remains open. Verify the registered HTTPS callback through the actual proxy with an authorized Twilio test sender, including exact URL/query handling, signed callbacks, SMS and WhatsApp, retry after an early receipt, final delivery and disconnect. Never buy a number or send paid traffic without approval.

### Branch coordination

Main includes the Gmail Prospect AI release guidance. The Marketing/Gmail QA branch #494 merged cleanly in simulation. #502 at `358e1abd` conflicted in tests/gmail-bootstrap-phase1.test.ts only. A temporary merge retaining the localized imports, explicit translation keys and English resource assertions passed 25 Gmail checks. The final candidate rehearsal passed all 26 checks including Marketing compliance. Resolve using both integrationSettings.gmailAutoSync and integrationSettings.recentImported key assertions plus the English resource and gmailRecovery.importing checks. Neither branch was changed or silently included. Rehearse again if either lands. Preserve the #503 and #480 order and the parent chain in the [release report](release-readiness.md). Do not merge the combined QA branch into main.
