# Persistent marketing release

The regular Prospect AI email path uses explicit workspace activation,
current compliance acceptance and documented recipient opt-in. Existing
suppression, provider authorization, one-click unsubscribe, bounce handling,
and workspace and mailbox quotas apply at dispatch. Campaigns, broadcasts
and automated marketing remain under their separate release policies.

## Deployment and release

1. Apply reviewed additive migrations 0120 and 0121 through the normal
   database procedure. Take a pre-migration snapshot, use short lock and
   statement timeouts, and verify existing workspace, sender, queue and
   suppression data. Migration 0121 inserts a held platform switch on first
   application and preserves the existing state on replay.
2. Deploy with the existing environment sending hold for release preparation.
   After approval, set `MARKETING_SENDS_ENABLED=production-workspace` in the
   production runtime. This selects the persistent policy. It does not open
   the platform switch or enroll or activate any workspace. Keep the Gmail
   OAuth and unsubscribe configuration. The GA mode does not read pilot
   workspace, recipient or expiration settings.
3. An eligible workspace owner verifies the sender, accepts the current
   terms, and enables marketing. A first activation leaves pre-existing
   queues paused. Review live mailbox identity, send scope, draft and footer,
   own-workspace routing for any authorized assistant, and documented opt-in.
   Use the same process for AffordablePompano and every other workspace.
4. An admin with a live administrator session can open or pause the platform
   in Admin → Marketing with a recorded reason. Review all currently armed
   eligible queues before opening the switch. Only open it after release
   approval. A pause fences new provider calls once acknowledged. In-flight
   provider calls are allowed to settle first and cannot be recalled.
   `MARKETING_SENDS_ENABLED=disabled` stays available for a deployment-level
   hold. Use that value for rollback and preserve the ledger. Avoid selecting
   a legacy pilot or test mode as a rollback after GA traffic.

## Ambiguous provider outcomes

Treat reserved attempts from interrupted workers, timeouts, incomplete Gmail
responses and uncertain provider errors as pending reconciliation. The
attempt ledger holds quota and prevents automatic duplicate sends.

An authorized operator checks the workspace, mailbox, recipient and attempt
time in the secured attempt record. Compare the Gmail Sent message, headers
and any provider response ID. Record the evidence and conclusion in the
restricted incident record. Gmail acceptance means Gmail accepted the
submission. Delivery and inbox placement require separate evidence.

Keep the reservation in place when evidence is incomplete. A search returning
no Sent result alone cannot justify retry. No admin UI action clears an
uncertain attempt. Any future reconciliation mutation needs review, an audit
record and proof of the provider outcome.

## Provider and recipient acceptance

- Verify the connected Gmail account and OAuth send scope before review.
  Use an approved internal test mailbox to inspect SPF, DKIM, DMARC alignment,
  envelope identity, one-click unsubscribe and bounce correlation before launch.
  Mocked Gmail acceptance and DSN tests cannot establish live account behavior.
- Review Gmail Postmaster Tools where the sending domain is eligible.
  Aggregate spam rates are not individual complaint webhooks. Record any gaps
  and the operator process for receiving and applying complaint suppressions.
- Require documented email opt-in for this release. Public listings, scraped
  addresses, business relevance and CRM presence are discovery signals. They
  cannot supply opt-in evidence. Retain source, time, recipient identity, and
  what they agreed to receive. Apply suppression before every send.
- Review applicable recipient jurisdictions and the provider policy before
  launch. US commercial email has requirements for truthful identity and
  subject, postal address, and usable opt-out, including for business contacts.
  Other jurisdictions can impose consent requirements. This release keeps
  documented opt-in even where local law may allow another basis.
