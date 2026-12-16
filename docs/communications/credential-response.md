# Credential exposure and rotation runbook

**Status · P0 · owner approval required before execution**
Scope includes historical browser responses, support exports, traces, database copies and backups. Removing a disclosure path cannot invalidate copies. Treat affected material as potentially exposed. The investigation did not establish unauthorized use or a complete exposure window.

## Containment and evidence

1. Assign incident, provider, privacy and operations owners. Record UTC boundaries from deployment history for each affected route. Inventory users with log, support, analytics, CDN, browser replay and backup access. Preserve evidence under the applicable hold and restrict access. Avoid bulk exports. Record counts, time ranges and opaque incident references only.
2. Inspect sanitized evidence for OAuth callbacks, Page picker data, Graph paging URLs, Meta diagnostics, webhook challenges, signature fragments, Twilio request failures, Telegram bot URL paths, TikTok ingestion URLs and OAuth grants. Include archived artifacts and CI logs. Check provider audit events for unexpected subscriptions, grants, outbound activity or ownership changes. Escalate suspected misuse to the owner immediately. Decide notification requirements with the privacy lead.
3. Review filtering at the reverse proxy, web service, worker, provider client and error collector. Drop query strings and authorization, cookies, signatures, request bodies, credential-bearing URLs, raw provider objects and customer content from routine traces. Verify with synthetic sentinels. Test both error and success paths. Require review of remaining legacy logs before rollout.
4. After evidence retention and owner approval, expire or redact affected exports, recordings, log indexes and caches. Document inaccessible copies and backup retirement dates. Re-run checks after any restore.

## Encryption compatibility before any rollout

- Inventory formats by field and count only. Include channel settings, integration mirrors, user Twilio and Meta fields, pending OAuth sessions, Gmail and webhook secrets. Validate every existing format in an isolated authorized rehearsal. Capture no decrypted values. A missing key or failed authentication blocks writes and migration for that cohort.
- New channel writes use authenticated encryption with contextual binding. The shared legacy integrations helper uses a different context. Review the blast radius for other integrations, including Calendly and HubSpot. New writes require stable key material of at least 32 bytes. Use independent randomly generated keys managed by the existing secret store. Dedicated Twilio and Telegram keys take precedence over the derived Meta-key path. Changing precedence after first write can strand ciphertext.
- Existing plaintext and legacy reads remain possible. The Twilio compatibility reader tries existing configured keys and an optional separately supplied legacy read key. Old WhatsApp unversioned data retains a legacy decrypt-only path. Neither is authorization to retain weak historical encryption indefinitely. Gmail and WhatsApp versioned keys are separate. Preserve existing session and encryption keys through compatibility verification.
- **Release blocker** — prepare a rollback image that can read both formats before enabling new writes on web or worker. A plain rollback to main after v2 writes can break customer access. Validate mixed versions and a restore with synthetic fixtures, then a restricted approved snapshot. No bulk rewrite or key rotation is included in this phase.
- For a future authorized backfill, migrate bounded batches by primary key, compare the original ciphertext/version before writing, authenticate and read back with the new reader, record success counts and stop on any mismatch. Retain a protected recoverable snapshot and old read keys until retention and rollback windows close. Never overwrite a newer reconnect or repair an ambiguous owner automatically. Remove legacy readers only after a zero-count check on active data and a documented backup recovery procedure.

## Rotation order after separate approval

| Scope | Approved action and validation | Stop or recovery |
|---|---|---|
| Meta | Map app IDs, products, Page, IG, WABA and system-user grants. Review affected tokens individually. Stage replacement app and webhook secrets where supported. Verify signed delivery, app-specific subscriptions and a consented reply before retiring affected grants. | If overlap is unsupported, coordinate a maintenance window and customer reauthorization. Avoid broad app revocation or Page unsubscribe. |
| Twilio | Inventory every account, subaccount, sender and callback including shared SMS and WhatsApp. Rehearse secondary credential promotion, signature cutover, inbound and delivery callback checks. | Require a provider-specific overlap plan or coordinated switch. Pause on signature failures and reconcile queued receipts before retrying sends. |
| Telegram and private lead URLs | Obtain bot-owner approval for BotFather rotation. Verify identity, webhook ownership, secret and pending updates. Coordinate private URL cutover with each lead producer and replay a known ID once. | Bot revocation can be immediate and irreversible. Schedule downtime where needed. Never delete an unrelated webhook or discard pending updates. |
| Gmail, sessions and internal keys | Scope OAuth client or grant replacement to confirmed exposure. Verify refresh, watch, polling, threading and mailbox ownership. Plan session invalidation separately. Re-encrypt before changing key precedence. | Do not revoke unrelated workflows. Restore the compatible reader if decryption fails. Revoked grants require fresh customer consent. |

Approve and record each wave separately. Verify the unaffected workspace before and after. Close only after old material is invalidated or risk-accepted, the redaction checks pass, all owner handoffs are recorded and historical retention actions have dates.
