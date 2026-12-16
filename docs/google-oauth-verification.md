# Google OAuth data access verification

## Scope justifications

Paste the paragraphs into the appropriate project's Data Access fields. Each justification is under 1,000 characters. Gmail uses the basic Google identity scopes to display the connected mailbox identity. They are separate from Gmail mailbox access.

### Restricted scope — gmail.modify

WhachatCRM connects a Gmail mailbox at the user's request. Unified Inbox synchronizes messages, headers, threads and attachments, and lets users compose and send email and reply in context. Gmail watch and history support ongoing synchronization. Prospect AI uses the mailbox for owner-approved outreach to contacts with documented consent. Inbound replies update outreach history, and correlated permanent delivery failures suppress the recipient. Users can also move individual messages to Gmail Trash on request. This is broad read/write access to the authorized mailbox. Gmail read-only and send-only scopes cannot move messages to Trash. WhachatCRM does not request the unrestricted https://mail.google.com/ scope, which additionally permits immediate permanent deletion bypassing Trash. WhachatCRM does not permanently delete Gmail messages.

### Sensitive scope — spreadsheets.readonly

A Realtor Growth Engine workspace manager can supply a private spreadsheet URL and select a worksheet as a property inventory source. WhachatCRM reads tab metadata, column headers and mapped property fields to validate and preview the inventory. After the manager confirms and activates sync, RGE imports normalized listings and rereads the mapped fields to keep inventory current for property matching and recommendations. The app does not write to Sheets. Public flyers require explicit listing-level sharing settings and do not make the source spreadsheet public.

## Recording checklist

Use a synthetic workspace and private synthetic inventory. Record the app revision and OAuth client/project used. Use the exact scope set and consent flow configured for the submission. If Gmail and Sheets are in separate Google Cloud projects, capture each consent sequence with its matching project. Hide account credentials, OAuth redirect query strings, tokens, and customer data.

1. Open the official WhachatCRM homepage and privacy policy. Show how an authorized workspace owner signs in. Explain which connector will be demonstrated.
2. Open **Settings → Channels → Gmail → Connect Gmail**. Use a Google account that has never granted this OAuth project access, or revoke the grant first on a dedicated QA account. Show the Google account chooser, app name, identity and mailbox permissions, then the connected mailbox. Confirm the returned grant contains `gmail.modify` and neither `gmail.readonly` nor `gmail.send`, without showing tokens or identifiers.
3. Open Unified Inbox. Show a synchronized synthetic message, its thread and an attachment. In the isolated acceptance environment, confirm sync after one inbound change and confirm authenticated Pub/Sub delivery and history processing in sanitized records. On a separate refresh check after token expiry, verify the same mailbox resumes sync without reconnecting.
4. If an internal recipient is separately authorized, send one ordinary Inbox reply through the app to that recipient and show the threaded result. Move a separate disposable message to Trash and show it in Gmail Trash. Keep the marketing release holds in place.
5. In Prospect AI, show the Gmail sender identity, consent evidence, mailing address, unsubscribe preview and explicit approval controls. Leave the campaign paused. Use existing authorized QA evidence or a clearly identified replay or mock for delivery failures and durable suppression. Show the AI suggestion disclosure and generate a draft with synthetic content only.
6. Open **Realtor Growth Engine → Inventory Sources → Google Sheets → Manage**. Connect using the separate Sheets client. Capture the read-only consent screen. Paste a private Sheet URL, select a tab, map columns and run Preview. Confirm authorization, save and activate sync. Show the inventory list, change a synthetic value in Google Sheets, and show that Sync now updates the inventory. If demonstrating a public flyer, authorize each applicable sharing setting and show only the selected fields.
7. Show Gmail and Sheets disconnect and the Google Account revocation control. Point to WhachatCRM's data deletion request flow. Explain that disconnect removes stored credentials and stops sync. Existing synced messages and imported inventory follow the separate retention and deletion process.

## Evidence to collect before submission

