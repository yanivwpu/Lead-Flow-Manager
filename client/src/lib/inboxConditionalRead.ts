// A validator belongs to the exact authorized snapshot, never to optimistic
// cache entries or a different account's query. Weak keys allow cache eviction.
const inboxValidators = new WeakMap<object, string>();

export function inboxReadHeaders(snapshot: object | undefined, diagnostics: boolean) {
  const headers = new Headers();
  if (diagnostics) headers.set("X-CRM-Diagnostics", "1");
  const validator = snapshot && inboxValidators.get(snapshot);
  if (validator) {
    headers.set("If-None-Match", validator);
    // Preserve conditional validation even when Fetch bypasses its HTTP cache.
    headers.set("Cache-Control", "max-age=0");
  }
  return headers;
}

export function rememberInboxValidator(snapshot: object, validator: string | null) {
  if (validator && /^(?:W\/)?"[a-zA-Z0-9+/_=-]{1,128}"$/.test(validator)) {
    inboxValidators.set(snapshot, validator);
  }
}
