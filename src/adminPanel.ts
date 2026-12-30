import {
  AdminRole,
  AdminSession,
  CharacterInfo,
  Env,
  FloorMasterId,
  RoleBooking,
  RoleBookingStatus,
} from './types';
import { CHARACTERS, CLAIM_GROUPS, CLAIM_MARKS, DEFAULT_SETTINGS, FLOOR_MASTERS, ROLES, findChar as findCharById } from './yttdData';
import {
  InlineButton,
  TgMessage,
  answerCb,
  deleteMsg,
  editMsg,
  esc,
  sendMsg,
} from './telegram';
import { renderCleanup, renderNorm } from './cleanup';
import { askGeminiAdmin } from './gemini';

const ROLE_STATUS: Record<RoleBookingStatus, { emoji: string; label: string }> = {
  free: { emoji: '', label: 'Свободно' },
  taken: { emoji: '💍', label: 'Занято' },
  reserved: { emoji: '🌚', label: 'Забронирован' },
  admin: { emoji: '🪡', label: 'Админ' },
};

function statusLabel(status: RoleBookingStatus): string {
  const st = ROLE_STATUS[status];
  return st.emoji ? `${st.emoji} ${st.label}` : st.label;
}

// --- Статусы админ-состава ---
const ROLE_RANK: Record<AdminRole, number> = { mod: 1, admin: 2, owner: 3 };

const ROLE_META: Record<AdminRole, { emoji: string; label: string }> = {
  owner: { emoji: '👑', label: 'Владелец' },
  admin: { emoji: '🛡', label: 'Админ' },
  mod: { emoji: '🧹', label: 'Модератор' },
};

function roleLabel(role: AdminRole): string {
  const m = ROLE_META[role];
  return `${m.emoji} ${m.label}`;
}

/** Проверка минимального статуса админа */
async function hasRole(
  global: DurableObjectStub<import('./globalStore').GlobalStoreDO>,
  userId: number,
  min: AdminRole
): Promise<boolean> {
  const role = await global.getAdminRole(userId);
  return role !== null && ROLE_RANK[role] >= ROLE_RANK[min];
}

/** Краткий гайд по админ-панели (кнопка «❓ Гайд по панели») */
const GUIDE_TEXT =
  `❓ <b>Краткий гайд по терминалу ASUNARO</b>\n\n` +
  `<b>Статусы админ-состава:</b>\n` +
  `👑 <b>Владелец</b> — всё, включая «👥 Доступ» и отключение чатов; статус владельца защищён — его нельзя снять или понизить в боте\n` +
  `🛡 <b>Админ</b> — настройки, игра, рассылки, чистка, норма\n` +
  `🧹 <b>Модератор</b> — бан-лист, объявления, варны, репорты, Gemini\n\n` +
  `<b>Начало работы:</b>\n` +
  `1. Добавьте бота во флуд и сделайте его админом (право «Удаление сообщений»).\n` +
  `2. Напишите в чате <code>/bind</code> — чат привяжется к панели.\n` +
  `3. В «⚙️ Настройки бота» → «💬 Выбрать чат» выберите чат и одобрите допуск.\n` +
  `4. Выдайте доступ составу: «👥 Доступ» → «➕ Выдать доступ» (ID или пересланное сообщение), затем кнопками 👑/🛡/🧹 задайте статус.\n\n` +
  `<b>Частые действия:</b>\n` +
  `• <code>/newgame</code> в чате — набор на игру.\n` +
  `• «📢 Голос Флор-мастера» — объявление в выбранный чат; «📣 Во все чаты» — рассылка всюду.\n` +
  `• «🚫 Бан-лист» — бан по ID или пересланному сообщению нарушителя.\n` +
  `• В чате: ответ <code>/warn</code> — предупреждение (3/3 — сигнал к бану), <code>/warns</code>, <code>/resetwarns</code>, <code>/purge N</code> — удалить N последних сообщений, <code>/info</code> — карточка участника.\n` +
  `• <code>/report</code> в ответ на сообщение — репорт придёт в ЛС всем админам (с самим сообщением). Если в ЛС не ушло — жалоба останется в чате с подсказкой.\n` +
  `• <code>/diag</code> в ЛС бота — самопроверка: токен, вебхук, доставка в ЛС каждому админу (❌ = он не нажимал /start), роли, Gemini; кнопка «📨 Тест репорта» проверяет доставку в один тап.\n\n` +
  `<b>Персонажи и норма:</b>\n` +
  `• Игроки выбирают персонажа через /char в ЛС бота — выбор запоминается и виден в «🧹 Чистка» рядом с активностью, а сигнал о попытке занять роль уходит владельцу роли и вам.\n` +
  `• «🎭 Запись ролей» — все персонажи со статусами (🩸 Жертвы игр · 🔪 Мастера этажей · ✨ Другое): Свободно, 💍 Занято, 🌚 Забронирован, 🪡 Админ. Занятого нельзя выбрать через /char — бот покажет окно «перс занят» и напишет в ЛС тому, кто занял, а если владельца нет — админ-составу. Там же можно добавить своего персонажа.\n` +
  `• «📌 Норма» — недельная норма по сообщениям (пн–вс, МСК), показывается внизу /rules.\n\n` +
  `<b>Чаты:</b>\n` +
  `• «⛔ Отключить навсегда» — бот полностью перестаёт реагировать в этом чате.\n` +
  `• «✉️ Написать в чат» — сообщение от имени админ-состава.\n\n` +
  `<b>Навигация:</b> в любом разделе есть простая кнопка «⬅️ Назад» — она возвращает на предыдущий экран, «🖥 В терминал» — сразу в главное меню.\n\n` +
  `<b>Gemini:</b> «🤖 Спросить Gemini» или <code>/ai</code> в ЛС — ИИ знает всю панель и подскажет, что нажать.`;

