import type { FacebookDiscoveryIssue } from "@shared/metaPageDiscovery";
import { getMetaGraphApiBase } from "./metaGraphVersion";
import type { MetaPage } from "./metaOAuth";

const PAGE_PERMISSIONS = ["pages_show_list", "pages_manage_metadata", "pages_messaging"];
const BUSINESS_PERMISSION = "business_management";
const MAX_ACCOUNTS_REQUESTS = 50;

interface Permission {
  permission: string;
  status: string;
}

interface TokenDetails {
  app_id?: string;
  type?: string;
  is_valid?: boolean;
  scopes?: string[];
  granular_scopes?: Array<{ scope: string; target_ids?: string[] }>;
}

interface AccountsResponse {
  data?: Array<{
    id?: string;
    name?: string;
    category?: string;
    picture?: { data?: { url?: string } };
    access_token?: string;
  }>;
  paging?: { next?: string; cursors?: { after?: string } };
}

async function readGraph<T>(url: URL, token: string, discoveryDeadline: AbortSignal): Promise<T | undefined> {
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.any([discoveryDeadline, AbortSignal.timeout(8_000)]),
    });
    if (!response.ok) return undefined;
    const body = await response.json() as T & { error?: unknown };
    return body && !body.error ? body : undefined;
  } catch {
    return undefined;
  }
}

interface FacebookPermissionAudit {
  businessManagementOnToken: boolean;
  businessManagementStatus: "granted" | "declined" | "missing" | "unverified";
  granularPageTargetCounts: Partial<Record<string, number>>;
}

export async function discoverFacebookPages(userToken: string): Promise<{
  pages: MetaPage[];
  issues: FacebookDiscoveryIssue[];
  permissionAudit?: FacebookPermissionAudit;
}> {
  const discoveryDeadline = AbortSignal.timeout(25_000);
  const base = getMetaGraphApiBase();
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (!appId || !appSecret) return { pages: [], issues: ["metaFailure"] };

  const debugUrl = new URL(`${base}/debug_token`);
  debugUrl.searchParams.set("input_token", userToken);
  const permissionsUrl = new URL(`${base}/me/permissions`);
  permissionsUrl.searchParams.set("limit", "100");
  const [debug, permissions] = await Promise.all([
    readGraph<{ data?: TokenDetails }>(debugUrl, `${appId}|${appSecret}`, discoveryDeadline),
    readGraph<{ data?: Permission[]; paging?: { next?: string } }>(permissionsUrl, userToken, discoveryDeadline),
  ]);
  const token = debug?.data;
  if (token?.is_valid !== true || token.type !== "USER" || token.app_id !== appId || !Array.isArray(token.scopes)) {
    return { pages: [], issues: ["metaFailure"] };
  }

  const issues = new Set<FacebookDiscoveryIssue>();
  const permissionRows = Array.isArray(permissions?.data) ? permissions.data : [];
  const statuses = new Map(permissionRows.filter(row => typeof row?.permission === "string").map(row => [row.permission, row.status]));
  if (!Array.isArray(permissions?.data) || permissions.paging?.next) issues.add("incomplete");

  const granted = new Set(token.scopes);
  for (const scope of [...PAGE_PERMISSIONS, BUSINESS_PERMISSION]) {
    const status = statuses.get(scope);
    if (status === "declined") {
      issues.add("declinedPermissions");
      granted.delete(scope);
    } else if (!granted.has(scope) || (status && status !== "granted")) {
      issues.add("missingPermissions");
      granted.delete(scope);
    }
  }
  const granularPageGrants = (Array.isArray(token.granular_scopes) ? token.granular_scopes : [])
    .filter(grant => PAGE_PERMISSIONS.includes(grant?.scope) && Array.isArray(grant.target_ids));
  const businessStatus = statuses.get(BUSINESS_PERMISSION);
  const permissionAudit: FacebookPermissionAudit = {
    businessManagementOnToken: token.scopes.includes(BUSINESS_PERMISSION),
    businessManagementStatus: businessStatus === "granted" || businessStatus === "declined" ? businessStatus
      : Array.isArray(permissions?.data) && !permissions.paging?.next ? "missing" : "unverified",
    granularPageTargetCounts: Object.fromEntries(granularPageGrants.map(grant => [grant.scope, grant.target_ids!.length])),
  };

  // A missing business grant can still leave directly managed Pages usable.
  if (PAGE_PERMISSIONS.some(scope => !granted.has(scope))) {
    return { pages: [], issues: [...issues], permissionAudit };
  }

  const targetLists = granularPageGrants.map(grant => new Set(grant.target_ids));
  const accountsUrl = new URL(`${base}/me/accounts`);
  accountsUrl.searchParams.set("fields", "id,name,category,picture,access_token");
  accountsUrl.searchParams.set("limit", "50");

  const pages = new Map<string, MetaPage>();
  const usedCursors = new Set<string>();
  for (let request = 0; request < MAX_ACCOUNTS_REQUESTS; request++) {
    const batch = await readGraph<AccountsResponse>(accountsUrl, userToken, discoveryDeadline);
    if (!Array.isArray(batch?.data)) {
      issues.add(request === 0 ? "metaFailure" : "incomplete");
      break;
    }

    for (const page of batch.data) {
      if (typeof page?.id !== "string" || !/^\d+$/.test(page.id) || typeof page.name !== "string" || !page.name) continue;
      const pageId = page.id;
      if (!targetLists.every(targets => targets.has(pageId))) continue;
      if (typeof page.access_token !== "string" || !page.access_token.trim()) {
        issues.add("incomplete");
        continue;
      }
      pages.set(page.id, {
        id: page.id,
        name: page.name,
        category: typeof page.category === "string" ? page.category : "",
        picture: typeof page.picture?.data?.url === "string" ? page.picture.data.url : undefined,
        accessToken: page.access_token,
      });
    }

    if (!batch.paging?.next) break;
    // Keep credentials on the configured Graph origin and use only the returned cursor.
    const cursor = batch.paging.cursors?.after;
    if (!cursor || usedCursors.has(cursor) || request === MAX_ACCOUNTS_REQUESTS - 1) {
      issues.add("incomplete");
      break;
    }
    usedCursors.add(cursor);
    accountsUrl.searchParams.set("after", cursor);
  }

  if (!pages.size && !issues.size) issues.add("noPages");
  return { pages: [...pages.values()], issues: [...issues], permissionAudit };
}
