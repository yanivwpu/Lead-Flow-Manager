import { agentInquiryLabel } from "./agent/agentPageInquiry";
import { contactHasActiveFollowUp } from "./contactDeletion";
import { getContactDisplayChannel } from "./contactChannelDisplay";
import {
  classifyCrmContactListTab, identityFromWebchatFormSnapshot, isIdentifiedFromWebsiteChat,
  webchatLeadSourceLabel, webchatPublicPhone, webchatSafeDisplayName,
} from "./webchatContactIdentity";

type SourceContact = Parameters<typeof getContactDisplayChannel>[0] &
  Parameters<typeof webchatSafeDisplayName>[0] & {
    id: string; name: string; tag: string; pipelineStage: string;
    avatar?: string | null; hasActiveCampaignEnrollment?: boolean;
    followUp?: string | null; followUpDate?: string | Date | null;
  };

function wireDate(date: string | Date | null | undefined) {
  return date instanceof Date ? date.toISOString() : date ?? null;
}

export function projectCrmContactListRow(contact: SourceContact) {
  const publicPhone = webchatPublicPhone(contact);
  const form = identityFromWebchatFormSnapshot(contact);
  return {
    id: contact.id,
    name: contact.name,
    email: contact.email,
    avatar: contact.avatar && contact.avatar.length <= 2048 && !contact.avatar.startsWith("data:") ? contact.avatar : null,
    tag: contact.tag,
    pipelineStage: contact.pipelineStage,
    createdAt: wireDate(contact.createdAt),
    lastIncomingAt: wireDate(contact.lastIncomingAt),
    hasActiveCampaignEnrollment: contact.hasActiveCampaignEnrollment,
    hasActiveFollowUp: contactHasActiveFollowUp(contact),
    presentation: {
      displayName: webchatSafeDisplayName(contact),
      publicPhone,
      searchEmail: contact.email || form.email || "",
      searchPhone: publicPhone || form.phone || "",
      channel: getContactDisplayChannel(contact),
      tab: classifyCrmContactListTab(contact),
      identifiedFromWebsite: isIdentifiedFromWebsiteChat(contact),
      leadSource: webchatLeadSourceLabel(contact),
      inquiry: agentInquiryLabel(contact) ?? null,
    },
  };
}

export type CrmContactListRow = ReturnType<typeof projectCrmContactListRow>;

export function crmContactListRowMatches(row: CrmContactListRow, search: string) {
  const term = search.trim().toLowerCase();
  return !term || [row.name, row.presentation.displayName, row.presentation.searchEmail, row.presentation.searchPhone]
    .some(value => value.toLowerCase().includes(term));
}
