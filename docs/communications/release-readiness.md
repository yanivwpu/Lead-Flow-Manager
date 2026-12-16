# WhachatCRM release decision • 16 December 2026

**Superseded for QA by [controlled acceptance results](acceptance-results.md).** The earlier workflow counts and SHAs below describe the pre-acceptance snapshot. #503 changed, #516 follows #515, and cross-site Website Chat remains blocked under storage denial.

**Hold production.** No public channel acceptance is on record. No release, provider authorization, customer action, credential change or added service occurred. The independent delivery change is the first code candidate. The remaining stack has strict dependencies. Merging to an auto-deploying branch is a release action requiring approval.

## Decision by change

The sequence below is the order after approval, subject to every row's gate. #514 is independent documentation and a local QA helper. It can be reviewed and merged separately after checks and authorization. No feature branch is unconditionally safe to deploy.

| Order | PR | Reviewed head | Current base | Disposition and gate |
|---|---|---|---|---|
| 1 | [#503](https://github.com/yanivwpu/Lead-Flow-Manager/pull/503) | fc6c413e | main | P0 independent code candidate. Require signed callback, sender isolation and delivery QA on canonical public URLs. |
| 2 | [#480](https://github.com/yanivwpu/Lead-Flow-Manager/pull/480) | 13b667d8 | main | P0 hold for external Page discovery, grant and Messenger acceptance. Recheck on updated main. |
| 3 | [#504](https://github.com/yanivwpu/Lead-Flow-Manager/pull/504) | e036ce07 | #480 | P0 reader candidate only after recovery rehearsal and maintenance approval. Hold new writes. |
| 4 | [#505](https://github.com/yanivwpu/Lead-Flow-Manager/pull/505) | 4d704901 | #504 | P1 localized availability. Verify healthy, revoked, pending approval and unavailable states in three languages. |
| 5 | [#506](https://github.com/yanivwpu/Lead-Flow-Manager/pull/506) | e162df75 | #505 | P0 provider lifecycle. Test Telegram webhook ownership and recovery, lead intake and independent disconnect. |
| 6 | [#507](https://github.com/yanivwpu/Lead-Flow-Manager/pull/507) | d7e11586 | #506 | P0 also requires #503. Verify SMS sender capability, carrier registration, consent, STOP, delivery and #513 ownership before activation. |
| 7 | [#508](https://github.com/yanivwpu/Lead-Flow-Manager/pull/508) | 83e1dfdb | #507 | P0 disabled code only. Direct Instagram requires product verification, approvals and two-method collision tests. Preserve Facebook Login. |
| 8 | [#509](https://github.com/yanivwpu/Lead-Flow-Manager/pull/509) | 0215b376 | #508 | P1 Website Chat and localized claims. Require independent-site install, real Inbox reply and isolation. |
| 9 | [#510](https://github.com/yanivwpu/Lead-Flow-Manager/pull/510) | 386e2539 | #509 | P1 Gmail recovery. Verify OAuth publishing, scopes, mailbox continuity, watch renewal and polling under revocation. |
| 10 | [#511](https://github.com/yanivwpu/Lead-Flow-Manager/pull/511) | 5f8de9e1 | #510 | P0 diagnostics and provider errors. Verify redaction, support behavior and actual subscription repair. |
| 11 | [#512](https://github.com/yanivwpu/Lead-Flow-Manager/pull/512) | 8ab4e083 | #511 | P0 regression and widget state. Confirm immediate disable and re-enable in two workspaces. |
| 12 | [#513](https://github.com/yanivwpu/Lead-Flow-Manager/pull/513) | f8421042 | #512 | P0 scoped provider reads. Test duplicate claims, legacy senders, media and reconnect with #503 present. |
| 13 | [#515](https://github.com/yanivwpu/Lead-Flow-Manager/pull/515) | 3cc92fae | #513 | P1 type and runtime repairs. Require review of AI, GHL, SEO, prospects, inventory and admin paths as well as channel tests. |

### Integration controls

Main was `0c48b273`. Git ancestry confirmed the listed parent tips. A three-way tree merge against #503 was clean at each stack level. The combined test checkout used #515 plus #503 without publishing a merge. The intermediate branches are review units, not individually deployable releases. In particular, do not expose an intermediate SMS or credential build to live traffic. If main auto-deploys each merge, first agree on a release window and how to prevent intermediate deployments.

No base changes were needed. Preserve parent ancestry with merge commits. After #503, refresh #480 against main. After each stacked parent lands, verify its head is an ancestor of main, retarget only its immediate child to main if GitHub has not done so, refresh the merge result, confirm a single intended diff and rerun checks. Retain parent branches until the child is safely retargeted. Re-review on any drift, conflict, squash or rebase. Rebuild and retest the exact resulting release before any deployment.

## Evidence

**All 192 recorded [GitHub Actions runs](workflow-evidence.csv) passed on the listed code commits**, including 147 across #505–#513, 10 on #503, 11 on #504, 12 on #480 and 12 on #515. Counts include repeated runs against the same head after updates to stacked branches. Workflows are path-filtered. For example, #512 did not trigger Instagram ownership. Both ownership and account isolation tests ran in the combined checkout. Historical failures remain in GitHub. The current evidence does not cover future merge commits, reviewer approvals or customer onboarding.

### Failures resolved in code

- **Marketing** — SMS and Telegram adapters hid suppression and uncertain provider outcomes behind generic failures. Preserve those two controlled error classes and continue sanitizing unknown errors. Correct the connected sender and scoped provider fixtures so compliance checks reach the intended guard. Inspect `server/channelAdapters.ts`, `tests/marketing-compliance-db.test.ts` and `tests/twilio-owner-db.test.ts`.
- **Localization** — replace dynamically constructed keys with explicit state mappings and translated labels in ChannelSettings, SmsSetup, the Meta wizard, Telegram recovery and comparison surfaces. English, Spanish and Hebrew resources move together. The checker passed with 2,992 previously tracked findings in 145 files. The baseline is unchanged.
- **Inbox Team Security** — the persistence fixture tried sending through a disabled widget. Enable only the owning workspace's test widget. Preserve assertions for the unrelated tenant, actor, permissions and unauthorized socket access.
- **Instagram Workspace Ownership** — the source check expected a retired browser identity hint. Assert its absence and preserve server-derived ownership checks. This is automated regression evidence only.

### Independent review of #503

Reviewed the 12-file diff against main. `server/deliveryPolicy.ts` authenticates allowed Twilio callback paths against a configured origin, and constrains receipt transitions. `server/smsRouting.ts` rejects disabled or ambiguous senders. `server/routes.ts` scopes status changes to the owner's outbound messages. The legacy sender looked up the login projection, which omits provider credentials. `server/userTwilio.ts` now reads the necessary provider columns by workspace separately. The isolated run passed 13 tests. Before release verify signed form URLs and query strings behind the real proxy, missing and incorrect signatures, legacy WhatsApp and dedicated SMS senders, delayed receipts, duplicate and out-of-order callbacks, disconnect and retry reconciliation. Provider acceptance alone does not prove delivery. Roll back before v2 only to a reviewed compatible build with traffic paused. Never reopen unsigned ingress.

### TypeScript and combined verification

The earlier combined revision had 88 diagnostics in 43 files. Counts by code were TS2345 ×30, TS2339 ×19, TS2322 ×19, TS2367 ×7, TS2352 ×6, TS2554 ×2, TS2353 ×2, TS7006 ×1, TS2790 ×1 and TS2502 ×1. #515 fixes incompatible props and state, narrows auth and AI responses, removes unreachable branches, returns actual public projections, corrects prospect outcome creation, date and evidence handling, and uses compatible database transaction types. No new ignores, relaxed compiler options, workflow changes or localization exclusions. Strict full project check passed with zero diagnostics. The project's configured scope excludes test files. The final fixture changes were executed in the regression run.

- Combined client, server and worker production-mode build passed with bundle size warnings. The expanded focused suite passed 189 tests. Counts overlap.
- The first 93-file pass had 540 passes and one failed WhatsApp health fixture. It seeded a protected Telegram token during reader-only mode. Opt-in is scoped to the synthetic fixture. The 94-file rerun passed **542 tests, zero failed, zero skipped** on disposable loopback PostgreSQL, including the new reader rollback test. After the Sheets correction the [final 96-file run](release-regression-files.txt) at combined tree `72959ae1` passed **557 tests, zero failures and zero skips**. The disposable database was stopped.
- Chromium widget scenarios passed English at 1280 px, Hebrew RTL at 390 px and Spanish at 360 px. The browser used intercepted APIs. The separate HTTP and PostgreSQL test verified real local persistence and service reply. The standalone Page picker smoke used blocked external fetch. No hosted customer session was exercised.
- Reproduce using the isolated test environment described in [the tracker](remediation.md), with the updated manifest. Run `node_modules/.bin/tsc --noEmit --incremental false`, `node --import tsx scripts/localization/check.mjs`, `npm run build`, `python3 tests/widget-browser.py` and `node_modules/.bin/tsx --test --test-concurrency=3 $(cat docs/communications/release-regression-files.txt)`. Keep the global write flag off. Use synthetic keys and an empty disposable schema only.

## Release blockers and containment

1. Follow [reader-first cutover and rollback](credential-response.md). #504 defaults to mixed-format reading. The switch blocks sealing, including some reconnects and refreshes across shared integrations. A restored-data rehearsal and compatible rollback image remain required. Keep protected changes paused during any approved reader-only window.
2. Complete [controlled QA](controlled-qa.md) with the [acceptance record](acceptance.csv). Start with Website Chat, then Page discovery and Messenger. The standalone picker cannot exercise Inbox delivery. The hosted health request was blocked by the network proxy. No Railway configuration was changed.
3. Keep `INSTAGRAM_DIRECT_LOGIN_ENABLED` unset or false. Variable names do not prove the Instagram product or key pairing. Verify redirect, webhook routing, advanced access to instagram_business_basic and instagram_business_manage_messages, refresh, Business and Creator identity and collision handling. For Facebook-based Instagram, resolve the owner-reported pages_read_engagement recording rejection and verify instagram_basic and instagram_manage_messages separately. Do not add that rejected scope to Messenger discovery. Renewed business_management at the app level does not prove the 360 Home Makeovers user token had the grant. See [provider checklist](remediation.md) for resubmission and remaining channels.
4. Stop on ownership mismatch, failed decryption, unexplained dropped events, duplicate sends or real customer traffic in QA. Preserve sanitized counts and receipts. Revert dependent code in reverse order while retaining a mixed-format reader and original key references. Reconcile side effects before resuming.

### Additional inventory validation

[An earlier #515 run](https://github.com/yanivwpu/Lead-Flow-Manager/actions/runs/49737349715) found Google Sheets preview and PostgreSQL sync fixtures trying to encrypt with the write gate disabled. Synthetic credentials and explicit test-local opt-in now exercise the actual encrypted path. The form hydration fixture also supplies a dedicated synthetic key. Four files passed all 37 local tests, with no provider calls required.

**P1 environment check before release.** The local PostgreSQL server used America/New_York. A sync marked successful returned no matches because the ORM read the saved last-sync instant five hours earlier than the ISO success timestamp. The test now uses UTC for its own disposable schema session. The inventory SQL migrations 0031 and 0032 declare timestamptz while the corresponding Drizzle fields use plain timestamp mappings. Verify the deployed column types and session time zone privately, then rehearse a known instant through both stores. If they differ, hold affected inventory matching for a reviewed mapping fix. Production behavior is unverified. No database schema or server time zone was changed.
