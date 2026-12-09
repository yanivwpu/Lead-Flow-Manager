export type MarketingBlockReason =
  | "releaseHold"
  | "pilotSetup"
  | "workspaceRestricted"
  | "testSetup"
  | "connectMailbox"
  | "verifyAddress"
  | "reconnectMailbox"
  | "reviewQueue"
  | "unsubscribeSetup"
  | "prospectAccess"
  | "workspaceActivation"
  | "unavailable";

export type MarketingEligibility =
  | { status: "active"; mode: "pilot" | "test" }
  | { status: "disabled" | "actionRequired"; reason: MarketingBlockReason };
