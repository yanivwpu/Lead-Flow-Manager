# Controlled communications QA • 16 December 2026

**Blocked before reservation. No deployment.** Conditional approval is recorded. Neither existing full application has a confirmed window, a verified restore and a rehearsable return to its prior state. There is no deployed communications SHA or verified customer test link. No additional service, production change, credential change or live account action was made.

## Coordination record

| Owner and target | Read-only evidence | Release condition |
|---|---|---|
| RGE • WhachatCRM RGE QA / qa / WhachatCRM | Successful deployment from `codex/rge-qa-customer-rapport` at `088cc3c690121bd12231a2c6762439f32e8ee0bb`. Zero PostgreSQL backups returned. | RGE must release a window and confirm no pending callbacks or active testers. Require a recoverable private backup, demonstrated restore and verified return to this SHA. |
| Marketing and Gmail • Marketing Phase 1 QA / staging | Service summary says FAILED. The last history entry for `qa/google-oauth-502-attachments` at `2ba216e6f5a071c3ba60c1d6a2412de5b79eb699` is REMOVED. One PostgreSQL backup from Dec 12 12:01 UTC, expiring Jan 11 2027. It predates the latest Gmail QA work. | Both owners must release the slot and confirm whether data changed since the snapshot. Require a current verified restore and agree on how to restore the removed application state, triggers and callback ownership. A removed revision is not a proven healthy rollback target. |

Open work, GitHub handoff records and Railway deployment and agent-task histories were checked. No positive release from the active owners was found. No direct task messaging channel for those owners was available. Owner coordination remains open. No reservation was made. An empty agent-task list does not establish inactivity. The public edge, callback queues, resolved DB bindings and restore capability have not been independently verified. No restore was attempted against a shared database.

**Handoff requested from each owner before reservation.** Record the chosen service, UTC start and end, tester, callback and worker drain status, latest private backup reference, disposable restore result, previous revision and stop/start authority. Keep private recovery evidence outside GitHub. Follow the [on-demand procedure](../railway-qa-on-demand.md). Verify schema, receipt indexes, fixture counts and tenant separation on the restore. Record domain, source, trigger, build/start settings and health. Require the ability to restore those settings and revision or previous off-state without rolling back unrelated work. Abort if the owner, target or SHA changes.

## Revision and controls

