# AI cost safeguards rollout

Apply migration 0122 using the normal additive migration procedure. Confirm the control singleton and the three ledger tables exist. Startup also installs the same idempotent schema. A missing or inaccessible ledger blocks new model calls. Do not open marketing or change OpenAI organization settings as part of this rollout.

All reachable OpenAI Chat Completions calls use the shared provider. Transport retries are disabled. Explicit feature retries each reserve their own estimate, and a network failure, missing usage, or process interruption retains its reservation. Reservations count conservatively until the provider outcome can be reconciled. Do not automatically release uncertain spend. Source-event deduplication, generation leases and the paid-call guard are independent of message intake, manual replies and deterministic chatbots.

The dashboard separates settled provider token estimates from unresolved reservations, displays daily and monthly UTC estimates, and groups the current month by workspace, feature and model. An unattributed row still counts against platform controls. Platform-scoped tasks such as site SEO can legitimately lack a workspace. Look for unintended unattributed usage before enforcing workspace caps. No prompts, message bodies, API keys, or provider error bodies belong in the ledger.

## Owner approval

- Keep **Enforce financial limits** off during calibration. Set candidate ceilings as shadow values to see what would have been blocked. The separate emergency pause switches and operational anti-abuse budgets do not require a financial rollout.
- Confirm the production API key's project and the effective hard spend limit in OpenAI API Platform. Record its scope, reset period, and whether it stops calls or is only a budget alert. Keep the key, account identifiers and invoices private. No changes to provider billing are part of this PR.
- Reconcile at least 30 days of daily ledger totals with provider costs, including all API projects sharing the organization budget. Verify the model rate card, any discounts, and unattributed rows. The ledger intentionally does not assume cached-token discounts. The app's estimates are for safety controls, not a customer invoice.
- Compare pilot p95 daily and p99 monthly consumption by workload and plan against revenue and expected volume. Start with shadow candidates of twice p95 daily and 1.5 times p99 monthly, raising candidates when replay shows they clip included legitimate work. Use 70%, 90%, and 100% observations plus the dashboard's operational blocks to calibrate. Set the final owner-approved cap before enforcement. Recorded Inbox reply counts alone cannot establish dollar budgets.
- Stage independent pauses and suppression handling with synthetic provider responses. Verify manual messaging, rule-based flows, retries, billing exclusions, and failure modes before production approval. Pause prevents new reservations after it is recorded. In-flight provider calls can still complete.

## Regression evidence

The previous audit's three failures reproduced on production main. `prospect-review-auto-qualify.test.ts` expects obsolete hardcoded campaign copy, `webchat-server-ai-flag.test.ts` expects obsolete hardcoded rollout copy, and `webchat-session.test.ts` expects an old inline manual-send guard. The last assertion is source-based and does not establish duplicate-send behavior. These tests should be repaired with their owning UI and communications PRs. The budget regression uses a disposable SQL database and a mocked provider.

Current limits apply to the Chat Completions paths. The unregistered audio, image and chat scaffolds must use the same budget boundary before being mounted. Google Places costs are separate from OpenAI inference. History, limits, and costs are internal to WhachatCRM and do not create AI credits or overage charges.
