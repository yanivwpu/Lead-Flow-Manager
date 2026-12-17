type Identity = {
  workspaceUserId: string;
  emailAddress: string;
  providerAccountId?: string | null;
  provider?: string;
};
export function mayReconnectMailbox(
  expectedId: string | undefined,
  matches: (Identity & { id: string })[],
  next: Identity,
) {
  const current = matches[0];
  return Boolean(
    expectedId &&
    matches.length === 1 &&
    current.id === expectedId &&
    current.workspaceUserId === next.workspaceUserId &&
    current.provider === "gmail" &&
    next.provider === current.provider &&
    current.emailAddress.trim().toLowerCase() ===
      next.emailAddress.trim().toLowerCase() &&
    current.providerAccountId &&
    current.providerAccountId === next.providerAccountId,
  );
}
