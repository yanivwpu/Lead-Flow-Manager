# Marketing self-service deployment and acceptance

For the proposed persistent production mode, see the [production acceptance runbook](marketing-production-acceptance.md). The staging procedure below remains available for isolated QA.

The owner and Admin controls are available only when the same release predicate
used by persistent dispatch is true. That requires a non-production runtime,
`APP_ENV=staging`, and `MARKETING_SENDS_ENABLED=staging-workspace`. Use an isolated
database and a mocked provider for acceptance. The existing production pilot,
production test and disabled modes continue to use their established policy.
A production runtime rejects the persistent workspace mode even if its
environment is labeled staging.

## Database deployment

Apply `0120_marketing_workspace_activation.sql` through the reviewed migration
process. It adds four tables and indexes with no customer backfill or updates to
existing tables. The staging bootstrap artifact also creates these tables for a
fresh installation. The populated-database regression applies the migration
twice and compares legacy customer, contact, mailbox, sender, suppression and
queue rows before and after. Workspace activation begins empty.

Production can serve the sender setup and current-policy status during the
release hold without querying the new tables. Persistent activation, suspension,
restoration, consent and quota writes return a release-hold response. They do
not pause or reconfigure a legacy production queue. The existing sender profile,
opt-out, and legacy sending paths continue to use their established controls.

## Staging acceptance

- In Marketing Sender Setup, verify the primary address, accept the current
  terms, enable, and disable. Review status, sender identity, and UTC daily and
  monthly usage. Verify the recipient preview in HTML and plain text.
- In contact marketing preferences, record documented opt-in for the displayed
  email or revoke its evidence. An address change prevents evidence for the old
  address from being applied to the new one. Review the localized controls in
  English, Spanish and Hebrew.
- In Admin → Marketing, open a workspace, review quota usage, recent activation
  events and delivery-attempt states, change the monthly override, suspend, and
  restore. Restoration does not automatically resume a paused queue. Admin
  controls require an administrator session.
- Check two independent workspaces, the production-shaped hold, migration replay,
  ambiguous delivery handling, and the environment kill switch. Keep recipient
  addresses, sender snapshots and message content out of the Admin audit view.

## General availability release gates

A separate release must authorize the persistent production policy, with a
default-off rollout and an audited emergency control. Keep the environment
hold available for rollback. Validate sender authentication, live provider
acceptance, bounce and complaint reporting, and the reconciliation procedure
for uncertain attempts. Validate AffordablePompano and authorized assistant
routing through the same workspace policy used by all eligible workspaces.
Campaigns, broadcasts and automated email require separate release reviews.
