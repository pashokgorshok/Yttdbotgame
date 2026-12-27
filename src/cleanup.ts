// Разделы админки «Чистка» и «Норма»
import { Env, MemberRecord, RoleBooking, RoleId } from './types';
import { ROLES } from './yttdData';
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

/** Ищем участника, записанного на роль: по ID, @username или имени */
function findMember(booking: RoleBooking, members: MemberRecord[]): MemberRecord | undefined {
  if (booking.holderId) return members.find((m) => m.id === booking.holderId);
  const h = (booking.holder || '').trim().toLowerCase();
  if (!h) return undefined;
  if (h.startsWith('@')) return members.find((m) => m.username?.toLowerCase() === h.slice(1));
  if (/^\d+$/.test(h)) return members.find((m) => m.id === Number(h));
  const byName = members.filter((m) => m.name.toLowerCase() === h);
  if (byName.length === 1) return byName[0];
  return members.find((m) => m.username?.toLowerCase() === h);
}

export async function renderCleanup(
  env: Env,
  userId: number,
  msgId: number | undefined,
  weeksAgo: number
): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  const session = await global.getAdminSession(userId);
  const back: InlineButton[] = [{ text: '⬅️ В терминал', callback_data: 'adm:home' }];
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
  const bookings = await global.getRoleBookings();

  let total = 0;
  let passed = 0;
  const mark = (count: number) => {
    if (!norm) return `${count} сообщ.`;
    total += 1;
    if (count >= norm) passed += 1;
    return `${count >= norm ? '✅' : '❌'} ${count}/${norm}`;
  };

  const withRole = new Set<number>();
  const roleLines = (Object.keys(ROLES) as RoleId[]).map((id) => {
    const role = ROLES[id];
    const b = bookings[id];
    const title = `${role.emoji} <b>${esc(role.name)}</b>`;
    if (b.status === 'free') return `${title} — свободна`;

    const member = findMember(b, members);
    if (member) withRole.add(member.id);
    const who = esc(b.holder || member?.name || 'не указано, кто');
    if (b.status === 'reserved') return `${title} — 🌚 бронь: <i>${who}</i>`;

    if (!b.holder && !member) return `${title} — занята, но не указано кем`;
    const note = member ? '' : ' (в чате не найден)';
    return `${title} — <i>${who}</i>${note}: ${mark(member ? counts[String(member.id)] || 0 : 0)}`;
  });

  const others = members
    .filter((m) => !withRole.has(m.id))
    .map((m) => ({ m, count: counts[String(m.id)] || 0 }))
    .sort((a, b) => a.count - b.count);
  const otherLines = others.map(
    ({ m, count }) => `• ${esc(m.name.slice(0, 32))}: ${mark(count)}`
  );
  const shown = otherLines.slice(0, 40);
  if (otherLines.length > shown.length) {
    shown.push(`<i>…и ещё ${otherLines.length - shown.length}</i>`);
  }

  let summary = '⚠️ Норма не задана (раздел «📌 Норма»).';
  if (norm) {
    if (total === 0) summary = 'Проверять пока некого.';
    else if (passed === total) summary = `✅ <b>Норму набрали все (${total})</b>`;
    else summary = `❌ <b>Набрали ${passed} из ${total}</b>`;
  }

  const text =
    `╔══ 🧹 <b>ЧИСТКА</b> ══╗\n` +
    `📅 Неделя: <b>${week.label}</b> (пн–вс, МСК)${weeksAgo === 0 ? ' · ещё идёт' : ''}\n` +
    `📌 Норма: <b>${norm || '—'}</b>\n${summary}\n\n` +
    `<b>Роли:</b>\n${roleLines.join('\n')}\n\n` +
    `<b>Участники без роли:</b>\n${shown.join('\n') || '<i>нет</i>'}`;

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
  buttons.push([{ text: '⬅️ В терминал', callback_data: 'adm:home' }]);

  if (msgId) await editMsg(env.BOT_TOKEN, userId, msgId, text, buttons);
  else await sendMsg(env.BOT_TOKEN, userId, text, buttons);
}
