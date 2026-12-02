# RGE Google Sheets synchronization and matching

Eligible RGE workspace owners and administrators can activate a configured worksheet. The Inbox ranks fresh Sheets listings for buyers and renters even when the workspace has no MLS feed. Saved preview configurations remain inactive until someone activates inventory. Sheets recommendations appear only inside the authenticated workspace.

## Deployment prerequisites

- Review the Phase 3A pull request and deploy through the existing approved release process.
- Configure the existing Sheets OAuth client and enable the inventory connector. Set `RGE_GOOGLE_SHEETS_PILOT_WORKSPACE_IDS` to keep a restricted rollout, or leave it unset for self-service. Use the same settings on the web and cron services.
- No new migration is required. The existing source JSON configuration stores scheduling metadata, claim expiry and authoritative sync time. Normalized records use the existing inventory listing table and source/listing uniqueness constraint. The original decimal amount, currency, rental period and source measurements are kept in the listing details.
- Use fictional rows in the private pilot sheet. Target one workspace for initial acceptance.

## Owner test

1. In the pilot dashboard, open **Inventory Sources**. Confirm the previously configured sheet shows **Inventory sync inactive**. Confirm the matching UI has no listings from the inactive source.
2. Confirm the configured sheet/tab through **Manage**. If the mapping has changed, preview and save the corrected mapping. This leaves sync inactive. Return to Inventory Sources and click **Activate inventory**. Within the next scheduled tick, the card should progress through queued/running and report synchronized counts, the last success and next scheduled run. A healthy scheduler checks once a minute.
3. Confirm the expected valid and unavailable counts. Change the price on one fictional listing and mark another Sold or Rented. Reorder the rows and use **Sync now**. Verify the totals, availability, and successful timestamp update on the same source. Delete a fictional row, repeat the sync, and confirm the count falls. Preserve original property IDs including leading zeros when editing.
4. Add a row with an existing ID and an invalid price. Verify it reports invalid instead of counting as available. A missing or duplicate ID makes the snapshot ambiguous, so verify the last successful timestamp and counts do not change until you correct it. A header-only sheet with the expected mapping is valid empty inventory.
5. Pause and resume. Pause stops further fetches and fences any in-flight write. Recent confirmed counts age out 60 minutes after the last successful sync. Verify that transient failures leave the last good data intact and that stale inventory is shown as unconfirmed.
6. Switch browser tabs with **Manage**, an unsaved mapping and a preview open. Verify the panel and draft survive. Verify a second workspace cannot see the source or matches. If an allowlist is configured, verify a workspace outside it cannot activate a source. Compare the existing MLS controls and listings.
7. If testing a different spreadsheet/tab, confirm the replacement when saving. It requires separate activation and creates a new listing namespace. Close the pilot with **Disconnect** and confirm it stops scheduling, suppresses availability and removes the grant from the app. The rows are retained privately for history. Revoke the vendor grant from Google Account settings if needed.

Sync runs at most two reserved jobs at a time across the scheduler instances. A complete snapshot replaces the current availability counts atomically. Valid records retain their IDs across repeat imports and reordering. Invalid rows with a known identity keep historical data without contributing to fresh availability. Missing known IDs are inactivated only after a complete snapshot. OAuth or spreadsheet permission failures suppress availability and require reconnection. Retryable failures use bounded exponential backoff with jitter.

## Inbox acceptance

1. Use a buyer or rental contact in a Sheets-only workspace. Confirm **Matching Listings** shows the qualifying properties labeled **Google Sheets** after the first successful sync.
2. For an international budget, include the currency code or symbol in the buyer’s message. Matching compares amounts in the stated currency and supports daily, weekly, monthly and yearly rental prices. Existing budgets with no currency evidence use the RGE USD convention. Cards show the original amount, currency and rental period.
3. Run another sync after changing or removing a qualifying row. Confirm matching reflects the latest complete snapshot. Pause or disconnect and confirm the source stops contributing matches.
4. Verify MLS recommendations still open, save and share as before. Sheets cards are internal previews. They are excluded from public pages, customer messaging and automations.
