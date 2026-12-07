/**
 * Facebook Page picker authorization copy + Publish listings placement.
 * Run: npx tsx tests/facebook-page-picker-copy.test.ts
 */
import en from "../client/src/locales/en.json";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { join } from "path";

function run(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (err) {
    console.error(`✗ ${name}`);
    throw err;
  }
}

const wizard = readFileSync(
  join(process.cwd(), "client/src/components/ConnectMetaFbIgWizard.tsx"),
  "utf8",
);
const bp = readFileSync(
  join(process.cwd(), "client/src/components/settings/BusinessProfileSettings.tsx"),
  "utf8",
);
const agent = readFileSync(
  join(process.cwd(), "client/src/components/agentPage/PublicAgentPageSettingsCard.tsx"),
  "utf8",
);

run("explains authorized-only Page list and missing-Page recovery", () => {
  assert.ok(wizard.includes("Only Facebook Pages authorized for WhachatCRM appear here."));
  assert.ok(wizard.includes("Missing a Page?"));
  assert.ok(wizard.includes("Authorize additional Facebook Pages"));
  assert.match(wizard, /facebookDiscovery\.\$\{issue\}/);
  assert.match(en.integrationSettings.facebookDiscovery.noPages, /no authorized Pages/);
  assert.ok(wizard.includes("All current and future Pages"));
  assert.ok(wizard.includes("Granting access to multiple Pages does not connect all of them"));
  assert.ok(wizard.includes("Showing {pages.length} authorized Page"));
});

run("explains personal Facebook login versus Page Messenger before authorization", () => {
  assert.match(wizard, /t\("integrationSettings.facebookPageRequired"\)/);
  assert.equal(en.integrationSettings.facebookPageRequired, "A Facebook Page is required for Messenger");
  assert.ok(en.integrationSettings.facebookPageHelp.includes("messages sent to your selected Facebook Page"));
  assert.ok(en.integrationSettings.facebookPageHelp.includes("not messages sent to your personal profile"));
  assert.match(wizard, /t\("integrationSettings.facebookPageHelp"\)/);
  assert.match(wizard, /t\("integrationSettings.facebookReturn"\)/);
  assert.ok(en.integrationSettings.facebookReturn.includes("After creating your Page, return here"));
  // Verify the complete trusted destination, not a URL substring.
  assert.match(
    wizard,
    /^const FACEBOOK_PAGE_CREATE_URL = "https:\/\/www\.facebook\.com\/pages\/create";$/m,
  );
  assert.ok(wizard.includes("data-testid=\"link-create-facebook-page-idle\""));
  assert.ok(wizard.includes("data-testid=\"link-create-facebook-page-empty\""));
  assert.ok(wizard.includes("data-testid=\"link-create-facebook-page-missing\""));
  assert.ok(wizard.includes('target="_blank"'));
  assert.ok(wizard.includes('rel="noopener noreferrer"'));
  assert.ok(wizard.includes("{isFacebook && ("));
  assert.match(wizard, /handleConnect\(discoveryIssues\.includes\("declinedPermissions"\)\)/);
  assert.ok(wizard.includes("data-testid=\"button-connect-meta-oauth\""));
});

run("does not claim WhachatCRM detects all managed Pages", () => {
  assert.equal(wizard.toLowerCase().includes("all pages you manage"), false);
  assert.equal(wizard.toLowerCase().includes("every page you manage"), false);
});

run("Publish listings publicly is removed from generic Business Profile", () => {
  assert.equal(bp.includes("Publish listings publicly"), false);
  assert.equal(bp.includes("publish-listings-publicly-toggle"), false);
});

run("Publish listings publicly lives on RGE Public Agent Page settings", () => {
  assert.match(agent, /t\("rgeAgent.publishListings"\)/);
  assert.equal(en.rgeAgent.publishListings, "Publish listings publicly");
  assert.match(agent, /publish-listings-publicly-toggle/);
  assert.match(agent, /publishListingsPublicly/);
});

console.log("\nAll facebook-page-picker-copy tests passed.");
