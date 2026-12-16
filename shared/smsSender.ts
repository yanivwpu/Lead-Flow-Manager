export function smsEligible(n: {
  phoneNumber: string;
  capabilities?: { sms?: boolean };
}) {
  return (
    n.capabilities?.sms === true && /^\+[1-9]\d{6,14}$/.test(n.phoneNumber)
  );
}
export function smsInboundReady(
  n: {
    phoneNumber: string;
    capabilities?: { sms?: boolean };
    smsUrl?: string | null;
    smsMethod?: string | null;
    smsApplicationSid?: string | null;
  },
  url: string,
) {
  return (
    smsEligible(n) &&
    n.smsMethod === "POST" &&
    n.smsUrl === url &&
    !n.smsApplicationSid
  );
}
export function smsStopped(text: string) {
  return /^(?:stop|stopall|unsubscribe|cancel|end|quit|revoke|opt[ -]?out|baja|salir|הסר|הסרה)[.!]?$/i.test(
    text.trim(),
  );
}