- References [FTC CAN-SPAM guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business),
  [Gmail sender requirements](https://support.google.com/a/answer/81126),
  [Gmail program policies](https://www.google.com/gmail/about/policy/),
  [Gmail Postmaster Tools](https://support.google.com/mail/answer/9981691),
  [ICO electronic mail marketing guidance](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guide-to-pecr/electronic-and-telephone-marketing/electronic-mail-marketing/),
  [CRTC CASL guidance](https://crtc.gc.ca/eng/internet/anti.htm).

## Migration 0121 execution checklist

- Confirm the production database and exact deployment commit. Read
  `to_regclass` for both switch tables and record the current enabled workspace
  count and the current queue and suppression counts. The normal first rollout
  has neither switch table and has zero enabled workspaces.
- Take a fresh production snapshot immediately before execution. Record its
  identifier and confirm its restore procedure. Capture counts and row digests
  for workspace activations, recipient evidence, delivery attempts, mailbox
  profiles, suppression, and queue data. Use one repeatable-read transaction
  with short lock and statement timeouts for the comparison and migration.
- Verify the new singleton is paused with revision zero and its audit table is
  empty on first install. Verify unchanged existing records and recheck
  production health. On replay, preserve the existing switch and audit state.
  If checks disagree, stop before changing the runtime release mode or opening
  the switch.

## Compiled QA smoke testing

Build with `npm run build:staging` and start the reviewed artifact with
`npm run start:qa`. Verify the isolated database and callback bindings before
deployment. The command requires `APP_ENV=staging` and
`MARKETING_SENDS_ENABLED=disabled`. It uses the same compiled assets and HTTP
security configuration as the normal build. IndexNow, scheduled jobs, outbound
workers, and startup integration audits are held. Keep provider credentials
isolated, and remove only the QA application deployment after testing.

Use a separate acceptance window and isolated configuration for live Gmail.
Pin the exact current marketing release candidate and record its full Git SHA
in the acceptance evidence. The older Marketing Phase 1 branch covers
infrastructure smoke testing only. Verify the current-candidate schema in the
isolated database before running Gmail acceptance, using the reviewed bootstrap
and migration procedure for that QA target. Use the existing single-recipient
`staging-only` mode under a non-production Node runtime. The compiled smoke
profile cannot enable marketing or run Gmail background workers. Before
requesting a recipient, verify a dedicated test Gmail sender,
the QA OAuth client and registered callback, the QA credential encryption key,
and the test Gmail watch and push configuration. Confirm that the test
recipient and any controlled bounce address have been explicitly authorized
before enabling the single-recipient acceptance mode in that separate window.

## Authorized internal Gmail acceptance

Use an isolated production-shaped test environment, a dedicated test sender and
one explicitly authorized, operator-controlled test recipient. Confirm the
recipient identity and permission before any live action. Use the existing
single-recipient acceptance mode in that environment. Keep the production
workspace mode and platform switch held throughout. Use the mocked Gmail and
PostgreSQL suites to verify persistent authorization separately.

1. Record the test recipient, test mailbox, consent evidence and unique test
   subject in the private acceptance record. Send one labeled test message only
   after test authorization. Keep prospect data and queues outside this fixture.
2. Match the Gmail submission ID to the message received by that mailbox.
   Inspect Gmail Show original for SPF, DKIM and DMARC results and alignment.
   Check From and Reply-To, the postal footer, and both unsubscribe headers.
   Record pass or fail for each. A submission ID alone is not proof of delivery.
3. Reply from the same authorized mailbox and verify authenticated Pub/Sub
   receipt, durable handoff, and sync completion for the matching mailbox.
   Exercise the one-click unsubscribe POST and verify tenant-scoped durable
   suppression. Confirm a repeat attempt is blocked before provider dispatch
   with the mocked provider.
4. Verify bounce correlation with the synthetic DSN fixture. For live DSN
   acceptance use only an authorized, operator-controlled test address with a
   controlled rejection. Compare the DSN recipient to the original attempt,
   confirm durable suppression and confirm retries are blocked. Absence of a
   live DSN leaves this acceptance item open. Keep the test fixture isolated.