export async function renderAdminHome(env: Env, userId: number, editMsgId?: number): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  const chats = await global.listChats();
  const session = await global.getAdminSession(userId);
  const wl = await global.getWhitelistOnly();

  let selectedId = session.selectedChatId;
  if (!selectedId && chats.length > 0) {
    selectedId = chats[0].chatId;
    await global.setAdminSession(userId, { ...session, selectedChatId: selectedId });
  }

  const chat = selectedId ? await global.getChat(selectedId) : null;
  let statusLine = '—';
  let chatInfo = '<i>Чаты ещё не привязаны. Добавьте бота во флуд и напишите там /bind</i>';

  if (chat) {
    const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${chat.chatId}`));
    statusLine = await room.getStatusSummary();
    const fm = FLOOR_MASTERS[chat.settings.floorMaster];
    chatInfo =
      `💬 <b>Чат:</b> ${esc(chat.title)} (<code>${chat.chatId}</code>)\n` +
      `🔐 <b>Статус допуска:</b> ${chat.approved ? '✅ Одобрен' : '⛔ Не одобрен'}\n` +
      `🚫 <b>Чат отключён:</b> ${chat.disabled ? '⚠️ ДА — бот его молча игнорирует' : 'Нет'}\n` +
      `${fm.emoji} <b>Ведущий:</b> ${fm.name}\n` +
      `🎮 <b>Режим:</b> ${chat.settings.mode === 'mafia' ? '🔪 Мафия YTTD' : '🃏 Канон Основная Игра'}\n` +
      `🗳 <b>Голосование:</b> ${chat.settings.openVote ? 'Открытое' : 'Тайное'}\n` +
      `⏱ <b>Таймеры:</b> Ночь ${chat.settings.nightSec}с · День ${chat.settings.daySec}с · Голос ${chat.settings.voteSec}с · Мин. ${chat.settings.minPlayers} чел.\n` +
      `📌 <b>Норма за неделю:</b> ${chat.settings.weeklyNorm || 'не задана'}\n` +
      `📡 <b>Текущая игра:</b> ${statusLine}`;
  }

  const text =
    `╔══ 🖥 <b>ТЕРМИНАЛ ASUNARO · ADMIN</b> ══╗\n` +
    `${chatInfo}\n\n` +
    `🛡 <b>Только одобренные чаты:</b> ${wl ? 'ВКЛ' : 'ВЫКЛ'}`;

  // Главный экран разбит на разделы: настройки вынесены отдельно, чтобы не загромождать терминал
  const buttons: InlineButton[][] = [
    [
      { text: '⚙️ Настройки бота', callback_data: 'adm:settings' },
      { text: '🎮 Управление игрой', callback_data: 'adm:game_ctrl' },
    ],
    [
      { text: '🎭 Запись ролей', callback_data: 'adm:roles' },
      { text: '🧹 Чистка', callback_data: 'adm:clean:0' },
    ],
    [
      { text: '📢 Голос Флор-мастера', callback_data: 'adm:broadcast' },
      { text: '📣 Во все чаты', callback_data: 'adm:broadcast_all' },
    ],
    [
      { text: '🚫 Бан-лист', callback_data: 'adm:bans' },
      { text: '👥 Доступ', callback_data: 'adm:access' },
    ],
    [
      { text: '📊 Статистика чата', callback_data: 'adm:stats' },
      { text: '🤖 Спросить Gemini', callback_data: 'adm:gemini_ask' },
    ],
    [{ text: '❓ Гайд по панели', callback_data: 'adm:guide' }],
    [{ text: '🔒 Закрыть терминал', callback_data: 'adm:logout' }],
  ];

  if (editMsgId) {
    await editMsg(env.BOT_TOKEN, userId, editMsgId, text, buttons);
  } else {
    await sendMsg(env.BOT_TOKEN, userId, text, buttons);
  }
}

/** Раздел «Настройки бота» — все параметры в одном месте, с простой кнопкой «Назад» */
async function renderSettings(env: Env, userId: number, editMsgId?: number): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  const session = await global.getAdminSession(userId);
  const chat = session.selectedChatId ? await global.getChat(session.selectedChatId) : null;
  const wl = await global.getWhitelistOnly();
  const s = chat ? { ...DEFAULT_SETTINGS, ...chat.settings } : DEFAULT_SETTINGS;
  const fm = FLOOR_MASTERS[s.floorMaster];

  const text =
    `╔══ ⚙️ <b>НАСТРОЙКИ БОТА</b> ══╗\n\n` +
    (chat
      ? `💬 Чат: <b>${esc(chat.title)}</b> (<code>${chat.chatId}</code>)\n` +
        `🔐 Допуск: ${chat.approved ? '✅ Одобрен' : '⛔ Не одобрен'}${chat.disabled ? ' · 🚫 Отключён' : ''}\n` +
        `${fm.emoji} Ведущий: <b>${fm.name}</b>\n` +
        `🎮 Режим: ${s.mode === 'mafia' ? '🔪 Мафия YTTD' : '🃏 Канон Основная Игра'}\n` +
        `🗳 Голосование: ${s.openVote ? 'Открытое' : 'Тайное'}\n` +
        `⏱ Ночь ${s.nightSec}с · День ${s.daySec}с · Голос ${s.voteSec}с · Мин. ${s.minPlayers} чел.\n` +
        `📌 Норма: ${s.weeklyNorm || 'не задана'}\n` +
        `🔐 Только одобренные чаты: ${wl ? 'ВКЛ' : 'ВЫКЛ'}`
      : '<i>Чат не выбран — нажмите «💬 Выбрать чат».</i>');

  const buttons: InlineButton[][] = [
    [
      { text: '💬 Выбрать чат', callback_data: 'adm:chats' },
      { text: '🎭 Флор-мастер', callback_data: 'adm:fm_menu' },
    ],
    [
      { text: '🔄 Сменить режим', callback_data: 'adm:toggle_mode' },
      { text: '🗳 Открыто/Тайно', callback_data: 'adm:toggle_vote' },
    ],
    [
      { text: '⏱ Таймеры и Мин.игроки', callback_data: 'adm:timers' },
      { text: '📌 Норма', callback_data: 'adm:norm' },
    ],
    [{ text: `🔐 Вайтлист: ${wl ? 'ВКЛ' : 'ВЫКЛ'}`, callback_data: 'adm:toggle_wl' }],
    [
      { text: '⬅️ Назад', callback_data: 'adm:back' },
      { text: '🖥 В терминал', callback_data: 'adm:home' },
    ],
  ];
  if (editMsgId) await editMsg(env.BOT_TOKEN, userId, editMsgId, text, buttons);
  else await sendMsg(env.BOT_TOKEN, userId, text, buttons);
}

/** Найти персонажа: основные + добавленные админами */
async function findChar(
  global: DurableObjectStub<import('./globalStore').GlobalStoreDO>,
  charId: string
): Promise<CharacterInfo | undefined> {
  return findCharById(charId, await global.getCustomChars());
}

/** Кто занял персонажа через /char: charId -> метки игроков */
async function pickLabels(
  global: DurableObjectStub<import('./globalStore').GlobalStoreDO>
): Promise<Map<string, string[]>> {
  const owners = await global.getCharOwners();
  const byChar = new Map<string, string[]>();
  for (const o of owners) {
    const label = o.username ? `@${o.username}` : o.name;
    const arr = byChar.get(o.charId);
    if (arr) arr.push(label);
    else byChar.set(o.charId, [label]);
  }
  return byChar;
}

/** Строка персонажа для списка: статус + кто занял */
function claimLine(
  ch: CharacterInfo,
  rec: RoleBooking | undefined,
  picks: string[]
): string {
  if (rec && rec.status !== 'free') {
    const who = rec.holder ? ` · <i>${esc(rec.holder)}</i>` : '';
    return `${ch.emoji} <b>${esc(ch.name)}</b> — ${CLAIM_MARKS[rec.status]} ${statusLabel(rec.status).replace(/^[^\s]+\s/, '')}${who}`;
  }
  if (picks.length > 0) {
    const shown = picks.slice(0, 3).map((h) => esc(h)).join(', ');
    const more = picks.length > 3 ? ` +${picks.length - 3}` : '';
    return `${ch.emoji} <b>${esc(ch.name)}</b> — 💍 Занято · <i>${shown}${more}</i>`;
  }
  return `${ch.emoji} <b>${esc(ch.name)}</b> — Свободно`;
}

/** Главный экран «Записи ролей»: все персонажи по группам со статусами */
async function renderRoleBookings(env: Env, userId: number, editMsgId?: number): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  const claims = await global.getClaims();
  const custom = await global.getCustomChars();
  const picks = await pickLabels(global);

  const lines: string[] = [];
  for (const g of CLAIM_GROUPS) {
    lines.push(`<b>${g.emoji} ${g.title}</b>`);
    for (const id of g.ids) {
      const ch = CHARACTERS.find((c) => c.id === id)!;
      lines.push(claimLine(ch, claims[id], picks.get(id) || []));
    }
    lines.push('');
  }
  if (custom.length > 0) {
    lines.push('<b>🎭 Свои варианты</b>');
    for (const ch of custom) {
      lines.push(claimLine(ch, claims[ch.id], picks.get(ch.id) || []));
    }
    lines.push('');
  }

  const text =
    `╔══ 🎭 <b>ЗАПИСЬ РОЛЕЙ</b> ══╗\n\n` +
    `Свободно — · 💍 Занято · 🌚 Забронирован · 🪡 Админ\n\n` +
    `${lines.join('\n')}` +
    `<i>Занятого персонажа нельзя выбрать через /char — бот покажет окно «перс занят». ` +
    `Нажмите кнопку группы ниже, чтобы изменить статусы.</i>`;

  const buttons: InlineButton[][] = [
    [
      { text: '🩸 Жертвы игр', callback_data: 'adm:claimgroup:victims' },
      { text: '🔪 Мастера', callback_data: 'adm:claimgroup:masters' },
    ],
    [
      { text: '✨ Другое', callback_data: 'adm:claimgroup:other' },
      ...(custom.length > 0 ? [{ text: `🎭 Свои (${custom.length})`, callback_data: 'adm:claimgroup:custom' } as InlineButton] : []),
    ],
    [{ text: '➕ Добавить своего персонажа', callback_data: 'adm:addchar' }],
    [
      { text: '⬅️ Назад', callback_data: 'adm:back' },
      { text: '🖥 В терминал', callback_data: 'adm:home' },
    ],
  ];

  if (editMsgId) {
    await editMsg(env.BOT_TOKEN, userId, editMsgId, text, buttons);
  } else {
    await sendMsg(env.BOT_TOKEN, userId, text, buttons);
  }
}

/** Экран группы: персонажи группы кнопками */
async function renderClaimGroup(
  env: Env,
  userId: number,
  msgId: number | undefined,
  groupKey: string
): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  const group = CLAIM_GROUPS.find((g) => g.key === groupKey);
  let chars: CharacterInfo[];
  let title: string;

  if (group) {
    chars = group.ids.map((id) => CHARACTERS.find((c) => c.id === id)!).filter(Boolean);
    title = `${group.emoji} ${group.title}`;
  } else {
    chars = await global.getCustomChars();
    title = '🎭 Свои варианты';
  }

  const claims = await global.getClaims();
  const picks = await pickLabels(global);
  const buttons: InlineButton[][] = [];
  for (let i = 0; i < chars.length; i += 2) {
    buttons.push(
      chars.slice(i, i + 2).map((c) => {
        const mark = CLAIM_MARKS[claims[c.id]?.status || 'free'] || (picks.has(c.id) ? '💍' : '');
        const label = `${c.emoji} ${c.name}${mark ? ' ' + mark : ''}`;
        return {
          text: label.length > 60 ? label.slice(0, 59) + '…' : label,
          callback_data: `adm:claim:${c.id}`,
        };
      })
    );
  }
  if (chars.length === 0) {
    buttons.push([{ text: '(пусто)', callback_data: 'adm:noop' }]);
  }
  buttons.push([
    { text: '➕ Добавить своего', callback_data: 'adm:addchar' },
    { text: '⬅️ Назад', callback_data: 'adm:back' },
  ]);

  const text =
    `${title}\n\n` +
    `Свободно — без метки · 💍 Занято · 🌚 Забронирован · 🪡 Админ\n\n` +
    `<i>Нажмите на персонажа, чтобы сменить статус и указать, кто его занял.</i>`;

  if (msgId) {
    await editMsg(env.BOT_TOKEN, userId, msgId, text, buttons);
  } else {
    await sendMsg(env.BOT_TOKEN, userId, text, buttons);
  }
}

/** Экран одного персонажа: статус, кто занял, выбор через /char */
async function renderRoleDetail(
  env: Env,
  userId: number,
  msgId: number | undefined,
  charId: string
): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  const booking = (await global.getClaims())[charId];
  const ch = await findChar(global, charId);
  if (!ch) {
    await renderRoleBookings(env, userId, msgId);
    return;
  }
  const picks = (await pickLabels(global)).get(charId) || [];

  const text =
    `${ch.emoji} <b>${esc(ch.name)}</b>\n\n` +
    `Статус: <b>${booking ? statusLabel(booking.status) : 'Свободно'}</b>\n` +
    (booking?.holder ? `Записан: <i>${esc(booking.holder)}</i>\n` : '') +
    (picks.length > 0
      ? `Выбран через /char: <i>${picks.slice(0, 5).map((h) => esc(h)).join(', ')}</i>\n`
      : '') +
    `\n<i>💍 Занято · 🌚 Забронирован · 🪡 Админ — занятого нельзя выбрать в боте.</i>`;

  const status = booking?.status || 'free';
  const buttons: InlineButton[][] = [
    [
      {
        text: `${status === 'free' ? '• ' : ''}Свободно`,
        callback_data: `adm:cstat:${charId}:free`,
      },
      {
        text: `${status === 'taken' ? '• ' : ''}💍 Занято`,
        callback_data: `adm:cstat:${charId}:taken`,
      },
    ],
    [
      {
        text: `${status === 'reserved' ? '• ' : ''}🌚 Забронирован`,
        callback_data: `adm:cstat:${charId}:reserved`,
      },
      {
        text: `${status === 'admin' ? '• ' : ''}🪡 Админ`,
        callback_data: `adm:cstat:${charId}:admin`,
      },
    ],
    [{ text: '✍️ Указать, кто занял', callback_data: `adm:cholder:${charId}` }],
  ];
  // Один тап вместо ввода @username: владельцем можно назначить игрока,
  // который уже выбрал этого персонажа через /char
  const owners = (await global.getCharOwners())
    .filter((o) => o.charId === charId)
    .slice(0, 6);
  for (const o of owners) {
    const label = o.username ? `@${o.username}` : o.name || `id${o.userId}`;
    buttons.push([
      {
        text: `${booking?.holderId === o.userId ? '• ' : '👤 '}${label}`,
        callback_data: `adm:hold:${charId}:${o.userId}`,
      },
    ]);
  }
  buttons.push([
    { text: '⬅️ Назад', callback_data: 'adm:back' },
    { text: '🖥 В терминал', callback_data: 'adm:home' },
  ]);

  if (msgId) {
    await editMsg(env.BOT_TOKEN, userId, msgId, text, buttons);
  } else {
    await sendMsg(env.BOT_TOKEN, userId, text, buttons);
  }
}

export async function handleAdminInput(env: Env, msg: TgMessage): Promise<boolean> {
  const userId = msg.from!.id;
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  if (!(await global.isAdmin(userId))) return false;

  const session = await global.getAdminSession(userId);
  if (!session.awaitingInput) return false;

  const text = (msg.text || '').trim();
  if (text === '/cancel') {
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined, pendingClaimId: undefined });
    await sendMsg(env.BOT_TOKEN, userId, '↩️ Ввод отменён.');
    await renderAdminHome(env, userId);
    return true;
  }
  // Любая другая команда отменяет ввод и выполняется как команда
  if (text.startsWith('/')) {
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined, pendingClaimId: undefined });
    return false;
  }

  // Разграничение прав по статусу админа
  const inputMinRole: Partial<Record<NonNullable<AdminSession['awaitingInput']>, AdminRole>> = {
    grant: 'owner',
    revoke: 'owner',
    broadcast_all: 'admin',
    chatmsg: 'admin',
    cholder: 'admin',
    addchar: 'admin',
    norm: 'admin',
    broadcast: 'mod',
    ban: 'mod',
    unban: 'mod',
    gemini: 'mod',
  };
  const needRole = inputMinRole[session.awaitingInput];
  if (needRole && !(await hasRole(global, userId, needRole))) {
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined, pendingClaimId: undefined });
    await sendMsg(
      env.BOT_TOKEN,
      userId,
      `⛔ Ваш статус (${roleLabel((await global.getAdminRole(userId)) || 'mod')}) не позволяет это действие. Нужен минимум: ${roleLabel(needRole)}.`
    );
    return true;
  }

  if (session.awaitingInput === 'norm') {
    const value = Number(text);
    if (!Number.isInteger(value) || value < 1 || value > 100000) {
      await sendMsg(env.BOT_TOKEN, userId, '⚠️ Введите целое число от 1 до 100000 (или /cancel).');
      return true;
    }
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined });
    if (session.selectedChatId) {
      await global.updateChatSettings(session.selectedChatId, { weeklyNorm: value });
    }
    await renderNorm(env, userId);
    return true;
  }

  if (session.awaitingInput === 'broadcast') {
    if (!session.selectedChatId) {
      await sendMsg(env.BOT_TOKEN, userId, '⚠️ Сначала выберите чат.');
    } else if (!text) {
      await sendMsg(env.BOT_TOKEN, userId, '⚠️ Отправьте текстовое сообщение (или /cancel).');
      return true;
    } else {
      const settings = await global.getChatSettings(session.selectedChatId);
      const fm = FLOOR_MASTERS[settings.floorMaster];
      await sendMsg(
        env.BOT_TOKEN,
        session.selectedChatId,
        `${fm.emoji} <b>Объявление · ${fm.name}</b>\n<blockquote>${esc(text)}</blockquote>`
      );
      await sendMsg(env.BOT_TOKEN, userId, '✅ Объявление доставлено во флуд!');
    }
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined });
    await renderAdminHome(env, userId);
    return true;
  }

  if (session.awaitingInput === 'gemini') {
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined });
    const thinking = await sendMsg(env.BOT_TOKEN, userId, '🤖 Спрашиваю Gemini (с полной инструкцией панели)...');
    const answer = await askGeminiAdmin(env, text);
    if (thinking) await deleteMsg(env.BOT_TOKEN, userId, thinking.message_id);
    await sendMsg(env.BOT_TOKEN, userId, answer);
    return true;
  }

  if (session.awaitingInput === 'chatmsg') {
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined });
    if (!session.selectedChatId) {
      await sendMsg(env.BOT_TOKEN, userId, '⚠️ Сначала выберите чат.');
    } else {
      const adminName = msg.from?.first_name || 'админ';
      await sendMsg(
        env.BOT_TOKEN,
        session.selectedChatId,
        `📨 <b>Сообщение от админ-состава</b> (${esc(adminName)}):\n<blockquote>${esc(text)}</blockquote>`
      );
      await sendMsg(env.BOT_TOKEN, userId, '✅ Сообщение доставлено в чат!');
    }
    await renderAdminHome(env, userId);
    return true;
  }

  if (session.awaitingInput === 'broadcast_all') {
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined });
    const targets = (await global.listChats()).filter((c) => !c.disabled);
    let ok = 0;
    for (const c of targets) {
      const sent = await sendMsg(
        env.BOT_TOKEN,
        c.chatId,
        `📣 <b>Объявление админ-состава</b>\n<blockquote>${esc(text)}</blockquote>`
      );
      if (sent) ok += 1;
    }
    await sendMsg(env.BOT_TOKEN, userId, `📣 Объявление доставлено в ${ok} из ${targets.length} чатов.`);
    await renderAdminHome(env, userId);
    return true;
  }

  if (session.awaitingInput === 'ban') {
    const fwdUser = msg.forward_origin?.sender_user || msg.forward_from;
    let targetId = fwdUser?.id;
    let targetName = fwdUser?.first_name;
    if (!targetId) {
      const parsed = Number(text.split(/\s+/)[0]);
      if (Number.isFinite(parsed) && parsed > 0) {
        targetId = parsed;
      }
    }
    if (!targetId) {
      await sendMsg(
        env.BOT_TOKEN,
        userId,
        '⚠️ Не удалось распознать ID. Пришлите числовой Telegram ID или перешлите сообщение нарушителя (либо /cancel).'
      );
      return true;
    }
    const reason = fwdUser ? 'Заблокирован администратором' : text.split(/\s+/).slice(1).join(' ');
    await global.banUser(targetId, targetName, reason || undefined);
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined });
    await sendMsg(env.BOT_TOKEN, userId, `🚫 Пользователь <code>${targetId}</code> забанен в боте.`);
    await renderAdminHome(env, userId);
    return true;
  }

  if (session.awaitingInput === 'unban') {
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) {
      await sendMsg(env.BOT_TOKEN, userId, '⚠️ Введите числовой ID (или /cancel).');
      return true;
    }
    const removed = await global.unbanUser(parsed);
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined });
    await sendMsg(
      env.BOT_TOKEN,
      userId,
      removed ? `✅ Пользователь <code>${parsed}</code> разбанен.` : '⚠️ Этого ID нет в бан-листе.'
    );
    await renderAdminHome(env, userId);
    return true;
  }

  if (session.awaitingInput === 'grant') {
    const fwdUser = msg.forward_origin?.sender_user || msg.forward_from;
    let targetId = fwdUser?.id;
    let targetName = fwdUser?.first_name;
    if (!targetId) {
      const parsed = Number(text.split(/\s+/)[0]);
      if (Number.isFinite(parsed) && parsed > 0) targetId = parsed;
    }
    if (!targetId) {
      await sendMsg(
        env.BOT_TOKEN,
        userId,
        '⚠️ Не удалось распознать ID. Пришлите числовой Telegram ID или перешлите сообщение пользователя (либо /cancel).'
      );
      return true;
    }
    const added = await global.grantAdmin(targetId);
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined });
    await sendMsg(
      env.BOT_TOKEN,
      userId,
      added
        ? `✅ Доступ к терминалу выдан: <code>${targetId}</code>${targetName ? ` (${esc(targetName)})` : ''}. Теперь /admin сработает у этого пользователя.`
        : `⚠️ Пользователь <code>${targetId}</code> уже имеет доступ.`
    );
    await renderAdminHome(env, userId);
    return true;
  }

  if (session.awaitingInput === 'revoke') {
    const parsed = Number(text);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      await sendMsg(env.BOT_TOKEN, userId, '⚠️ Введите числовой ID (или /cancel).');
      return true;
    }
    if (parsed === userId) {
      await sendMsg(env.BOT_TOKEN, userId, '⛔ Нельзя забрать доступ у самого себя.');
      return true;
    }
    // Влд не может снять влд: доступ владельца защищён
    if ((await global.getAdminRole(parsed)) === 'owner') {
      await sendMsg(
        env.BOT_TOKEN,
        userId,
        '⛔ Нельзя забрать доступ у 👑 Владельца — статус владельца защищён в боте.'
      );
      return true;
    }
    const removed = await global.revokeAdmin(parsed);
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined });
    await sendMsg(
      env.BOT_TOKEN,
      userId,
      removed ? `✅ Доступ забран у <code>${parsed}</code>.` : '⚠️ Этого ID нет среди админов.'
    );
    await renderAdminHome(env, userId);
    return true;
  }

  if (session.awaitingInput === 'cholder') {
    const charId = session.pendingClaimId;
    const fwdUser = msg.forward_origin?.sender_user || msg.forward_from;
    const holder = fwdUser
      ? fwdUser.username
        ? `@${fwdUser.username}`
        : fwdUser.first_name
      : text.slice(0, 64);
    if (!holder) {
      await sendMsg(env.BOT_TOKEN, userId, '⚠️ Пришлите @username, ID или перешлите сообщение (/cancel).');
      return true;
    }
    await global.setAdminSession(userId, {
      ...session,
      awaitingInput: undefined,
      pendingClaimId: undefined,
    });
    const ch = charId ? await findChar(global, charId) : undefined;
    if (charId && ch) {
      const current = (await global.getClaims())[charId];
      await global.setClaim(charId, {
        holder,
        holderId: fwdUser?.id,
        status: current?.status === 'free' ? 'taken' : current?.status || 'taken',
      });
      await sendMsg(
        env.BOT_TOKEN,
        userId,
        `✍️ Записал за персонажа ${ch.emoji} «${esc(ch.name)}»: <i>${esc(holder)}</i>`
      );
      await renderRoleBookings(env, userId);
    } else {
      await sendMsg(env.BOT_TOKEN, userId, '⚠️ Персонаж не выбран. Откройте «🎭 Запись ролей» заново.');
    }
    return true;
  }

  if (session.awaitingInput === 'addchar') {
    if (!text || text.length < 2) {
      await sendMsg(env.BOT_TOKEN, userId, '⚠️ Пришлите имя персонажа текстом (или /cancel).');
      return true;
    }
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined });
    const ch = await global.addCustomChar(text);
    await sendMsg(
      env.BOT_TOKEN,
      userId,
      `🎭 Добавил своего персонажа: ${ch.emoji} <b>${esc(ch.name)}</b>\n<i>Статус — Свободно, поменять можно в «✨ Другое» → «🎭 Свои варианты». Без глупостей, пожалуйста.</i>`
    );
    await renderRoleBookings(env, userId);
    return true;
  }

  return false;
}

/** Экраны, между которыми работает стек «⬅️ Назад» */
const SCREEN_CMDS = new Set([
  'home', 'settings', 'chats', 'fm_menu', 'timers', 'game_ctrl',
  'roles', 'norm', 'guide', 'access', 'bans', 'stats',
]);
const SCREEN_PREFIXES = ['claimgroup:', 'claim:', 'clean:'];

function screenKey(data: string): string | null {
  if (!data.startsWith('adm:')) return null;
  const key = data.slice(4);
  if (SCREEN_CMDS.has(key) || SCREEN_PREFIXES.some((p) => key.startsWith(p))) return key;
  return null;
}

export async function handleAdminCallback(
  env: Env,
  cbId: string,
  userId: number,
  msgId: number | undefined,
  data: string
): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  if (!(await global.isAdmin(userId))) {
    await answerCb(env.BOT_TOKEN, cbId, 'Доступ не выдан. Попросите администратора добавить вас.', true);
    return;
  }

  let session = await global.getAdminSession(userId);
  // Нажатие любой кнопки (в т.ч. «Отмена») сбрасывает незаконченный ввод
  if (session.awaitingInput) {
    session = { ...session, awaitingInput: undefined, pendingClaimId: undefined };
    await global.setAdminSession(userId, session);
  }

  if (data === 'adm:back') {
    const stack = [...(session.navStack || [])];
    const prev = stack.pop() || 'home';
    session = { ...session, navStack: stack, screen: prev };
    await global.setAdminSession(userId, session);
    await dispatchAdminCallback(env, cbId, userId, msgId, `adm:${prev}`, session);
    return;
  }

  const key = screenKey(data);
  if (key) {
    const stack = [...(session.navStack || [])];
    if (key === 'home') stack.length = 0;
    else if (session.screen && session.screen !== key) {
      stack.push(session.screen);
      if (stack.length > 16) stack.shift();
    }
    session = { ...session, navStack: stack, screen: key };
    await global.setAdminSession(userId, session);
  }

  await dispatchAdminCallback(env, cbId, userId, msgId, data, session);
}

async function dispatchAdminCallback(
  env: Env,
  cbId: string,
  userId: number,
  msgId: number | undefined,
  data: string,
  session: AdminSession
): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  if (!(await global.isAdmin(userId))) {
    await answerCb(env.BOT_TOKEN, cbId, 'Доступ не выдан.', true);
    return;
  }
  const parts = data.split(':');
  const cmd = parts[1];

  // Разграничение прав по статусу админа (owner > admin > mod)
  const OWNER_ONLY = ['access', 'grant_ask', 'revoke_ask', 'astat', 'dischat'];
  const ADMIN_MIN = [
    'broadcast_all', 'msgchat', 'apchat', 'toggle_wl',
    'fm_menu', 'set_fm', 'toggle_mode', 'toggle_vote',
    'timers', 't', 'g_skip', 'g_stop', 'cstat', 'cholder', 'addchar',
    'nd', 'norm_ask', 'norm_off',
  ];
  if (OWNER_ONLY.includes(cmd) && !(await hasRole(global, userId, 'owner'))) {
    await answerCb(env.BOT_TOKEN, cbId, '⛔ Это действие только для 👑 Владельца.', true);
    return;
  }
  if (ADMIN_MIN.includes(cmd) && !(await hasRole(global, userId, 'admin'))) {
    await answerCb(env.BOT_TOKEN, cbId, '⛔ Нужен статус минимум 🛡 Админ.', true);
    return;
  }

  // Кнопки, которым нужен выбранный чат: иначе молчаливое «ничего не произошло».
  const CHAT_REQUIRED = [
    'timers', 't', 'fm_menu', 'set_fm', 'toggle_mode', 'toggle_vote',
    'g_skip', 'g_stop', 'stats', 'nd', 'norm_off',
  ];
  if (CHAT_REQUIRED.includes(cmd) && !session.selectedChatId) {
    await answerCb(env.BOT_TOKEN, cbId, 'Сначала выберите чат: «💬 Выбрать чат».', true);
    return;
  }

  if (cmd === 'guide') {
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(env.BOT_TOKEN, userId, msgId, GUIDE_TEXT, [
      [{ text: '⬅️ Назад', callback_data: 'adm:back' }],
    ]);
    return;
  }

  if (cmd === 'gemini_ask') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'gemini' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      '🤖 <b>Спросить Gemini</b>\nGemini знает всю админ-панель бота: статусы, чаты, рассылки, чистку, норму, варны. Отправьте вопрос следующим сообщением (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:back' }]]
    );
    return;
  }

  if (cmd === 'broadcast_all') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'broadcast_all' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      '📣 <b>Во все чаты</b>\nОтправьте текст следующим сообщением — объявление придёт во все привязанные чаты (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:back' }]]
    );
    return;
  }

  if (cmd === 'astat') {
    const targetId = Number(parts[2]);
    const role = parts[3] as AdminRole;
    if (!ROLE_META[role] || !Number.isFinite(targetId)) {
      await answerCb(env.BOT_TOKEN, cbId);
      return;
    }
    if (role !== 'owner') {
      // Влд не может снять влд: статус владельца защищён от понижения и снятия
      const targetRole = await global.getAdminRole(targetId);
      if (targetRole === 'owner') {
        await answerCb(
          env.BOT_TOKEN,
          cbId,
          '⛔ Владельца нельзя снять или понизить — статус 👑 защищён в боте.',
          true
        );
        return;
      }
    }
    await global.setAdminRole(targetId, role);
    await answerCb(env.BOT_TOKEN, cbId, `Статус изменён: ${roleLabel(role)}`);
    await handleAdminCallback(env, cbId, userId, msgId, 'adm:access');
    return;
  }

  if (cmd === 'dischat') {
    const cid = Number(parts[2]);
    const chat = await global.getChat(cid);
    if (!chat) {
      await answerCb(env.BOT_TOKEN, cbId, 'Чат не найден.', true);
      return;
    }
    const now = !chat.disabled;
    await global.setChatDisabled(cid, now);
    await answerCb(
      env.BOT_TOKEN,
      cbId,
      now ? '🚫 Чат отключён навсегда — бот молчит в нём' : '✅ Чат снова включён',
      true
    );
    await handleAdminCallback(env, cbId, userId, msgId, 'adm:chats');
    return;
  }

  if (cmd === 'msgchat') {
    const cid = Number(parts[2]);
    await global.setAdminSession(userId, { ...session, selectedChatId: cid, awaitingInput: 'chatmsg' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      '✉️ Напишите сообщение следующим сообщением — оно придёт в чат от имени админ-состава (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:back' }]]
    );
    return;
  }

  if (cmd === 'settings') {
    await answerCb(env.BOT_TOKEN, cbId);
    await renderSettings(env, userId, msgId);
    return;
  }

  if (cmd === 'home') {
    await answerCb(env.BOT_TOKEN, cbId);
    await renderAdminHome(env, userId, msgId);
    return;
  }

  if (cmd === 'clean') {
    await answerCb(env.BOT_TOKEN, cbId);
    await renderCleanup(env, userId, msgId, parts[2] === '1' ? 1 : 0);
    return;
  }

  if (cmd === 'norm') {
    await answerCb(env.BOT_TOKEN, cbId);
    await renderNorm(env, userId, msgId);
    return;
  }

  if ((cmd === 'nd' || cmd === 'norm_off') && session.selectedChatId) {
    const s = await global.getChatSettings(session.selectedChatId);
    const next =
      cmd === 'norm_off'
        ? 0
        : Math.max(0, Math.min(100000, (s.weeklyNorm || 0) + Number(parts[2])));
    await global.updateChatSettings(session.selectedChatId, { weeklyNorm: next });
    await answerCb(env.BOT_TOKEN, cbId, next ? `Норма: ${next}` : 'Норма убрана');
    await renderNorm(env, userId, msgId);
    return;
  }

  if (cmd === 'norm_ask') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'norm' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      '✍️ Отправьте норму за неделю — количество сообщений (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:back' }]]
    );
    return;
  }

  if (cmd === 'roles') {
    await answerCb(env.BOT_TOKEN, cbId);
    await renderRoleBookings(env, userId, msgId);
    return;
  }

  if (cmd === 'claimgroup') {
    await answerCb(env.BOT_TOKEN, cbId);
    await renderClaimGroup(env, userId, msgId, parts[2] || '');
    return;
  }

  if (cmd === 'claim') {
    const charId = parts[2] || '';
    const ch = await findChar(global, charId);
    if (!ch) {
      await answerCb(env.BOT_TOKEN, cbId, 'Персонаж не найден.', true);
      return;
    }
    await answerCb(env.BOT_TOKEN, cbId);
    await renderRoleDetail(env, userId, msgId, charId);
    return;
  }

  if (cmd === 'cstat') {
    const charId = parts[2] || '';
    const status = parts[3] as RoleBookingStatus;
    const ch = await findChar(global, charId);
    if (!ch || !ROLE_STATUS[status]) {
      await answerCb(env.BOT_TOKEN, cbId);
      return;
    }
    await global.setClaim(charId, { status });
    await answerCb(env.BOT_TOKEN, cbId, `Статус ${ch.name}: ${statusLabel(status)}`);
    await renderRoleDetail(env, userId, msgId, charId);
    return;
  }

  if (cmd === 'hold' && parts[2] && parts[3]) {
    const charId = parts[2];
    const holderId = Number(parts[3]);
    const ch = await findChar(global, charId);
    if (!ch || !Number.isFinite(holderId)) {
      await answerCb(env.BOT_TOKEN, cbId, 'Не удалось определить игрока.', true);
      return;
    }
    const owner = (await global.getCharOwners()).find((o) => o.userId === holderId);
    const label = owner?.username ? `@${owner.username}` : owner?.name || `id${holderId}`;
    await global.setClaim(charId, { status: 'taken', holder: label, holderId });
    await answerCb(env.BOT_TOKEN, cbId, `Владелец роли: ${label}`);
    await renderRoleDetail(env, userId, msgId, charId);
    return;
  }

  if (cmd === 'cholder') {
    const charId = parts[2] || '';
    const ch = await findChar(global, charId);
    if (!ch) {
      await answerCb(env.BOT_TOKEN, cbId);
      return;
    }
    await global.setAdminSession(userId, {
      ...session,
      awaitingInput: 'cholder',
      pendingClaimId: charId,
    });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      `✍️ Персонаж: ${ch.emoji} <b>${esc(ch.name)}</b>\nОтправьте @username, ID или перешлите сообщение того, кто его занял (или /cancel):`,
      [[{ text: '❌ Отмена', callback_data: 'adm:back' }]]
    );
    return;
  }

  if (cmd === 'addchar') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'addchar' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      '🎭 <b>Свой вариант персонажа</b>\nПришлите имя персонажа следующим сообщением (или /cancel).\n<i>Без глупостей — админ-состав отвечает за список.</i>',
      [[{ text: '❌ Отмена', callback_data: 'adm:back' }]]
    );
    return;
  }

  if (cmd === 'access') {
    const admins = await global.listAdmins();
    const isOwner = await hasRole(global, userId, 'owner');
    const body =
      admins.length > 0
        ? admins
            .map(
              (a) =>
                `• ${roleLabel(a.role)} — <code>${a.id}</code>${a.name ? ` — ${esc(a.name)}` : ''}`
            )
            .join('\n')
        : '<i>Пока никого. Выдайте доступ по Telegram ID.</i>';
    const btns: InlineButton[][] = [];
    if (isOwner) {
      // Кнопки смены статуса под каждым админом (только владелец видит их).
      // Влд не может снять влд: у владельцев вместо кнопок — замок
      for (const a of admins) {
        if (a.role === 'owner') {
          btns.push([
            {
              text: `${ROLE_META[a.role].emoji} ${a.name || a.id}`,
              callback_data: 'adm:access',
            },
            { text: '🔒 Защищено', callback_data: 'adm:noop' },
          ]);
        } else {
          btns.push([
            {
              text: `${ROLE_META[a.role].emoji} ${a.name || a.id}`,
              callback_data: 'adm:access',
            },
            { text: '👑', callback_data: `adm:astat:${a.id}:owner` },
            { text: '🛡', callback_data: `adm:astat:${a.id}:admin` },
            { text: '🧹', callback_data: `adm:astat:${a.id}:mod` },
          ]);
        }
      }
    }
    btns.push([
      { text: '➕ Выдать доступ', callback_data: 'adm:grant_ask' },
      { text: '➖ Забрать доступ', callback_data: 'adm:revoke_ask' },
    ]);
    btns.push([{ text: '⬅️ Назад', callback_data: 'adm:back' }]);
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      `👥 <b>Доступ к терминалу ASUNARO</b>\n\n${body}\n\n` +
        `<i>👑 Владелец — всё · 🛡 Админ — всё, кроме доступа · 🧹 Модератор — бан-лист, объявления, варны, Gemini</i>\n` +
        `<i>🔒 Статус 👑 Владельца защищён: его нельзя снять или понизить в боте.</i>` +
        (isOwner ? '\n\n<i>Нажмите 👑/🛡/🧹 под админом, чтобы сменить его статус.</i>' : ''),
      btns
    );
    return;
  }

  if (cmd === 'grant_ask') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'grant' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      '➕ Пришлите числовой <b>Telegram ID</b> пользователя или <b>перешлите</b> любое его сообщение (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:back' }]]
    );
    return;
  }

  if (cmd === 'revoke_ask') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'revoke' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      '➖ Пришлите числовой <b>Telegram ID</b>, у которого забрать доступ (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:back' }]]
    );
    return;
  }

  if (cmd === 'chats') {
    const chats = await global.listChats();
    const btns: InlineButton[][] = [];
    for (const c of chats.slice(0, 12)) {
      btns.push([
        {
          text: `${c.chatId === session.selectedChatId ? '👉 ' : ''}${c.disabled ? '🚫' : c.approved ? '✅' : '⛔'} ${c.title.slice(0, 24)}`,
          callback_data: `adm:selchat:${c.chatId}`,
        },
        {
          text: c.approved ? 'Убрать допуск' : 'Одобрить',
          callback_data: `adm:apchat:${c.chatId}`,
        },
      ]);
      btns.push([
        {
          text: c.disabled ? '✅ Включить чат' : '⛔ Отключить навсегда',
          callback_data: `adm:dischat:${c.chatId}`,
        },
        { text: '✉️ Написать в чат', callback_data: `adm:msgchat:${c.chatId}` },
      ]);
    }
    if (chats.length === 0) {
      btns.push([{ text: '(пока нет чатов)', callback_data: 'adm:noop' }]);
    }
    btns.push([{ text: '⬅️ Назад', callback_data: 'adm:back' }]);
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      '💬 <b>Привязанные чаты (флуды)</b>\nВыберите чат, одобрите допуск, отключите навсегда или напишите сообщение от админ-состава:',
      btns
    );
    return;
  }

  if (cmd === 'selchat') {
    const cid = Number(parts[2]);
    await global.setAdminSession(userId, { ...session, selectedChatId: cid });
    await answerCb(env.BOT_TOKEN, cbId, 'Чат выбран!');
    await renderAdminHome(env, userId, msgId);
    return;
  }

  if (cmd === 'apchat') {
    const cid = Number(parts[2]);
    const now = await global.toggleChatApproved(cid);
    await answerCb(env.BOT_TOKEN, cbId, now ? 'Чат одобрен' : 'Допуск снят');
    await handleAdminCallback(env, cbId, userId, msgId, 'adm:chats');
    return;
  }

  if (cmd === 'toggle_wl') {
    const curr = await global.getWhitelistOnly();
    await global.setWhitelistOnly(!curr);
    await answerCb(env.BOT_TOKEN, cbId, !curr ? 'Вайтлист включён' : 'Вайтлист выключен');
    await renderSettings(env, userId, msgId);
    return;
  }

  if (cmd === 'fm_menu') {
    const btns: InlineButton[][] = (Object.keys(FLOOR_MASTERS) as FloorMasterId[]).map((id) => {
      const fm = FLOOR_MASTERS[id];
      return [{ text: `${fm.emoji} ${fm.name}`, callback_data: `adm:set_fm:${id}` }];
    });
    btns.push([{ text: '⬅️ Назад', callback_data: 'adm:back' }]);
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(env.BOT_TOKEN, userId, msgId, '🎭 <b>Выберите Ведущего (Floor Master):</b>', btns);
    return;
  }

  if (cmd === 'set_fm' && session.selectedChatId) {
    const fmId = parts[2] as FloorMasterId;
    await global.updateChatSettings(session.selectedChatId, { floorMaster: fmId });
    await answerCb(env.BOT_TOKEN, cbId, `Ведущий: ${FLOOR_MASTERS[fmId].name}`);
    await renderSettings(env, userId, msgId);
    return;
  }

  if (cmd === 'toggle_mode' && session.selectedChatId) {
    const s = await global.getChatSettings(session.selectedChatId);
    const next = s.mode === 'mafia' ? 'classic' : 'mafia';
    await global.updateChatSettings(session.selectedChatId, { mode: next });
    await answerCb(env.BOT_TOKEN, cbId, `Режим: ${next}`);
    await renderSettings(env, userId, msgId);
    return;
  }

  if (cmd === 'toggle_vote' && session.selectedChatId) {
    const s = await global.getChatSettings(session.selectedChatId);
    await global.updateChatSettings(session.selectedChatId, { openVote: !s.openVote });
    await answerCb(env.BOT_TOKEN, cbId, !s.openVote ? 'Открытое голосование' : 'Тайное голосование');
    await renderSettings(env, userId, msgId);
    return;
  }

  if (cmd === 'timers' && session.selectedChatId) {
    const s = await global.getChatSettings(session.selectedChatId);
    const btns: InlineButton[][] = [
      [
        { text: '🌙 Ночь -15с', callback_data: 'adm:t:night:-15' },
        { text: `${s.nightSec}с`, callback_data: 'adm:noop' },
        { text: '🌙 Ночь +15с', callback_data: 'adm:t:night:15' },
      ],
      [
        { text: '💬 День -15с', callback_data: 'adm:t:day:-15' },
        { text: `${s.daySec}с`, callback_data: 'adm:noop' },
        { text: '💬 День +15с', callback_data: 'adm:t:day:15' },
      ],
      [
        { text: '⚖️ Голос -15с', callback_data: 'adm:t:vote:-15' },
        { text: `${s.voteSec}с`, callback_data: 'adm:noop' },
        { text: '⚖️ Голос +15с', callback_data: 'adm:t:vote:15' },
      ],
      [
        { text: '👥 Мин -1', callback_data: 'adm:t:min:-1' },
        { text: `Мин: ${s.minPlayers}`, callback_data: 'adm:noop' },
        { text: '👥 Мин +1', callback_data: 'adm:t:min:1' },
      ],
      [{ text: '⬅️ Назад', callback_data: 'adm:back' }],
    ];
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(env.BOT_TOKEN, userId, msgId, '⏱ <b>Настройка таймеров и порога игроков:</b>', btns);
    return;
  }

  if (cmd === 't' && session.selectedChatId) {
    const field = parts[2];
    const delta = Number(parts[3]);
    const s = await global.getChatSettings(session.selectedChatId);
    if (field === 'night') {
      await global.updateChatSettings(session.selectedChatId, {
        nightSec: Math.max(15, Math.min(180, s.nightSec + delta)),
      });
    } else if (field === 'day') {
      await global.updateChatSettings(session.selectedChatId, {
        daySec: Math.max(30, Math.min(300, s.daySec + delta)),
      });
    } else if (field === 'vote') {
      await global.updateChatSettings(session.selectedChatId, {
        voteSec: Math.max(15, Math.min(180, s.voteSec + delta)),
      });
    } else if (field === 'min') {
      await global.updateChatSettings(session.selectedChatId, {
        minPlayers: Math.max(3, Math.min(10, s.minPlayers + delta)),
      });
    }
    await handleAdminCallback(env, cbId, userId, msgId, 'adm:timers');
    return;
  }

  if (cmd === 'game_ctrl' && session.selectedChatId) {
    const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${session.selectedChatId}`));
    const status = await room.getStatusSummary();
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      `🎮 <b>Управление игрой в чате</b>\n${status}`,
      [
        [{ text: '▶️ Принудительный старт / Скип фазы', callback_data: 'adm:g_skip' }],
        [{ text: '🛑 Остановить игру немедленно', callback_data: 'adm:g_stop' }],
        [{ text: '⬅️ Назад', callback_data: 'adm:back' }],
      ]
    );
    return;
  }

  if (cmd === 'g_skip' && session.selectedChatId) {
    const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${session.selectedChatId}`));
    const ok = await room.forceSkip(session.selectedChatId);
    await answerCb(env.BOT_TOKEN, cbId, ok ? 'Фаза переключена!' : 'Нечего переключать.', true);
    await handleAdminCallback(env, cbId, userId, msgId, 'adm:game_ctrl');
    return;
  }

  if (cmd === 'g_stop' && session.selectedChatId) {
    const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${session.selectedChatId}`));
    const ok = await room.forceStop(session.selectedChatId, 'Админ из терминала');
    await answerCb(env.BOT_TOKEN, cbId, ok ? 'Игра остановлена!' : 'Активной игры нет.', true);
    await handleAdminCallback(env, cbId, userId, msgId, 'adm:game_ctrl');
    return;
  }

  if (cmd === 'broadcast') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'broadcast' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      '📢 <b>Голос Флор-мастера</b>\nОтправьте следующим сообщением текст для публикации во флуд (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:back' }]]
    );
    return;
  }

  if (cmd === 'bans') {
    const list = await global.listBanned();
    const text =
      list.length > 0
        ? list
            .slice(0, 20)
            .map((b) => `• <code>${b.id}</code> ${esc(b.name || '')} — ${esc(b.reason || 'без причины')}`)
            .join('\n')
        : '<i>Бан-лист пуст.</i>';
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(env.BOT_TOKEN, userId, msgId, `🚫 <b>Бан-лист игроков:</b>\n${text}`, [
      [
        { text: '➕ Забанить', callback_data: 'adm:ban_ask' },
        { text: '➖ Разбанить', callback_data: 'adm:unban_ask' },
      ],
      [{ text: '⬅️ Назад', callback_data: 'adm:back' }],
    ]);
    return;
  }

  if (cmd === 'ban_ask') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'ban' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      '🚫 Отправьте числовой <b>Telegram ID</b> (можно через пробел указать причину) или просто <b>перешлите сообщение</b> нарушителя (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:back' }]]
    );
    return;
  }

  if (cmd === 'unban_ask') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'unban' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId,
      '✅ Отправьте числовой <b>Telegram ID</b> для разбана (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:back' }]]
    );
    return;
  }

  if (cmd === 'stats' && session.selectedChatId) {
    const top = await global.getChatTop(session.selectedChatId);
    const body =
      top.length > 0
        ? top
            .map(
              (s, i) =>
                `${i + 1}. <b>${esc(s.name)}</b> — 🏆 ${s.wins} побед / ${s.games} игр (💥 Ключник: ${s.keymasterFails})`
            )
            .join('\n')
        : '<i>Статистика пока пуста.</i>';
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(env.BOT_TOKEN, userId, msgId, `📊 <b>Статистика выбранного чата:</b>\n${body}`, [
      [{ text: '⬅️ Назад', callback_data: 'adm:back' }],
    ]);
    return;
  }

  if (cmd === 'logout') {
    await global.logoutAdmin(userId);
    await answerCb(env.BOT_TOKEN, cbId, 'Терминал закрыт.');
    await editMsg(env.BOT_TOKEN, userId, msgId, '🔒 Терминал ASUNARO закрыт.');
    return;
  }

  await answerCb(env.BOT_TOKEN, cbId);
}
