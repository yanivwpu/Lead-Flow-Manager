# RGE Google Sheets Phase 3A owner acceptance

This release imports private Sheets inventory for allowlisted RGE workspaces. Saved Phase 2 configurations remain inactive. The normal recommendations, opportunity, messaging, MLS publication and public sharing paths exclude Sheets records.

## Deployment prerequisites

- Review the Phase 3A pull request and deploy through the existing approved release process.
- Keep the existing Sheets OAuth client and `RGE_GOOGLE_SHEETS_PILOT_WORKSPACE_IDS` values. The scheduled job runs on the existing app cron service, which must have the same Sheets and pilot environment configuration as the web routes.
- No new migration is required. The existing source JSON configuration stores scheduling metadata, claim expiry and authoritative sync time. Normalized records use the existing inventory listing table and source/listing uniqueness constraint. The original decimal amount, currency, rental period and source measurements are kept in the listing details.
- Use fictional rows in the private pilot sheet. Target one workspace for initial acceptance.

## Owner test

1. In the pilot dashboard, open **Inventory Sources**. Confirm the previously configured sheet shows **Inventory sync inactive**. Confirm there are no Sheets listings in the matching UI, agent page, or sitemap.
2. Confirm the configured sheet/tab through **Manage**. If the mapping has changed, preview and save the corrected mapping. This leaves sync inactive. Return to Inventory Sources and click **Activate inventory**. Within the next scheduled tick, the card should progress through queued/running and report synchronized counts, the last success and next scheduled run. A healthy scheduler checks once a minute.
3. Confirm the expected valid and unavailable counts. Change the price on one fictional listing and mark another Sold or Rented. Reorder the rows and use **Sync now**. Verify the totals, availability, and successful timestamp update on the same source. Delete a fictional row, repeat the sync, and confirm the count falls. Preserve original property IDs including leading zeros when editing.
4. Add a row with an existing ID and an invalid price. Verify it reports invalid instead of counting as available. A missing or duplicate ID makes the snapshot ambiguous, so verify the last successful timestamp and counts do not change until you correct it. A header-only sheet with the expected mapping is valid empty inventory.
5. Pause and resume. Pause stops further fetches and fences any in-flight write. Recent confirmed counts age out 60 minutes after the last successful sync. Verify that transient failures leave the last good data intact and that stale inventory is shown as unconfirmed.
6. Switch browser tabs with **Manage**, an unsaved mapping and a preview open. Verify the panel and draft survive. Verify a non-pilot workspace cannot see the source. Compare the existing MLS controls and listings.
7. If testing a different spreadsheet/tab, confirm the replacement when saving. It requires separate activation and creates a new listing namespace. Close the pilot with **Disconnect** and confirm it stops scheduling, suppresses availability and removes the grant from the app. The rows are retained privately for history. Revoke the vendor grant from Google Account settings if needed.

Sync runs at most two reserved jobs at a time across the scheduler instances. A complete snapshot replaces the current availability counts atomically. Valid records retain their IDs across repeat imports and reordering. Invalid rows with a known identity keep historical data without contributing to fresh availability. Missing known IDs are inactivated only after a complete snapshot. OAuth or spreadsheet permission failures suppress availability and require reconnection. Retryable failures use bounded exponential backoff with jitter.

Phase 3B will add provider-aware candidate eligibility and internal synthetic matching, comparable currency and rental-period criteria, provenance in results, and mixed-source duplicate handling. Customer-facing recommendations and Phase 4 publication require separate review.
