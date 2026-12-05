const e164 = /^\+[1-9][0-9]{7,14}$/;
const providerNumber = /^(?:whatsapp:)?(\+?[1-9][0-9]{7,14})$/i;

/** This module is installed only in the isolated QA artifact. Missing or malformed configuration denies every send. */
export function assertQaPhoneRecipient(recipient: string, configured = process.env.RGE_QA_ALLOWED_PHONE_RECIPIENTS): void {
  const entries = configured?.split(",").map((entry) => entry.trim()) ?? [];
  const number = providerNumber.exec(recipient)?.[1];
  const canonical = number && (number.startsWith("+") ? number : "+" + number);
  if (!canonical || !entries.length || entries.some((entry) => !e164.test(entry)) || !entries.includes(canonical)) {
    throw new Error("rge_qa_recipient_blocked");
  }
}
