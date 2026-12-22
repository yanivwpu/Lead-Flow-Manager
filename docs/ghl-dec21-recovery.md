# HighLevel webhook rotation and recovery, December 21

## Hold deployment

Confirm the effective time, algorithm and current PEM in the [HighLevel guide](https://marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide/) and vendor notice. The [official SDK](https://github.com/GoHighLevel/highlevel-api-sdk/blob/2b1b8e2bdf50617a330a7bfb66f9e9b49e1c01c3/lib/webhook/webhook-manager.ts) expects Ed25519. Confirm the previous repository key was retired. Stop if these assumptions differ.

Record the approved SHA-256 fingerprint of the DER SPKI in the change record and compare with the proposed GHL_WEBHOOK_ED25519_PUBLIC_KEY. Missing configuration rejects all requests. Verify an authentic post-rotation sample offline with its exact bytes and X-GHL-Signature. Mutating one byte must fail. Run the signature, billing and uninstall suites. Obtain explicit deployment approval before configuration changes or release. After approval, check both GHL webhook paths with a controlled delivery, verify the intended outcome and monitor 401, 5xx and processing errors. On regression pause recovery and preserve delivery history. Restore only a build that enforces the confirmed current key. Otherwise keep rejecting and fix forward.

## Read-only reconciliation

1. Per app and location, use HighLevel delivery history from the last confirmed success before the December 21 cutover through sustained recovery, with overlap for retries. Record UTC bounds, retention gaps, paused subscriptions and pending retries. Compare against webhook_signature_rejected, webhook_event_received, lifecycle warnings and downstream failures. Rejected bodies are untrusted.
2. Build a restricted dry-run ledger by tenant, location and provider webhook ID. Correlate eventId, object ID, type, timestamp and message ID separately. Quarantine ambiguous identities. The handler may use id or a timestamp fallback and records events before processing. A 200 or dedupe row alone cannot establish completion.
3. Compare authoritative HighLevel state with local results. Classify applied, intentionally ignored, pending retry, missing, partial or uncertain. Report counts per tenant and type without payloads, credentials or personal data. Exclude disabled events. Check current installation and billing state before considering any lifecycle repair. Never replay stale grants or uninstalls. Contact updates only affect existing contacts. Check inbound message IDs and suppress outbound sends, notifications and automation.

## Separate approval for writes

Wait for automatic retries and refresh the diff. Snapshot affected rows and obtain approval for the exact repair list and rollback. Prefer a fresh provider-signed redelivery only for idempotent events with no downstream duplication risk. Otherwise review a scoped state repair separately. Never bypass verification, submit rejected payloads or clear dedupe records. Lock and recheck each ledger entry before applying. Start with one location and one event, then rate-limited chronological batches with checkpoints. Stop on duplicate effects, mismatched ownership, newer state or errors. Restore only reviewed changes where no subsequent edits exist. Repeat the dry run, record residual exceptions and reconcile totals before closure.
