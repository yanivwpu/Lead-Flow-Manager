# RGE Google Sheets preview setup

Phase 2 saves the Google connection, the selected tab, its column mapping and the agent's authorization to use the inventory. The source stays inactive for sync. Showing a preview or saving the setup does not write inventory listings.

## Google Cloud configuration

1. In a Google Cloud project controlled by WhachatCRM, enable the **Google Sheets API** (`sheets.googleapis.com`). Use a dedicated OAuth web application client for Sheets so Gmail configuration and grants stay independent.
2. In **Google Auth Platform → Branding**, set the app name, support email, authorized domains, homepage and approved privacy-policy URL. The existing policy discusses Gmail and Google Limited Use. Before inviting external users, have the owner approve a Sheets-specific disclosure covering the selected property data read by RGE, preview handling, stored connection and mapping, retention and disconnect.
3. Under **Data Access**, declare `https://www.googleapis.com/auth/spreadsheets.readonly`. This is read-only access to spreadsheets the Google account can access. RGE requests spreadsheet tab metadata and a header row from the selected file, then reads mapped columns from the selected tab. A Drive API grant and a public spreadsheet link are unnecessary.
4. Under **Audience**, choose **External → Testing** for an external test project, then add the exact Google accounts authorized for testing. Use a dedicated staging OAuth client. External Testing grants with this scope can expire after seven days. Prepare sensitive-scope verification before an external production rollout unless the chosen project already has approval for this scope or Google confirms an exemption.
5. Under **Clients**, create a **Web application** client. Add an authorized redirect URI using the app's exact `APP_URL` origin followed by `/api/inventory/google-sheets/oauth/callback`. For production's default app origin this is `https://app.whachatcrm.com/api/inventory/google-sheets/oauth/callback`. Register the equivalent exact staging URI on its client. No JavaScript origins are needed for the server-side redirect flow.
6. Set `RGE_GOOGLE_SHEETS_CLIENT_ID` and `RGE_GOOGLE_SHEETS_CLIENT_SECRET` as server environment variables. The app uses the existing credential encryption helper and requires `TWILIO_ENCRYPTION_KEY` or `SESSION_SECRET` to be set. Enable `INVENTORY_CONNECTOR_ENABLED` in the test environment. Keep Google secrets out of client-side environment variables, logs, screenshots and PRs.

The checkout does not identify the currently deployed Google project or OAuth client. Gmail reads `GMAIL_CLIENT_ID` or `GOOGLE_EMAIL_CLIENT_ID` and a corresponding secret, and uses Gmail scopes. Confirm API enablement, configured consent scopes and verification status in Google Cloud. Sheets uses separate app configuration and does not require replacing Gmail settings.

- [Google Sheets scope classifications](https://developers.google.com/workspace/sheets/api/scopes)
- [Google OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Sensitive-scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)

## Owner acceptance test

1. In a test workspace with RGE installed and either Pro or an eligible Pro trial, open **Realtor Growth Engine → Inventory Sources → Google Sheets → Manage**. Repeat with an existing MLS connection and confirm its card and controls still work.
2. Download the template and copy the headers. Create a private Sheet using those headers in row 1. Add a text ID `0007`, an EUR sale, an ILS or MXN rental with a weekly period, an area in sqm, and a Hebrew or Spanish address. Include a duplicate ID, an invalid currency, a missing required field and an unsafe media URL in separate rows.
3. Connect a Google test account with access to the sheet. Paste its private link and select the inventory tab. Check auto-mapping, change one field manually and preview. Verify mapped-row counts, row-numbered issues, leading zeros and international sample fields. Switch to English, Spanish and Hebrew to check labels and RTL.
4. Verify confirmation requires the authorization checkbox. Change a mapped cell after preview and verify confirmation asks for a fresh preview. Preview again, attest, save, refresh the dashboard and check that the saved setup can be reopened. Verify listing counts, matching, public listings and customer messages did not change.
5. With a non-manager and a second workspace, verify access is denied or scoped to that workspace's own connection. Revoke the Google grant, attempt a preview and reconnect. Disconnect and verify that the app no longer uses the saved grant. For removal of Google's grant itself, revoke the app in Google Account permissions.
