export interface TgUser {
  id: number;
  is_bot?: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TgChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
}

export interface TgMessage {
  message_id: number;
  from?: TgUser;
  chat: TgChat;
  text?: string;
  forward_from?: TgUser;
  forward_origin?: {
    type: string;
    sender_user?: TgUser;
  };
  reply_to_message?: TgMessage;
  new_chat_members?: TgUser[];
  left_chat_member?: TgUser;
}

export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
}

export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export function esc(text: string | undefined | null): string {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function userLink(id: number, name: string): string {
  return `<a href="tg://user?id=${id}">${esc(name)}</a>`;
}

export async function tgCall<T = any>(
  token: string,
  method: string,
  payload: Record<string, unknown> = {}
): Promise<{ ok: boolean; result?: T; description?: string; error_code?: number }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return (await res.json()) as any;
  } catch (err) {
    return { ok: false, description: String(err) };
  }
}

export async function sendMsg(
  token: string,
  chatId: number | string,
  text: string,
  buttons?: InlineButton[][]
): Promise<TgMessage | null> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  };
  if (buttons && buttons.length > 0) {
    payload.reply_markup = { inline_keyboard: buttons };
  }
  const res = await tgCall<TgMessage>(token, 'sendMessage', payload);
  return res.ok && res.result ? res.result : null;
}

export async function editMsg(
  token: string,
  chatId: number | string,
  messageId: number,
  text: string,
  buttons?: InlineButton[][]
): Promise<boolean> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  };
  if (buttons) {
    payload.reply_markup = { inline_keyboard: buttons };
  }
  const res = await tgCall(token, 'editMessageText', payload);
  return res.ok;
}

export async function answerCb(
  token: string,
  callbackQueryId: string,
  text?: string,
  showAlert = false
): Promise<void> {
  await tgCall(token, 'answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text,
    show_alert: showAlert,
  });
}

export async function deleteMsg(
  token: string,
  chatId: number,
  messageId: number
): Promise<void> {
  await tgCall(token, 'deleteMessage', {
    chat_id: chatId,
    message_id: messageId,
  });
}

/** Пересылка любого типа сообщения (текст, фото, стикер, гифка, голос) */
export async function forwardMsg(
  token: string,
  fromChatId: number,
  messageId: number,
  toChatId: number | string
): Promise<boolean> {
  const res = await tgCall(token, 'forwardMessage', {
    chat_id: toChatId,
    from_chat_id: fromChatId,
    message_id: messageId,
  });
  return res.ok;
}

export async function isTgChatAdmin(
  token: string,
  chatId: number,
  userId: number
): Promise<boolean> {
  const res = await tgCall<{ status: string }>(token, 'getChatMember', {
    chat_id: chatId,
    user_id: userId,
  });
  if (!res.ok || !res.result) return false;
  return res.result.status === 'creator' || res.result.status === 'administrator';
}
