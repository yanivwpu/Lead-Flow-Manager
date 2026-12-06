import type { Request } from "express";

// Existing platform owner identities. Workspace ownership and team roles do not grant access.
const platformOwnerEmails = new Set(["yanivharamaty@gmail.com", "yahabegood@gmail.com"]);

export function canUseMobileDiagnostics(req: Request): boolean {
  const user = req.user;
  if (!user?.id || !user.emailVerifiedAt || !req.isAuthenticated()) return false;
  return (req.session as { isAdmin?: boolean } | undefined)?.isAdmin === true ||
    platformOwnerEmails.has(user.email.trim().toLowerCase());
}
