# Website Chat recovery • controlled QA decision

**Deployment decision** — [coordination, restore gates, manual acceptance and failure register](qa-window.md).

**Hold deployment.** The cross-site storage failure reproduced in [the previous rehearsal](acceptance-results.md) now has a working recovery path in isolated Chromium. No external customer acceptance or public readiness claim. No QA reservation, Railway change, new service, production change, customer traffic or credential change.

## Revision for approval

- [Combined candidate db4943096d190044393d02bfc8e800c856ec065d](https://github.com/yanivwpu/Lead-Flow-Manager/commit/db4943096d190044393d02bfc8e800c856ec065d) on `qa/communications-acceptance`, verified against the remote. Tree `5522995e79fa1a0ca962b59bc91ec52f50cad2d2` matches the computed merge of [#517](https://github.com/yanivwpu/Lead-Flow-Manager/pull/517) at `f4384bc5` and [#503](https://github.com/yanivwpu/Lead-Flow-Manager/pull/503) at `ada9fced`. #517 follows #516. #503 retains its separate callback acceptance gate.
- Main `0c48b273` is an ancestor. Marketing #494 at `ff1a5e63` merges cleanly in simulation. Gmail #502 at `b741b97d` conflicts in `tests/gmail-bootstrap-phase1.test.ts`. Keep both out of this candidate. Preserve both sets of scope assertions during a future integration and rerun checks.
- The release build passed at `e4fc6186`. Only four test files changed between that build and the final candidate. TypeScript passed with zero diagnostics on the final revision. Localization passed with 2,992 tracked legacy findings. The [140-file release regression](widget-recovery-files.txt) passed **788/788**, with zero skips or cancellations. The first run had five failures. Updated assertions follow the guarded usage charge, projected contact identity, translated AI warning and the exact marketing origin exception while continuing to check the merchant script origin.

All five [PR checks](https://github.com/yanivwpu/Lead-Flow-Manager/pull/517/checks) passed at `f4384bc5` including Inbox team security, Inbox release preparation, Localization foundation, Marketing Phase 1 validation and Shopify onboarding validation. The broader repository run is reported separately below.

## What happens to the draft

1. The embedded composer tries its existing durable outbox first. Only a fresh draft that fails local persistence before sending can offer recovery. The draft and optional file stay in frame memory. A visitor explicitly chooses **Open chat in a new tab and send**. No automatic popups or background transfer to the merchant page.
2. The hosted page uses the widget's own origin. Only the public widget identifier, locale and recovery marker appear in its address. The two windows check origin and window identity. A single message port carries the acknowledgment. The receiver validates widget, visitor, client message ID and merchant URL, detaches the opener, saves the tab's visitor session and waits for IndexedDB commit before acknowledging. A commit is not a delivery receipt.
3. The hosted widget uses the existing outbox, API and stable client ID. The frame stops polling after handoff. A blocked popup or unavailable first-party storage leaves the original draft available for retry. If both stores are inaccessible, **keep the original page open**. Closing or refreshing that page can lose an unsaved draft. Closing a recovered tab ends its session. Browser policies that sever the opener may prevent recovery.
4. No backend, migration, provider configuration, AI policy or quota changes from the prior candidate. Existing widget, IP, visitor, media and polling limits, tenant lookup, visitor checks, original page policy, conversation accounting, AI eligibility and generation guards remain in force. No additional workers or services. No production load or cost benchmark was run.

Review [the change](https://github.com/yanivwpu/Lead-Flow-Manager/pull/517/files) in `webchatRecovery.ts`, `WidgetFrame.tsx`, `WidgetChat.tsx`, `App.tsx` and `webchatWidgetLocale.ts`. Server controls include `server/webchatAccess.ts` and `server/channelService.ts`.

## Browser evidence

The built application ran against disposable local PostgreSQL and synthetic workspaces. Playwright routed the test HTTPS origins to loopback. The installed script came from the CRM copy button. These names are fixtures and do not resolve to a shared QA deployment.

| Scenario | Observed result |
|---|---|
| CRM at `https://crm.example.test` and same-site merchant at `https://merchant.example.test/fresh` | Enabled and reloaded settings, copied the embed, sent and replied through authenticated Inbox with embedded local/session storage blocked. |
| Unrelated `https://merchant.example.org/fresh`, ephemeral Linux Chromium 151 contexts, 1440 and 390 px with mobile touch emulation at 390 | Both native private storage behavior and injected IndexedDB denial reached recovery. Blocked first popup and rejected hosted storage produced zero sends and kept the draft. Double-click opened one usable tab and sent once. Inbox reply survived reload. Separate context opening the URL received no draft. |
| Mobile attachment probe, 360 px | Spanish and Hebrew RTL recovery buttons displayed. A simulated HTTP 429 retained the original image bytes and caption in the outbox. Real media provider delivery remains unverified. |
| Additional widget smoke | English 1280, Hebrew RTL 390 and Spanish 360 passed. |

Reproducible browser checks live in `tests/widget-install-browser.py` (disposable authenticated fixture only) and `tests/widget-browser.py`. Native denial without injection and the 429 attachment probe were additional local variants. **Coverage gaps** include branded Chrome, Firefox, Safari, actual Android and iOS devices and real merchant HTTPS hosting. Browser downloads returned HTTP 403. Chromium emulation cannot establish WebKit, Firefox or physical-device behavior.

## Deployment approval packet

**No free window confirmed.** Railway's deployment history showed RGE QA serving `codex/rge-qa-customer-rapport` at `088cc3c690121bd12231a2c6762439f32e8ee0bb` and the Marketing Phase 1 staging deployment for `qa/google-oauth-502-attachments` at `2ba216e6` removed. A removed deployment does not release the slot. No direct handoff from Marketing, Gmail or RGE was available. Do not change either service, reassign its branch or assume a tester is finished.

Proposed existing host **only after handoff and deployment verification**. These links currently point to another workload. Do not run tests there yet.

| Action | Proposed URL |
|---|---|
| Ordinary signup | https://whachatcrm-qa.up.railway.app/auth |
| Install and copy widget | https://whachatcrm-qa.up.railway.app/app/widget |
| Agent reply | https://whachatcrm-qa.up.railway.app/app/inbox |
| Channel settings | https://whachatcrm-qa.up.railway.app/app/settings?section=channels |
| Authenticated settings diagnostic | https://whachatcrm-qa.up.railway.app/api/widget-settings |

Use the script copied from the disposable workspace. Its public ID does not exist yet. The button generates `https://whachatcrm-qa.up.railway.app/chat/<widgetPublicId>?locale=en#recover` with the applicable locale. Typing or sharing this URL cannot transfer a draft. The unrelated merchant HTTPS page requires an authorized existing host. Do not invent a merchant URL or use a live shop.

### Operator gates in order

1. Obtain a written window, owner and return time from RGE, Marketing and Gmail. Check traffic, scheduled callbacks and handoff immediately before reserving. Record the actual project, environment, service, branch, running SHA, database identity, start/build commands, routing, trigger and rollback settings privately. Follow [on-demand QA](../railway-qa-on-demand.md).
2. Require a recoverable isolated backup and verified restore plan first. RGE had no listed backups at inspection. Confirm deployment removal and exact-revision recreation access. Stop if either is unavailable. No new paid resources or production data.
3. Require explicit authorization for the deployment and disposable workspaces. Recheck main, open PR heads, candidate SHA and the previous deployment. Confirm the existing QA DB satisfies the whole stack's schema including receipts, limits and outbox dependencies. Review any migration separately. Hold external sends, schedulers, real AI calls, provider callbacks and production secrets. Leave direct Instagram Login and new encryption writes disabled. Use QA-only email and Turnstile for ordinary signup.
4. Pin the reviewed revision for the agreed window. Verify Railway's resulting commit, HTTPS, QA-only database, auth, static widget assets and health before handing out the links. No client-side override to bypass origin checks. Record the disposable widget URL and merchant hosting URL privately.
5. Stop on wrong revision, tenant leakage, duplicate submission, lost draft, unexpected callback or rising errors. Restore the recorded service revision, source and triggers, confirm the original health and return ownership. Avoid clearing visitor data or reverting to code that cannot read outstanding drafts. Record final state and exceptions before releasing the slot.

### Manual acceptance after sign-off

1. Create ordinary QA accounts A and B in separate profiles. In A, allow the exact merchant HTTPS origin, enable Website Chat, reload settings and copy the script. Install on that test page alone. Confirm an unlisted domain is refused.
2. Open the shop in normal and private browsing in Chrome, Firefox and Safari. Repeat on iPhone Safari and Android Chrome. Try English, Spanish and Hebrew. Send a unique harmless phrase. If embedded storage works, expect one Inbox message directly.
3. With cross-site storage denied, check that the draft stays visible. Block the first popup. Expect no sends. Permit that popup and explicitly open and send. Double-click once as a separate case. Expect one thread entry, matching text and no draft or visitor ID in the address. With all storage denied, expect a recoverable original draft and no false confirmation.
4. Reply from A. Reload the hosted tab and confirm the reply. Check B has no thread and opening the URL in a fresh profile reveals no history. Repeat with a small synthetic image and caption. Exercise offline recovery, throttling and lost acknowledgment only with controlled faults. Confirm one persisted entry per client ID and no extra AI charge.
5. Disable A's disposable widget, verify denial and confirm B is unchanged. Record revision, UTC, browser version, mode, locale, viewport, result and redacted evidence. Keep Messenger, #503 and other provider acceptance separate per [prior checklist](acceptance-results.md). No live customer connections.

## Repository-wide follow-up and release risks

**The full repository is not green.** All 747 tracked test files under `tests/*.test.*` were exercised across the release and supplemental runs. The 595 additional TypeScript files initially reported 1,876 passes, 114 failures and 31 skips. The remaining files include TSX, JS and two Python configuration suites (10 Python tests passed). These are multiple runs with overlapping retries. Do not add their totals or count opt-in skips as passes.

- Local prerequisites mattered. The isolated PostgreSQL and storefront fixture pass reported 145/146. Generating the required staging schema and repeating the staging file passed 2/2. The dedicated local Inbox database passed 3/3. The inventory credential test passed 6/6 only with synthetic writes enabled in its disposable process. Retain the reader-only production hold. No paid model-backed acceptance was attempted.
- Repeated the [65 remaining failing files](widget-baseline-files.txt) on `368a6dc8` and `db494309` with matching isolated settings. Each produced 91 passes and 76 failures across 167 tests. All 75 individually reported failing test locations and names matched, including the failed parent grouping in the runner totals. No new failing test name was identified in this comparison. Matching failures do not establish identical causes or customer readiness.
- **P0** Keep external acceptance, isolated backup, owner handoff and deployment approval gates. WhatsApp adapter routing reached an incomplete synthetic setup and delivery-unknown result. Treat it as unresolved for a combined communications release. Keep Shopify consent and catalog workflows outside this QA exercise. No permission to activate external deliveries.
- **P1** Triage inherited Inbox contact actions, inventory, CRM, marketing, AI and other failures with their owners. Check test fixtures, timing, UI selectors and real regressions individually. The controlled fixture runs do not clear these defects. Native PostgreSQL and in-memory checkout tests have different fixture requirements as documented in the sales catalog workflow.
- **P2** Preserve the browser/version matrix and automate the native denial and attachment probes on the approved browser fleet.

The previous deployment checklist remains applicable to Messenger, independent callback acceptance, credential compatibility and rollback. The recovery change does not authorize any of those operations.
