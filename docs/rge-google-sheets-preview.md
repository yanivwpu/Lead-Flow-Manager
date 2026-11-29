# RGE Google Sheets preview setup

Phase 2 saves the Google connection, the selected tab, its column mapping and the agent's authorization to use the inventory. The source stays inactive for sync. Showing a preview or saving the setup does not write inventory listings.

## Google Cloud configuration

1. In a Google Cloud project controlled by WhachatCRM, enable the **Google Sheets API** (`sheets.googleapis.com`). Use a dedicated OAuth web application client for Sheets so Gmail configuration and grants stay independent.
2. In **Google Auth Platform → Branding**, set the app name, support email, authorized domains, homepage and approved privacy-policy URL. The existing policy discusses Gmail and Google Limited Use. Before inviting external users, have the owner approve a Sheets-specific disclosure covering the selected property data read by RGE, preview handling, stored connection and mapping, retention and disconnect.
3. Under **Data Access**, declare `https://www.googleapis.com/auth/spreadsheets.readonly`. This is read-only access to spreadsheets the Google account can access. RGE requests spreadsheet tab metadata and a header row from the selected file, then reads mapped columns from the selected tab. A Drive API grant and a public spreadsheet link are unnecessary.
4. For this pilot, keep the configured Google project **External / In Production**. Restrict the rollout through the Railway workspace allowlist below. Check current unverified-app usage before expanding the pilot and complete sensitive-scope verification as applicable.
5. Under **Clients**, create a **Web application** client. Add an authorized redirect URI using the app's exact `APP_URL` origin followed by `/api/inventory/google-sheets/oauth/callback`. For production's default app origin this is `https://app.whachatcrm.com/api/inventory/google-sheets/oauth/callback`. No JavaScript origins are needed for the server-side redirect flow.
6. Set `RGE_GOOGLE_SHEETS_CLIENT_ID` and `RGE_GOOGLE_SHEETS_CLIENT_SECRET` as server environment variables. The app uses the existing credential encryption helper and requires `TWILIO_ENCRYPTION_KEY` or `SESSION_SECRET` to be set. The existing `INVENTORY_CONNECTOR_ENABLED` gate must already be enabled for the pilot. Keep Google secrets out of client-side environment variables, logs, screenshots and PRs.

The checkout does not identify the currently deployed Google project or OAuth client. Gmail reads `GMAIL_CLIENT_ID` or `GOOGLE_EMAIL_CLIENT_ID` and a corresponding secret, and uses Gmail scopes. Confirm API enablement, configured consent scopes and verification status in Google Cloud. Sheets uses separate app configuration and does not require replacing Gmail settings.

- [Google Sheets scope classifications](https://developers.google.com/workspace/sheets/api/scopes)
- [Google OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Sensitive-scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)

## Railway pilot access

1. Open the existing Railway project and production environment. Select the web/app service that serves the Sheets callback, then open **Variables**.
2. Stage `RGE_GOOGLE_SHEETS_PILOT_WORKSPACE_IDS` with the exact workspace **owner user ID** from the app database. For multiple approved workspaces, use comma-separated UUIDs, without quotes, JSON brackets, or a trailing comma. Example format: `11111111-1111-4111-8111-111111111111,22222222-2222-4222-8222-222222222222`. Substitute real owner IDs, rather than emails, member IDs, or Railway IDs.
3. Keep the staged `RGE_GOOGLE_SHEETS_CLIENT_ID` and `RGE_GOOGLE_SHEETS_CLIENT_SECRET` on that same service. Use the existing app origin and production callback. Preserve the Google project's current External / In Production status and Gmail settings. The Sheets pilot uses the existing inventory connector and RGE access checks.
4. After release approval, apply the staged variables with the reviewed Phase 2 deployment. Start with one workspace. Add another workspace only after the owner acceptance test passes. Remove an ID to close access for one workspace. Clear or remove the variable to close all Sheets access after the service applies the change. Removing access leaves stored Sheets configuration in place. Disconnect before removing access if the configuration and stored grant should be cleared.

An absent, blank, or malformed allowlist disables the Sheets pilot. The app checks the effective workspace ID on every Sheets route, including callback. Membership, manager permissions, and RGE entitlement still apply.

## Owner acceptance test

1. In an allowlisted workspace with RGE installed and either Pro or an eligible Pro trial, open **Realtor Growth Engine → Inventory Sources → Google Sheets → Manage**. Repeat with an existing MLS connection and confirm its card and controls still work.
2. Download the template and copy the headers. Create a private Sheet using those headers in row 1. Add a text ID `0007`, an EUR sale, an ILS or MXN rental with a weekly period, an area in sqm, and a Hebrew or Spanish address. Include a duplicate ID, an invalid currency, a missing required field and an unsafe media URL in separate rows.
3. Connect a Google test account with access to the sheet. Paste its private link and select the inventory tab. Check auto-mapping, change one field manually and preview. Verify mapped-row counts, row-numbered issues, leading zeros and international sample fields. Switch to English, Spanish and Hebrew to check labels and RTL.
4. Verify confirmation requires the authorization checkbox. Change a mapped cell after preview and verify confirmation asks for a fresh preview. Preview again, attest, save, refresh the dashboard and check that the saved setup can be reopened. Verify listing counts, matching, public listings and customer messages did not change.
5. Verify that a non-manager in the pilot workspace and an owner or admin in a workspace outside the allowlist cannot open the card or access the Sheets endpoints. Revoke the Google grant, attempt a preview and reconnect. Disconnect and verify that the app no longer uses the saved grant. For removal of Google's grant itself, revoke the app in Google Account permissions.
