export type FacebookDiscoveryIssue =
  | "noPages"
  | "missingPermissions"
  | "declinedPermissions"
  | "incomplete"
  | "metaFailure";

export interface MetaPageDisplay {
  id: string;
  name: string;
  category: string;
  picture?: string;
  instagramAccountId?: string;
  instagramUsername?: string;
}
