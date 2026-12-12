# RGE QA conversation regression

Run `npm run qa:rge:journeys` from the repository checkout. The runner uses a temporary PostgreSQL database through PGlite, a dummy database URL, a fixture workspace and inventory, and a synthetic WhatsApp adapter. It persists each inbound and its outbox job, claims due jobs through application storage, calls the normal timer handler, and exercises the production message writer and pre-send checks. It closes and reopens the same database partway through each journey. Settings, account entitlements, presence and provider receipts use fixture adapters. This database restart tests durable reconstruction across connections. The Railway startup and deploy lifecycle requires a separate environment check.

Set `RGE_QA_CONFIGURED_MODEL=1` to use the runtime’s configured OpenAI model on the legacy re-entry and multilingual follow-through inquiries. This sends synthetic test content through the real application provider and structured output boundary. Other turns use fixtures for reproducibility. In Codex Cloud, set `NODE_USE_ENV_PROXY=1` when Node requires the environment’s outbound HTTPS proxy. The Railway runner uses the existing QA provider configuration.

## Owner panel

Open `/qa/rge-validation` on the existing Railway QA app while signed in as the verified QA workspace owner. The panel runs only when the deployed revision matches the revision pinned into the QA build. It starts a fixed child command, returns a run ID, and polls for the result. Only one check can run per application process at a time. The latest ten reports stay in memory until restart. Names, message text, listings, provider bodies, and secrets are excluded from browser reports and runner logs. Failed test reports identify the assertion by source location and include a stable label when available.

Live verified re-entry is enabled only for builds on the existing RGE QA Railway service. The owner panel uses the same worker with delivery disabled. Property Auto Send remains governed by the workspace setting.

The fixture and configured-model choices exercise both approval modes in a temporary local database, with real WhatsApp transport unavailable. The provider-health choice makes one non-customer request. The recorded preview uses PostgreSQL read-only mode, suppresses provider-health notifications for the test, and stops at the production pre-send decision without writing a review or sending a message. Its trace identifies routing, saved-search eligibility, discarded field names and reasons, model stages and outcomes, match counts and recommendation status. It shows the proposed response verbatim only when it equals the unpersonalized status copy. Other drafts report the response type. If the current window is closed or superseded, the same worker can also compute a historical plan using persisted rows as of the inbound and the current scoped profile and inventory. A historical plan is marked separately and cannot pass the current send fence.

## Recorded incident audit

For a re-entry preview, the `listing_suitability` trace reports pool preference mode, whether the verified search includes a conditional pool budget, and one row per proposed result. Each row reports the normalized property type, verified pool status, budget band, matching gate result and the first failed delivery fact check, if any. The trace omits listing IDs, addresses, prices and links. A result within the standard budget may still lack a preferred pool. A result relying on the higher pool budget must have a verified pool.

Choose **Recorded incident audit** and enter the RGE timer job ID. The audit checks the QA Railway IDs, database identity, tenant and job ownership, and PostgreSQL read-only mode. It returns a status, anchor rejection, bounded counts, and prior outbound metadata presence. An audit never calls the model. Archived records use stored rows as of the inbound and the current conversation epoch. The report marks that distinction because historical generation epochs and equal-timestamp ordering can limit reconstruction.

For inferred property type and financing, the audit reports whether each field has a source message, whether the source is a tenant- and conversation-scoped customer inbound, and whether the stored evidence or a corresponding language signal appears. These are provenance checks only. A textual signal can be a mention, a correction, a rejected option, or a generic reference and does not verify a preference by itself.

## Verified re-entry matching

Conversation recall and re-entry use the same projection across all buyer preference fields. The projection excludes inferred values, fields tied to another conversation, values newer than the replayed inbound, and Fair Housing exclusions. Inventory search consumes this projection for re-entry, including MLS and Sheets. It retains verified budget terms, hard limits, required and excluded amenities, preferred amenities, geographic constraints and conditional budgets. Differences in inferred ranking or filtering fields are diagnostic information. They do not veto searching with verified criteria. Missing material budget information or conflicting constraints prompt confirmation. Approval, automatic send revalidation and subsequent listing checks use the same persisted inbound scope. Stored preferences and mortgage qualification remain under their existing workflows.

## Release checks

- Record an unmodified incident result before testing a proposed repair. Keep any prospective run that changes the data supplied to the worker labeled as a simulation.
- Verify continuity from messages actually persisted by the candidate worker, repeated and interrupted turns, a reopened connection, approval and automatic workflows, five-minute follow-up, and safe dispatch decisions.
- Require a configured-model run from the authorized QA provider runtime. A fixture pass and a configured-model pass from a different account provide separate evidence.
- Run the recorded preview and the configured-model matrix from the owner panel. Use the run ID and pinned revision with the acceptance report.