- Confirm both production web OAuth clients in Google Auth Platform, their parent projects, callbacks, External audience and In production state, Data Access registration, and approved branding. Confirm the equivalent QA clients are separate and never demonstrate using production customer data. A Pub/Sub topic's project name does not prove the OAuth client's parent project.
- Capture the reduced Gmail authorization request and returned non-secret scope names from a fresh QA grant. A still-valid old token and a project-wide prior grant are insufficient evidence. Verify refresh, polling and push sync, attachments, Inbox replies and Trash. Verify Prospect AI with a mock provider and replayed DSN, without sending a campaign. When ready for live QA, follow the established on-demand QA procedure.
- Document the production AI processor and endpoint, organization and project settings, API training and data-sharing controls, endpoint retention and abuse-monitoring rules, human access, and deletion process. The app uses OpenAI-style chat completions for inference. Gmail context may reach the provider when configured Suggest mode generates a draft, without a separate click for each message. Relevant imported listing context may also reach the provider. API requests alone do not establish the organization's contract, retention, or data-sharing settings.
- Review Gmail use by feature against current Google Workspace permitted-use and Gmail anti-abuse policies. Show direct customer value, user authorization, data minimization, workspace scoping, and the compliance controls for consented outreach. Obtain Google's decision on the disclosed outreach use and applicable transfer terms. Consent, suppression, rate limits and marketing holds do not establish Google's verification decision.
- Verify practice matches the privacy policy for retention of synced messages, imported listings and public links after disconnect, support access, incident access, and deletion requests. Keep the connection disclosures and policy synchronized across languages.

## Owner check for OpenAI API data controls

Use the OpenAI API Platform organization and project that own the production key. A ChatGPT workspace's controls do not establish API project settings. Record settings privately, without copying keys, customer prompts or organization identifiers into the PR.

1. Open **Settings → Organization → Data controls → Sharing**. Check whether sharing inputs and outputs, evaluations, and fine-tuning data is disabled for the production project. If a setting is inherited, record its effective organization and project state. Check separately for any voluntary Playground feedback or other sharing paths used by staff.
2. In **Data controls**, check the effective retention setting for the actual production project. Record whether standard abuse monitoring applies or whether Modified Abuse Monitoring or Zero Data Retention is approved and enabled. If the page is unavailable, have the organization owner check or request written confirmation from OpenAI. Do not infer an approval from the presence of an API key.
3. Compare the current OpenAI data-control table for Chat Completions with the project setting. Distinguish abuse-monitoring logs from application-state storage and model-training use. Record applicable exceptions, contractual terms and the date verified. Document the same distinction for any additional endpoint processing Google-derived text.
4. Keep the record with the verification evidence. If any sharing or retention setting conflicts with the intended disclosure, report it for approval before changing the organization's settings or submitting to Google.

## Restricted-scope security assessment

Plan for Google's designated restricted-scope security assessment. Gmail content is stored server-side and conversation context can be sent to an inference processor. The documented device-only handling exception does not fit this design. Internal-only Workspace apps and personal, limited-use or testing configurations have separate verification exceptions or limits. Those are not evidence of an exemption for an external public release. Branding approval does not satisfy the assessment. Ask Google's verification team to confirm the applicable assessment framework, tier, renewal cadence and any exception in writing.

Use the assessment route designated by Google. If Google offers a lower-cost assessment path for the assigned tier, use that option and compare written quotes from eligible assessors for the initial review, remediation retest and renewal. Ask whether existing security evidence can be reused. A self-review is useful preparation and only satisfies the requirement if Google explicitly accepts it for this project. Pricing is provider- and scope-dependent. No assessor, quote, tier or exemption has been verified for WhachatCRM. No payment or service enrollment is needed to prepare the evidence above.

- [Google restricted-scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
- [Google Workspace API user data and developer policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy)
- [App Defense Alliance CASA tiers](https://appdefensealliance.dev/casa/casa-tiers)
- [OpenAI API data controls](https://platform.openai.com/docs/guides/your-data)
