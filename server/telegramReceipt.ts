export function telegramReceipt(
  httpOk: boolean,
  body: { ok?: boolean; result?: { message_id?: number } } | null,
) {
  const id = body?.result?.message_id;
  if (
    !httpOk ||
    body?.ok !== true ||
    !Number.isSafeInteger(id) ||
    !id ||
    id < 1
  ) {
    return {
      success: false,
      error:
        "Telegram did not confirm acceptance. Check bot access and the chat before retrying.",
    };
  }
  return { success: true, externalMessageId: String(id) };
}