- [Communications candidate db4943096d190044393d02bfc8e800c856ec065d](https://github.com/yanivwpu/Lead-Flow-Manager/commit/db4943096d190044393d02bfc8e800c856ec065d) remains the remote tip of `qa/communications-acceptance`. Main remains `0c48b273`. Earlier [build, 788 release checks and recovery evidence](widget-recovery.md) still apply to this revision. This pass focused on deployment gates and failed-test triage.
- [#520](https://github.com/yanivwpu/Lead-Flow-Manager/pull/520) at `ae745cda` explicitly prohibits deployment. It includes separate changes to AI costs and Website Chat accounting. Do not substitute it, change the current billing policy or assume that #518 and #519 are in the communications candidate. Resolve policy parity with the owning tasks before integration.
- Maintain the existing widget/IP/visitor, media, poll, AI generation, eligibility, quota, conversation, worker and retry controls. No paid model calls. Preserve production encryption write and direct Instagram Login holds. Reader-only mode can block fresh OAuth credential storage. Verify an isolated QA-only storage path and rollback before Messenger. Never change production to unblock QA.
- When all gates clear, confirm the pinned SHA on Railway and from the running build before testing. Confirm QA-only DB, Turnstile, test mail, cookie/session settings and isolated provider callbacks. Hold unrelated scheduled sends. Check tenant A and B baselines. Stop and restore the agreed state on drift, cross-tenant data, wrong recipient, lost drafts, duplicate delivery, unexpected spend or provider traffic. Verify health and callback ownership with the owner after return.

## Manual acceptance card • inactive until verified

Proposed **RGE window only**. These addresses currently belong to RGE. Do not sign in, install a widget or change callback configuration now. If the other owner releases a slot instead, regenerate and verify all URLs against that host.

| Destination | Proposed address |
|---|---|
| Sign up | https://whachatcrm-qa.up.railway.app/auth |
| Website Chat | https://whachatcrm-qa.up.railway.app/app/widget |
| Messenger connection | https://whachatcrm-qa.up.railway.app/app/settings?section=channels |
| Unified Inbox | https://whachatcrm-qa.up.railway.app/app/inbox |
| Facebook OAuth return | https://whachatcrm-qa.up.railway.app/api/integrations/facebook/callback |
| Isolated signed events | https://whachatcrm-qa.up.railway.app/api/webhook/meta |

The separate [Facebook picker health endpoint](https://facebook-page-picker-qa-qa.up.railway.app/health) belongs to `15e841d0`. Railway reports SUCCESS. Two checks stopped at a proxy CONNECT 403 before reaching the application. It cannot prove CRM delivery. No customer accounts, merchant site or consenting sender have yet been authorized.

### Shared setup

1. After the operator verifies the deployed SHA and publishes the active links, use two authorized disposable workspaces A and B in separate profiles. Complete ordinary signup, email verification and first login. Confirm an empty Inbox.
2. Use non-app-role customers. A Facebook customer needs the appropriate control over the disposable Page without a developer, administrator or tester role on the Meta app. Use only an explicitly consenting sender. Never use the 360 customer Page.
3. Repeat core flows in English, Spanish and Hebrew RTL. Keep UTC, SHA, locale, device, result and redacted evidence reference in the [acceptance sheet](acceptance.csv). Never include cookies, codes, access tokens or message content in logs.

### Website Chat

1. In A open Website Chat, allow only the approved unrelated HTTPS shop origin, enable, save and reload. Copy the generated snippet to that shop. Record the actual test URL privately. Verify an unlisted origin cannot send.
2. Open the shop on normal and private Chrome, Firefox, Safari, Android Chrome and iPhone Safari. Send one unique synthetic phrase. Expect one Inbox entry. With third-party storage blocked, keep the original tab open. If embedded storage still works, record that result separately.
3. Where recovery appears, block one popup, verify the draft and zero sends, then permit the popup and explicitly open and send. Exercise a double click. Confirm one persisted entry and one conversation. Verify the address contains no draft or visitor key. When all storage is denied, the draft must remain visible while the original page stays open.
4. Reply from A and reload the hosted tab. Verify receipt and absence in B and a fresh browser profile. Repeat with an image caption and controlled offline retry. Have the operator compare usage with the existing policy and verify no double charge. Simulate 429 and lost acknowledgments only through controlled fixtures.
5. Disable A's disposable widget. Check B still works. Re-enable A and verify only authorized history returns.

### Facebook Messenger

1. Operator verifies isolated app credentials, exact redirect and webhook host, signed subscription, provider access and QA-only token storage. Never repoint the production Meta callback. Verify the available Page and messaging grants with Meta. No grants were independently verified in this pass.
2. In A choose Facebook Messenger, cancel once and retry. Decline the business permission once where supported. Verify actionable recovery and re-request access. Confirm actual grants for `pages_show_list`, `pages_manage_metadata`, `pages_messaging` and `business_management` for the business-owned discovery path. Check scoped Page access and assigned tasks. A renewed permission does not prove that this customer granted it.
3. Select only the test Page. Confirm the expected app and messaging subscription by readback. In B verify the connected Page cannot be claimed or viewed. Confirm denied or cancelled authorization created no connection.
4. Have the consenting sender initiate a DM. Check one signed event and one A thread. Reply within the messaging window. Verify receipt on the sender device. Test duplicate event handling with a synthetic event only. Verify B sees neither message.
5. Revoke QA access for the disposable asset only. Expect a reconnect prompt and no uncontrolled retry. Reauthorize the same Page and confirm one new inbound and reply. Disconnect A, verify local credential invalidation and expected subscription cleanup, then verify B remains unchanged. Stop on any shared-provider risk.

No channel earns public readiness until these external steps pass.

## Failure disposition

[All 76 entries with file, line, evidence and next check](qa-failure-register.csv). The line numbers refer to the [candidate tests](https://github.com/yanivwpu/Lead-Flow-Manager/tree/db4943096d190044393d02bfc8e800c856ec065d/tests). Counts represent failed runner entries, not independent bugs. The paired 65-file runs on `368a6dc8` and `db494309` each returned 91 passes and 76 failures in 167 tests. The runner reported 75 leaf locations and one failed parent for three consent subtests. Each row gets one priority. Priority indicates what to investigate or hold, not proof of a customer incident.

| Priority | Entries | Decision |
|---|---:|---|
| P0 | 9 | Hold affected flows pending time-zone controls, isolated credentials, routing and session isolation evidence. |
| P1 | 36 | Investigate functional omissions, guard behavior and policy or security assertions with the responsible owners. |
| P2 | 31 | Refresh UI, copy, layout and fixture assertions after confirming intent. Avoid weakening gates to satisfy snapshots. |

### Reproduction evidence

**Inventory freshness and worker scheduling, 55–69.** Replayed the eight failing Shopify catalog files in disposable local PostgreSQL with the same code and bounded concurrency. Outbound network was restricted to test fixtures. No hosted database was touched.

| PostgreSQL session default | Application TZ | Passed / 37 |
|---|---|---:|
| America/New_York | UTC | 22 |
| America/New_York | America/New_York | 22 |
| UTC | UTC | 37 |
| UTC | America/New_York | 37 |

A fixture verified 20 minutes earlier appeared available despite a 15-minute freshness window. The AI test also retained a stale item. Review `migrations/0107_shared_commerce_catalog.sql:75`, `shared/schema.ts` and `server/salesCatalog/commerceStore.ts:62–103`. The column is a timestamp without time zone and SQL compares it to NOW(). The matrix demonstrates environment sensitivity. It does not establish the QA or production session settings. Check effective session time zone and round-trip fixed instants through the actual driver. Add regression cases around timezone offsets and DST before considering a separately reviewed fix. Do not relax freshness or provider throttles.

**Consent, 12–14 and 76.** The PGlite pilot file passed all eight runner items with TZ=UTC. With TZ=America/New_York, three grant setups returned ignored and their parent failed. The STOP scenario failed before testing revocation. Inspect how the synthetic installation timestamp and consent fingerprint are serialized at `tests/ecommerce-consent-capture-pilot.test.ts:19–26,65` and checked at `server/ecommerce/checkoutRecoveryInboundConsentCapture.ts:103–111`. Isolate the timestamp binding before concluding a cause. No evidence of unsolicited sending or broken STOP enforcement was obtained.

**Access and delivery, 9, 11, 19, 22, 23, 49 and 75.** The legacy offer lookup assertion misses the new user-scoped catalog adapter. The sales account-switch test never reached its HTTP server. WhatsApp routing initially hit incomplete synthetic configuration and an unknown delivery outcome. Both paired reruns then failed before dispatch because the fixed mock phone ID was already claimed. Preserve the unique constraint, tenant scope and unknown-delivery fence. Use distinct fixtures and verify both routing and negative cases. The dedicated Inbox DB and isolated writer tests passed previously with the correct setup. No live credential update is justified.

**RGE and CRM.** Two non-Sheets rental probes returned an exclusion for a USD budget with no period. In the single-family fixture, specifying month in scratch memory made the full test pass. Inspect `shared/inventory/inventoryMatchScoring.ts:402–410` and `shared/inventory/sheetsMatchPrice.ts:94–106`. Ask for missing units or apply a documented, unambiguous source rule. Do not silently compare monthly and annual amounts. Separately, the two Calendly failures both logged `event_selection_required`. The legacy email approval fixture returned `outreach_needed` from the actual eligibility helper. Preserve the event and outreach gates.

**Separate browser checks.** The optional browser run finished with 35 passes and four timeouts after the system Chromium retry. Profile settings, integrations, team/billing/support and provider imports timed out on both revisions. These are outside the 76. Keep localized customer actions open for real browser verification.

### Recheck method

Use disposable, loopback-only credentials. With the repository's pinned dependencies and a dedicated local `whachat_catalog_test` database, run the eight `shopify-catalog*.test.ts` files in the register using `node_modules/.bin/tsx --test --test-concurrency=3`. Repeat for each application TZ and fresh database session default in the matrix. Run `tests/ecommerce-consent-capture-pilot.test.ts` independently under both application time zones. Never apply timezone or schema changes to shared systems to reproduce this result. The original [65-file manifest](widget-baseline-files.txt) includes SQL and HTTP tests requiring their own disposable prerequisites.
