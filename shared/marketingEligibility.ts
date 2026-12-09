export const MARKETING_COMPLIANCE_VERSION = "2026-12-v1";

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
  | { status: "active"; mode: "pilot" | "test" | "production-workspace" }
  | { status: "disabled" | "actionRequired"; reason: MarketingBlockReason };

export type WorkspaceMarketingUsage = {
  daily: number;
  monthly: number;
  dailyAccepted: number;
  monthlyAccepted: number;
  dailyLimit: number;
  monthlyLimit: number | null;
  mailboxHourlyLimit: number;
};

export type WorkspaceMarketingState =
  | { available: false }
  | {
      available: true;
      enabled: boolean;
      suspended: boolean;
      acceptedVersion: string | null;
      compliance: { version: string };
      status: "active" | "disabled" | "suspended" | "actionRequired";
      reason: "sender" | "entitlement" | "compliance" | "releaseHold" | "unavailable" | null;
      usage: WorkspaceMarketingUsage;
    };

export type MarketingAdminWorkspace = {
  id: string;
  name: string;
  enabled: boolean;
  suspended: boolean;
  monthlyLimit: number | null;
};

export type MarketingAdminAudit = {
  usage: WorkspaceMarketingUsage;
  attempts: Array<{ id: string; status: string; at: string }>;
  events: Array<{ id: string; actor: string; action: string; reason: string | null; at: string }>;
};

export const PLATFORM_MARKETING_PAUSED = "Platform marketing sending is paused.";
