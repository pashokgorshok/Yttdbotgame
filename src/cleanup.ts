// Разделы админки «Чистка» и «Норма»
import { Env, MemberRecord } from './types';
import { getChar } from './yttdData';
import { InlineButton, editMsg, esc, sendMsg } from './telegram';

/** Неделя считается с понедельника по воскресенье по Москве (UTC+3) */
const TZ_OFFSET_MS = 3 * 60 * 60 * 1000;

export function getWeek(weeksAgo = 0, now = Date.now()): { key: string; label: string } {
  const d = new Date(now + TZ_OFFSET_MS);
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  const monday = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday - 7 * weeksAgo)
  );
  const sunday = new Date(monday.getTime() + 6 * 24 * 60 * 60 * 1000);
  const fmt = (x: Date) =>
    `${String(x.getUTCDate()).padStart(2, '0')}.${String(x.getUTCMonth() + 1).padStart(2, '0')}`;
  return { key: monday.toISOString().slice(0, 10), label: `${fmt(monday)} – ${fmt(sunday)}` };
}

export async function renderCleanup(
  env: Env,
  userId: number,
  msgId: number | undefined,
  weeksAgo: number
): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  const session = await global.getAdminSession(userId);
  const back: InlineButton[] = [
    { text: '⬅️ Назад', callback_data: 'adm:back' },
    { text: '🖥 В терминал', callback_data: 'adm:home' },
  ];
  const show = async (text: string, buttons: InlineButton[][]) => {
    if (msgId) await editMsg(env.BOT_TOKEN, userId, msgId, text, buttons);
    else await sendMsg(env.BOT_TOKEN, userId, text, buttons);
  };

  const chatId = session.selectedChatId;
  if (!chatId) {
    await show('⚠️ Сначала привяжите и выберите чат.', [back]);
    return;
  }

  const norm = (await global.getChatSettings(chatId)).weeklyNorm || 0;
  const week = getWeek(weeksAgo);
  const { members, counts } = await global.getWeekActivity(chatId, week.key);

  // Роли-персонажи, выбранные участниками через бота (включая кастомных)
  const favChars = await global.getFavoriteChars();
  const customChars = await global.getCustomChars();

  let total = 0;
  let passed = 0;
  const mark = (count: number) => {
    if (!norm) return `${count} сообщ.`;
    total += 1;
    if (count >= norm) passed += 1;
    return `${count >= norm ? '✅' : '❌'} ${count}/${norm}`;
  };

  const line = (m: MemberRecord, withChar: boolean): string => {
    const count = counts[String(m.id)] || 0;
    const who = m.username ? `@${esc(m.username)}` : esc(m.name.slice(0, 32));
    if (withChar) {
      const ch = getChar(favChars[String(m.id)], customChars);
      return `${ch.emoji} <b>${esc(ch.name)}</b> — ${who}: ${mark(count)}`;
    }
    return `• ${who}: ${mark(count)}`;
  };

  // С персонажем — сверху (сортировка по активности), без — ниже
  const withChar = members
    .filter((m) => favChars[String(m.id)])
    .map((m) => ({ m, count: counts[String(m.id)] || 0 }))
    .sort((a, b) => a.count - b.count);
  const withoutChar = members
    .filter((m) => !favChars[String(m.id)])
    .map((m) => ({ m, count: counts[String(m.id)] || 0 }))
    .sort((a, b) => a.count - b.count);

  const charLines = withChar.map(({ m }) => line(m, true));
  const otherLines = withoutChar.map(({ m }) => line(m, false));
  const shownChars = charLines.slice(0, 25);
  if (charLines.length > shownChars.length) {
    shownChars.push(`<i>…и ещё ${charLines.length - shownChars.length}</i>`);
  }
  const shown = otherLines.slice(0, 25);
  if (otherLines.length > shown.length) {
    shown.push(`<i>…и ещё ${otherLines.length - shown.length}</i>`);
  }

  let summary = '⚠️ Норма не задана (раздел «📌 Норма»).';
  if (norm) {
    if (total === 0) summary = 'Проверять пока некого.';
    else if (passed === total) summary = `✅ <b>Норму набрали все (${total})</b>`;
    else summary = `❌ <b>Норму набрали ${passed} из ${total}</b>`;
  }

  const text =
    `╔══ 🧹 <b>ЧИСТКА</b> ══╗\n` +
    `📅 Неделя: <b>${week.label}</b> (пн–вс, МСК)${weeksAgo === 0 ? ' · ещё идёт' : ''}\n` +
    `📌 Норма: <b>${norm ? `${norm} сообщений` : '—'}</b>\n${summary}\n\n` +
    `<b>🎭 Роли-персонажи (выбор в боте):</b>\n${shownChars.join('\n') || '<i>никто ещё не выбрал персонажа (/char в ЛС бота)</i>'}\n\n` +
    `<b>Без персонажа:</b>\n${shown.join('\n') || '<i>нет</i>'}`;

  await show(text, [
    [
      { text: `${weeksAgo === 0 ? '• ' : ''}Эта неделя`, callback_data: 'adm:clean:0' },
      { text: `${weeksAgo === 1 ? '• ' : ''}Прошлая`, callback_data: 'adm:clean:1' },
    ],
    [{ text: '🎭 Изменить роли', callback_data: 'adm:roles' }],
    back,
  ]);
}

export async function renderNorm(env: Env, userId: number, msgId?: number): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  const session = await global.getAdminSession(userId);
  const chatId = session.selectedChatId;
  const norm = chatId ? (await global.getChatSettings(chatId)).weeklyNorm || 0 : 0;

  const text = chatId
    ? `📌 <b>Норма за неделю</b>\n\nСейчас: <b>${norm ? `${norm} сообщений` : 'не задана'}</b>\n` +
      `<i>Показывается внизу /rules.</i>`
    : '⚠️ Сначала привяжите и выберите чат.';

  const buttons: InlineButton[][] = chatId
    ? [
        [
          { text: '−50', callback_data: 'adm:nd:-50' },
          { text: '−10', callback_data: 'adm:nd:-10' },
          { text: '+10', callback_data: 'adm:nd:10' },
          { text: '+50', callback_data: 'adm:nd:50' },
        ],
        [{ text: '✍️ Ввести число', callback_data: 'adm:norm_ask' }],
        [{ text: '🗑 Убрать норму', callback_data: 'adm:norm_off' }],
      ]
    : [];
  buttons.push([
    { text: '⬅️ Назад', callback_data: 'adm:back' },
    { text: '🖥 В терминал', callback_data: 'adm:home' },
  ]);

  if (msgId) await editMsg(env.BOT_TOKEN, userId, msgId, text, buttons);
  else await sendMsg(env.BOT_TOKEN, userId, text, buttons);
}
