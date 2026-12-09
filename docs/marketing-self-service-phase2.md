# Marketing self-service Phase 2 handoff

Phase 1 adds database-backed owner activation, sender and compliance snapshots,
recipient opt-in evidence, suspension, and an attempt ledger. Apply migration
`0120_marketing_workspace_activation.sql` through the reviewed migration process
in an isolated environment. The migration creates empty tables. The persistent
dispatch path is available only with `NODE_ENV` other than production,
`APP_ENV=staging`, and `MARKETING_SENDS_ENABLED=staging-workspace`. Use a mocked
provider during development. Existing production modes and channel holds remain
in force.

## Customer Settings

- Use `GET /api/marketing/activation` to fetch owner intent, suspension, the
  accepted version, and the current acceptance text. Submit explicit current
  version acceptance and a verified primary mailbox via
  `PUT /api/marketing/activation`. Disabling sends only `enabled: false`.
- Add status details that distinguish the release gate from persisted owner
  intent, suspension, entitlement, and any sender or recipient prerequisite.
  Localize the terms, controls, and error codes in English, Spanish, and Hebrew.
  Verify keyboard accessibility and RTL layout.
- Show sender identity, verified address, and the existing safe HTML/plain-text
  recipient preview. Explain when a mailbox or address change requires
  acceptance again.
- Add read-only UTC daily and monthly usage from the delivery attempt ledger.
  Distinguish accepted deliveries from reserved and ambiguous attempts that
  consume capacity. Display effective mailbox and workspace limits.
- Use the owner-only recipient evidence endpoint for documented email opt-in.
  Review source integrations and recipient eligibility policies before adding
  other consent bases.

## Platform Admin

- Build a paginated workspace overview and a workspace audit timeline. Wire
  suspend, restore, and monthly override controls to the Phase 1 Admin routes.
  Restoration leaves the queue paused for review when suspension paused it.
- Add attributable admin identity, reasons for administrative changes, and
  redacted delivery history. Define reconciliation for reserved or ambiguous
  attempts. Keep them ineligible for automatic replay.
- Add an audited emergency control before any production self-service release.
  Keep the existing platform-wide environment hold available for rollback.
- Validate provider acceptance, bounce and complaint reporting, and sender
  authentication or alignment before advertising those capabilities.

## Production acceptance

Exercise a default-off rollout and all owner, admin and provider boundaries
with independent fixture workspaces. After approval, validate AffordablePompano
through the same path as any workspace, including live routing for authorized
assistants. Review each proposed recipient and final message before any real
send. Retire pilot-specific environment authorization when the persistent
production gate is approved. Campaigns, broadcasts and automated email require
their own release review.
