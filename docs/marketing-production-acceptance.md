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
