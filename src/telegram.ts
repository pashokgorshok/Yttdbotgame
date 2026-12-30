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
  caption?: string;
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
  edited_message?: TgMessage;
  callback_query?: TgCallbackQuery;
}

export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

/** Лимит Telegram на длину текстового сообщения (подстраховка на multibyte) */
export const MAX_MESSAGE_LEN = 4000;
/** Лимит Telegram на длину callback_data в байтах */
export const MAX_CALLBACK_BYTES = 60;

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

export function shortCallback(text: string, maxBytes = MAX_CALLBACK_BYTES): string {
  let out = '';
  let bytes = 0;
  for (const ch of text) {
    const size = new TextEncoder().encode(ch).length;
    if (bytes + size > maxBytes) break;
    out += ch;
    bytes += size;
  }
  return out;
}

/** Режет длинный HTML-текст на части, не разрывая теги и(entity) строки */
export function splitMessage(text: string, limit = MAX_MESSAGE_LEN): string[] {
  if (text.length <= limit) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < limit / 2) cut = limit;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * Единый вызов Telegram Bot API:
 * таймаут 12с, чтобы зависший запрос не блокировал очередь Durable Object,
 * и разбор ошибок HTTP (в т.ч. HTML-ответов), чтобы res.json() не бросал.
 */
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
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, error_code: res.status, description: body.slice(0, 200) || res.statusText };
    }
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
  // При ошибке HTML-парсинга (неэкранированный текст) пробуем отправить без parse_mode
  const sendOnce = async (body: string, html: boolean) => {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text: body,
      link_preview_options: { is_disabled: true },
    };
    if (html) payload.parse_mode = 'HTML';
    if (buttons && buttons.length > 0) {
      payload.reply_markup = { inline_keyboard: buttons };
    }
    const res = await tgCall<TgMessage>(token, 'sendMessage', payload);
    return res.ok && res.result ? res.result : null;
  };

  let last: TgMessage | null = null;
  const chunks = splitMessage(text);
  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    const body = chunks[i];
    let sent = await sendOnce(body, true);
    if (!sent && body.includes('<')) sent = await sendOnce(body, false);
    if (!sent) return null;
    last = sent;
    if (!isLast) await new Promise((r) => setTimeout(r, 30));
  }
  return last;
}

export async function editMsg(
  token: string,
  chatId: number | string,
  messageId: number | undefined,
  text: string,
  buttons?: InlineButton[][]
): Promise<boolean> {
  // Если сообщение не редактируется (нет msgId или слишком старое) — шлём новое
  if (!messageId) {
    return (await sendMsg(token, chatId, text, buttons)) !== null;
  }
  const editOnce = async (body: string, html: boolean) => {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      message_id: messageId,
      text: body,
      link_preview_options: { is_disabled: true },
    };
    if (html) payload.parse_mode = 'HTML';
    if (buttons) payload.reply_markup = { inline_keyboard: buttons };
    return (await tgCall(token, 'editMessageText', payload)).ok;
  };

  const chunks = splitMessage(text);
  if (chunks.length > 1) {
    // Длинный текст нельзя отредактировать целиком — отправляем частями
    let ok = true;
    for (const chunk of chunks) {
      if (!(await sendMsg(token, chatId, chunk, undefined))) ok = false;
    }
    return ok;
  }
  const body = chunks[0];
  const first = await tgCall<{ description?: string }>(token, 'editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text: body,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
  });
  if (first.ok) return true;
  // «message is not modified» — это успех, текст уже такой же
  if (first.description?.includes('message is not modified')) return true;
  if (body.includes('<') && (await editOnce(body, false))) return true;
  return (await sendMsg(token, chatId, body, buttons)) !== null;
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
): Promise<boolean> {
  const res = await tgCall(token, 'deleteMessage', {
    chat_id: chatId,
    message_id: messageId,
  });
  return res.ok;
}

/** Пересылка любого типа сообщения (текст, фото, стикер, гифка, голос) */
export async function forwardMsg(
  token: string,
  fromChatId: number,
  messageId: number,
  toChatId: number | string
): Promise<boolean> {
  let res = await tgCall(token, 'copyMessage', {
    chat_id: toChatId,
    from_chat_id: fromChatId,
    message_id: messageId,
  });
  if (res.ok) return true;
  // Если копирование не сработало — пробуем обычную пересылку
  res = await tgCall(token, 'forwardMessage', {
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

/** Последние N сообщений чата (для /purge) */
export async function getChatHistory(
  token: string,
  chatId: number,
  limit: number
): Promise<number[]> {
  const hist = await tgCall<{ message_id: number }[]>(token, 'getChatHistory', {
    chat_id: chatId,
    limit,
  });
  return hist.ok && Array.isArray(hist.result)
    ? hist.result.map((m) => m.message_id)
    : [];
}
