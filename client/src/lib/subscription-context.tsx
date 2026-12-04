import { createContext, useContext, ReactNode } from "react";
import { useDashboardSubscription } from "./useDashboardSubscription";

interface SubscriptionLimits {
  plan: string;
  planName: string;
  conversationsLimit: number;
  conversationsUsed: number;
  conversationsRemaining: number;
  isLifetimeLimit: boolean;
  maxUsers: number;
  maxWhatsappNumbers: number;
  canSendMessages: boolean;
  emailNotifications: boolean;
  pushNotifications: boolean;
  teamInbox: boolean;
  usageReports: boolean;
  assignmentEnabled: boolean;
  workflowsEnabled: boolean;
  growthEngineEligible?: boolean;
  planOverrideEnabled?: boolean;
  planOverride?: string | null;
  aiBrainEntitlementOverrideEnabled?: boolean;
  aiBrainEntitlementOverrideGrant?: boolean;
  growthEngineEntitlementOverrideEnabled?: boolean;
  growthEngineEntitlementOverrideGrant?: boolean;
  isAtLimit: boolean;
  isInTrial: boolean;
  trialEndsAt: string | null;
  trialDaysRemaining: number;
  effectivePlan?: string;
  effectiveHasAIBrain?: boolean;
  integrationsEnabled: boolean;
  maxWebhooks: number;
  templatesEnabled: boolean;
  conversationUsagePeriodEnd?: string | Date | null;
  conversationUsagePeriodStart?: string | Date | null;
}

interface SubscriptionData {
  limits: SubscriptionLimits & {
    effectivePlan?: string;
    effectiveHasAIBrain?: boolean;
  };
  subscription: {
    plan: string;
    status: string;
    currentPeriodEnd: string | null;
    isShopify?: boolean;
    shopifyBillingTrialDays?: number;
    subscriptionPlan?: string;
    effectivePlan?: string;
    effectiveHasAIBrain?: boolean;
    trialStatus?: string;
    trialStartedAt?: string | null;
    trialEndsAt?: string | null;
    trialDaysRemaining?: number;
    trialIncludesAIBrain?: boolean;
    trialPlan?: string | null;
    upgradeProvider?: "shopify" | "stripe";
    isPaidSubscriber?: boolean;
    showTrialUrgency?: boolean;
    canStartInternalTrial?: boolean;
  } | null;
}

interface SubscriptionContextType {
  data: SubscriptionData | null;
  isLoading: boolean;
  refetch: () => void;
}

const SubscriptionContext = createContext<SubscriptionContextType>({
  data: null,
  isLoading: true,
  refetch: () => {},
});

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { data, isLoading, refetch } = useDashboardSubscription<SubscriptionData>();

  return (
    <SubscriptionContext.Provider value={{ data: data || null, isLoading, refetch }}>
      {children}
    </SubscriptionContext.Provider>
  );
}

export function useSubscription() {
  return useContext(SubscriptionContext);
}
