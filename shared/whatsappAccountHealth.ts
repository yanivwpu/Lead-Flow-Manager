export type WhatsAppHealthState =
  | "operational"
  | "verification_pending"
  | "restricted"
  | "disabled"
  | "reconnection_required"
  | "disconnected"
  | "unavailable";

export type WhatsAppHealthObservation = {
  state: WhatsAppHealthState;
  reason: string | null;
};

export type WhatsAppHealthRecord = WhatsAppHealthObservation & {
  connectionKey: string;
  credentialKey: string;
  observedAt: string;
  changedAt: string;
  lastSuccessfulCheckAt: string | null;
  lastAttemptAt: string | null;
  lastAttemptCredentialKey: string | null;
  temporarilyUnavailable: boolean;
};

export function blocksWhatsAppSending(state: WhatsAppHealthState, reason?: string | null): boolean {
  return state === "disabled" || (state === "restricted" && reason !== "LIMITED") ||
    state === "reconnection_required";
}

type GraphHealthEntity = {
  id?: string;
  entity_type?: string;
  can_send_message?: string;
  errors?: Array<{ error_code?: number }>;
};

export function classifyWhatsAppGraphHealth(
  result: {
    error?: { code?: number };
    health_status?: { can_send_message?: string; entities?: GraphHealthEntity[] };
    code_verification_status?: string;
  },
  ok: boolean,
  expected?: { wabaId: string; phoneId: string },
): WhatsAppHealthObservation {
  const code = result?.error?.code;
  if (code === 190) return { state: "reconnection_required", reason: "190" };
  if (code === 131031) return { state: "restricted", reason: "131031" };
  if (ok && result?.health_status) {
    const entities = Array.isArray(result.health_status.entities) ? result.health_status.entities : [];
    if (expected && (!entities.some((entity) => entity?.entity_type === "WABA" && entity.id === expected.wabaId) ||
      !entities.some((entity) => entity?.entity_type === "PHONE_NUMBER" && entity.id === expected.phoneId))) {
      return { state: "unavailable", reason: null };
    }
    const status = result.health_status.can_send_message;
    if (status === "BLOCKED") {
      const blocked = entities.filter((entity) => entity?.can_send_message === "BLOCKED");
      if (entities.length && !blocked.length) return { state: "unavailable", reason: null };
      const merchantBlock = blocked.find((entity) => entity.entity_type !== "APP");
      const code = merchantBlock?.errors?.[0]?.error_code;
      return {
        state: "restricted",
        reason: Number.isSafeInteger(code) ? `BLOCKED (${code})` :
          blocked.length && !merchantBlock ? "APP_BLOCKED" : "BLOCKED",
      };
    }
    if (status === "AVAILABLE") return { state: "operational", reason: null };
    if (result.code_verification_status === "NOT_VERIFIED") {
      return { state: "verification_pending", reason: "NOT_VERIFIED" };
    }
    if (status === "LIMITED") return { state: "restricted", reason: status };
  }
  return { state: "unavailable", reason: null };
}

export function parseWhatsAppHealthSignals(body: unknown, appId?: string) {
  const payload = body as {
    object?: string;
    entry?: Array<{ id?: string; time?: number; changes?: Array<{
      field?: string;
      value?: {
        event?: string;
        phone_number_id?: string;
        metadata?: { phone_number_id?: string };
        waba_info?: { waba_id?: string; partner_app_id?: string };
        ban_info?: { waba_ban_state?: string };
        restriction_info?: Array<{ restriction_type?: string; expiration?: number }>;
      };
    }> }>;
  } | null;
  const signals: Array<{ wabaId: string; phoneId?: string; time: number | null; observation?: WhatsAppHealthObservation }> = [];
  if (payload?.object !== "whatsapp_business_account" || !Array.isArray(payload.entry)) return signals;
  for (const entry of payload.entry) {
    if (typeof entry?.id !== "string" || !/^\d+$/.test(entry.id) || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const value = change?.value;
      if (change?.field !== "account_update" || !value) continue;
      const event = value.event;
      const appUninstalled = event === "PARTNER_APP_UNINSTALLED" &&
        !!appId && value.waba_info?.partner_app_id === appId;
      const partnerEvent = event === "PARTNER_ADDED" || event === "PARTNER_REMOVED" || appUninstalled;
      const partnerWabaId = value.waba_info?.waba_id;
      const legacyPhoneId = value.phone_number_id ?? value.metadata?.phone_number_id;
      const legacyRemoval = event === "PARTNER_REMOVED" && partnerWabaId == null &&
        typeof legacyPhoneId === "string" && /^\d+$/.test(legacyPhoneId);
      const wabaId = partnerEvent && !legacyRemoval ? partnerWabaId : entry.id;
      if (typeof wabaId !== "string" || !/^\d+$/.test(wabaId)) continue;
      if (!partnerEvent && value.waba_info?.waba_id && value.waba_info.waba_id !== wabaId) continue;
      const ban = value.ban_info?.waba_ban_state;
      let observation: WhatsAppHealthObservation | undefined;
      if ((event === "DISABLED_UPDATE" && ban === "DISABLE") || event === "ACCOUNT_DELETED") {
        observation = { state: "disabled", reason: ban === "DISABLE" ? "DISABLE" : "ACCOUNT_DELETED" };
      } else if (event === "PARTNER_REMOVED" || appUninstalled) {
        observation = { state: "reconnection_required", reason: event };
      } else if (event === "ACCOUNT_RESTRICTION" && Array.isArray(value.restriction_info)) {
        const restriction = value.restriction_info.find((item) =>
          (item?.restriction_type === "RESTRICTED_BIZ_INITIATED_MESSAGING" ||
            item?.restriction_type === "RESTRICTED_CUSTOMER_INITIATED_MESSAGING") &&
          (item.expiration == null || item.expiration * 1000 > Date.now()));
        if (restriction) observation = { state: "restricted", reason: restriction.restriction_type ?? null };
      } else if (ban !== "REINSTATE" && ![
        "ACCOUNT_RESTRICTION", "ACCOUNT_VIOLATION", "PARTNER_ADDED",
      ].includes(event ?? "")) {
        continue;
      }
      const time = typeof entry.time === "number" && entry.time > 0 && entry.time <= 8_640_000_000_000
        ? entry.time * 1000 : null;
      signals.push({ wabaId, phoneId: legacyRemoval ? legacyPhoneId : undefined, time, observation });
    }
  }
  return signals;
}
