import { Env, FloorMasterId, RoleBookingStatus, RoleId } from './types';
import { FLOOR_MASTERS, ROLES } from './yttdData';
import {
  InlineButton,
  TgMessage,
  answerCb,
  editMsg,
  esc,
  sendMsg,
} from './telegram';
import { renderCleanup, renderNorm } from './cleanup';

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
      { text: '🎮 Управление игрой', callback_data: 'adm:game_ctrl' },
    ],
    [
      { text: '📢 Голос Флор-мастера', callback_data: 'adm:broadcast' },
      { text: '🚫 Бан-лист', callback_data: 'adm:bans' },
    ],
    [
      { text: '🎭 Запись ролей', callback_data: 'adm:roles' },
      { text: '👥 Доступ', callback_data: 'adm:access' },
    ],
    [
      { text: '🧹 Чистка', callback_data: 'adm:clean:0' },
      { text: '📌 Норма', callback_data: 'adm:norm' },
    ],
    [
      { text: '📊 Статистика чата', callback_data: 'adm:stats' },
      { text: `🔐 Вайтлист: ${wl ? 'ВКЛ' : 'ВЫКЛ'}`, callback_data: 'adm:toggle_wl' },
    ],
    [{ text: '🔒 Закрыть терминал', callback_data: 'adm:logout' }],
  ];

  if (editMsgId) {
    await editMsg(env.BOT_TOKEN, userId, editMsgId, text, buttons);
  } else {
    await sendMsg(env.BOT_TOKEN, userId, text, buttons);
  }
}

async function renderRoleBookings(env: Env, userId: number, editMsgId?: number): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  const bookings = await global.getRoleBookings();

  const lines = (Object.keys(ROLES) as RoleId[])
    .map((id) => {
      const r = ROLES[id];
      const b = bookings[id];
      const holder = b.holder ? ` · <i>${esc(b.holder)}</i>` : '';
      return `${r.emoji} <b>${esc(r.name)}</b> — ${statusLabel(b.status)}${holder}`;
    })
    .join('\n');

  const text =
    `╔══ 🎭 <b>ЗАПИСЬ РОЛЕЙ</b> ══╗\n\n` +
    `${lines}\n\n` +
    `<i>Легенда: Свободно · 💍 Занято · 🌚 Забронирован · 🪡 Админ</i>\n` +
    `<i>Нажмите на роль, чтобы изменить её статус.</i>`;

  const roleIds = Object.keys(ROLES) as RoleId[];
  const buttons: InlineButton[][] = [];
  for (let i = 0; i < roleIds.length; i += 2) {
    buttons.push(
      roleIds.slice(i, i + 2).map((id) => ({
        text: `${ROLES[id].emoji} ${ROLES[id].name}`,
        callback_data: `adm:role:${id}`,
      }))
    );
  }
  buttons.push([{ text: '⬅️ В терминал', callback_data: 'adm:home' }]);

  if (editMsgId) {
    await editMsg(env.BOT_TOKEN, userId, editMsgId, text, buttons);
  } else {
    await sendMsg(env.BOT_TOKEN, userId, text, buttons);
  }
}

async function renderRoleDetail(
  env: Env,
  userId: number,
  msgId: number | undefined,
  roleId: RoleId
): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  const booking = (await global.getRoleBookings())[roleId];
  const r = ROLES[roleId];

  const text =
    `🎭 <b>${esc(r.name)}</b> ${r.emoji}\n` +
    `ℹ️ ${esc(r.shortDesc)}\n\n` +
    `Статус: <b>${statusLabel(booking.status)}</b>\n` +
    (booking.holder ? `Записан: <i>${esc(booking.holder)}</i>\n` : '');

  const buttons: InlineButton[][] = [
    [
      {
        text: `${booking.status === 'free' ? '• ' : ''}Свободно`,
        callback_data: `adm:rstat:${roleId}:free`,
      },
      {
        text: `${booking.status === 'taken' ? '• ' : ''}💍 Занято`,
        callback_data: `adm:rstat:${roleId}:taken`,
      },
    ],
    [
      {
        text: `${booking.status === 'reserved' ? '• ' : ''}🌚 Забронирован`,
        callback_data: `adm:rstat:${roleId}:reserved`,
      },
      {
        text: `${booking.status === 'admin' ? '• ' : ''}🪡 Админ`,
        callback_data: `adm:rstat:${roleId}:admin`,
      },
    ],
    [{ text: '✍️ Указать, кто занял роль', callback_data: `adm:rholder:${roleId}` }],
    [
      { text: '⬅️ К списку ролей', callback_data: 'adm:roles' },
      { text: '🖥 В терминал', callback_data: 'adm:home' },
    ],
  ];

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
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined, pendingRoleId: undefined });
    await sendMsg(env.BOT_TOKEN, userId, '↩️ Ввод отменён.');
    await renderAdminHome(env, userId);
    return true;
  }
  // Любая другая команда отменяет ввод и выполняется как команда
  if (text.startsWith('/')) {
    await global.setAdminSession(userId, { ...session, awaitingInput: undefined, pendingRoleId: undefined });
    return false;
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

  if (session.awaitingInput === 'roleholder') {
    const roleId = session.pendingRoleId;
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
      pendingRoleId: undefined,
    });
    if (roleId && ROLES[roleId]) {
      const current = (await global.getRoleBookings())[roleId];
      await global.setRoleBooking(roleId, {
        holder,
        holderId: fwdUser?.id,
        status: current.status === 'free' ? 'taken' : current.status,
      });
      await sendMsg(
        env.BOT_TOKEN,
        userId,
        `✍️ Записал за роль «${esc(ROLES[roleId].name)}»: <i>${esc(holder)}</i>`
      );
      await renderRoleBookings(env, userId);
    } else {
      await sendMsg(env.BOT_TOKEN, userId, '⚠️ Роль не выбрана. Откройте «🎭 Запись ролей» заново.');
    }
    return true;
  }

  return false;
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
    session = { ...session, awaitingInput: undefined, pendingRoleId: undefined };
    await global.setAdminSession(userId, session);
  }
  const parts = data.split(':');
  const cmd = parts[1];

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
      msgId!,
      '✍️ Отправьте норму за неделю — количество сообщений (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:norm' }]]
    );
    return;
  }

  if (cmd === 'roles') {
    await answerCb(env.BOT_TOKEN, cbId);
    await renderRoleBookings(env, userId, msgId);
    return;
  }

  if (cmd === 'role') {
    const roleId = parts[2] as RoleId;
    if (!ROLES[roleId]) {
      await answerCb(env.BOT_TOKEN, cbId);
      return;
    }
    await answerCb(env.BOT_TOKEN, cbId);
    await renderRoleDetail(env, userId, msgId, roleId);
    return;
  }

  if (cmd === 'rstat') {
    const roleId = parts[2] as RoleId;
    const status = parts[3] as RoleBookingStatus;
    if (!ROLES[roleId] || !ROLE_STATUS[status]) {
      await answerCb(env.BOT_TOKEN, cbId);
      return;
    }
    await global.setRoleBooking(roleId, { status });
    await answerCb(env.BOT_TOKEN, cbId, 'Статус роли обновлён!');
    await renderRoleDetail(env, userId, msgId, roleId);
    return;
  }

  if (cmd === 'rholder') {
    const roleId = parts[2] as RoleId;
    if (!ROLES[roleId]) {
      await answerCb(env.BOT_TOKEN, cbId);
      return;
    }
    await global.setAdminSession(userId, {
      ...session,
      awaitingInput: 'roleholder',
      pendingRoleId: roleId,
    });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId!,
      `✍️ Роль: <b>${esc(ROLES[roleId].name)}</b>\nОтправьте @username, ID или перешлите сообщение того, кто её занимает (или /cancel):`,
      [[{ text: '❌ Отмена', callback_data: `adm:role:${roleId}` }]]
    );
    return;
  }

  if (cmd === 'access') {
    const admins = await global.listAdmins();
    const body =
      admins.length > 0
        ? admins.map((a) => `• <code>${a.id}</code>${a.name ? ` — ${esc(a.name)}` : ''}`).join('\n')
        : '<i>Пока никого. Выдайте доступ по Telegram ID.</i>';
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId!,
      `👥 <b>Доступ к терминалу ASUNARO</b>\n\n${body}\n\n<i>Пароля больше нет: доступ выдаётся администратором вручную.</i>`,
      [
        [
          { text: '➕ Выдать доступ', callback_data: 'adm:grant_ask' },
          { text: '➖ Забрать доступ', callback_data: 'adm:revoke_ask' },
        ],
        [{ text: '⬅️ Назад', callback_data: 'adm:home' }],
      ]
    );
    return;
  }

  if (cmd === 'grant_ask') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'grant' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId!,
      '➕ Пришлите числовой <b>Telegram ID</b> пользователя или <b>перешлите</b> любое его сообщение (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:access' }]]
    );
    return;
  }

  if (cmd === 'revoke_ask') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'revoke' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId!,
      '➖ Пришлите числовой <b>Telegram ID</b>, у которого забрать доступ (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:access' }]]
    );
    return;
  }

  if (cmd === 'chats') {
    const chats = await global.listChats();
    const btns: InlineButton[][] = chats.slice(0, 10).map((c) => [
      {
        text: `${c.chatId === session.selectedChatId ? '👉 ' : ''}${c.approved ? '✅' : '⛔'} ${c.title}`,
        callback_data: `adm:selchat:${c.chatId}`,
      },
      {
        text: c.approved ? 'Убрать допуск' : 'Одобрить',
        callback_data: `adm:apchat:${c.chatId}`,
      },
    ]);
    btns.push([{ text: '⬅️ Назад', callback_data: 'adm:home' }]);
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId!,
      '💬 <b>Привязанные чаты (флуды)</b>\nВыберите чат для управления:',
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
    await renderAdminHome(env, userId, msgId);
    return;
  }

  if (cmd === 'fm_menu') {
    const btns: InlineButton[][] = (Object.keys(FLOOR_MASTERS) as FloorMasterId[]).map((id) => {
      const fm = FLOOR_MASTERS[id];
      return [{ text: `${fm.emoji} ${fm.name}`, callback_data: `adm:set_fm:${id}` }];
    });
    btns.push([{ text: '⬅️ Назад', callback_data: 'adm:home' }]);
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(env.BOT_TOKEN, userId, msgId!, '🎭 <b>Выберите Ведущего (Floor Master):</b>', btns);
    return;
  }

  if (cmd === 'set_fm' && session.selectedChatId) {
    const fmId = parts[2] as FloorMasterId;
    await global.updateChatSettings(session.selectedChatId, { floorMaster: fmId });
    await answerCb(env.BOT_TOKEN, cbId, `Ведущий: ${FLOOR_MASTERS[fmId].name}`);
    await renderAdminHome(env, userId, msgId);
    return;
  }

  if (cmd === 'toggle_mode' && session.selectedChatId) {
    const s = await global.getChatSettings(session.selectedChatId);
    const next = s.mode === 'mafia' ? 'classic' : 'mafia';
    await global.updateChatSettings(session.selectedChatId, { mode: next });
    await answerCb(env.BOT_TOKEN, cbId, `Режим: ${next}`);
    await renderAdminHome(env, userId, msgId);
    return;
  }

  if (cmd === 'toggle_vote' && session.selectedChatId) {
    const s = await global.getChatSettings(session.selectedChatId);
    await global.updateChatSettings(session.selectedChatId, { openVote: !s.openVote });
    await answerCb(env.BOT_TOKEN, cbId, !s.openVote ? 'Открытое голосование' : 'Тайное голосование');
    await renderAdminHome(env, userId, msgId);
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
      [{ text: '⬅️ Назад', callback_data: 'adm:home' }],
    ];
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(env.BOT_TOKEN, userId, msgId!, '⏱ <b>Настройка таймеров и порога игроков:</b>', btns);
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
      msgId!,
      `🎮 <b>Управление игрой в чате</b>\n${status}`,
      [
        [{ text: '▶️ Принудительный старт / Скип фазы', callback_data: 'adm:g_skip' }],
        [{ text: '🛑 Остановить игру немедленно', callback_data: 'adm:g_stop' }],
        [{ text: '⬅️ Назад', callback_data: 'adm:home' }],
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
      msgId!,
      '📢 <b>Голос Флор-мастера</b>\nОтправьте следующим сообщением текст для публикации во флуд (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:home' }]]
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
    await editMsg(env.BOT_TOKEN, userId, msgId!, `🚫 <b>Бан-лист игроков:</b>\n${text}`, [
      [
        { text: '➕ Забанить', callback_data: 'adm:ban_ask' },
        { text: '➖ Разбанить', callback_data: 'adm:unban_ask' },
      ],
      [{ text: '⬅️ Назад', callback_data: 'adm:home' }],
    ]);
    return;
  }

  if (cmd === 'ban_ask') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'ban' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId!,
      '🚫 Отправьте числовой <b>Telegram ID</b> (можно через пробел указать причину) или просто <b>перешлите сообщение</b> нарушителя (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:home' }]]
    );
    return;
  }

  if (cmd === 'unban_ask') {
    await global.setAdminSession(userId, { ...session, awaitingInput: 'unban' });
    await answerCb(env.BOT_TOKEN, cbId);
    await editMsg(
      env.BOT_TOKEN,
      userId,
      msgId!,
      '✅ Отправьте числовой <b>Telegram ID</b> для разбана (или /cancel):',
      [[{ text: '❌ Отмена', callback_data: 'adm:home' }]]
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
    await editMsg(env.BOT_TOKEN, userId, msgId!, `📊 <b>Статистика выбранного чата:</b>\n${body}`, [
      [{ text: '⬅️ Назад', callback_data: 'adm:home' }],
    ]);
    return;
  }

  if (cmd === 'logout') {
    await global.logoutAdmin(userId);
    await answerCb(env.BOT_TOKEN, cbId, 'Терминал закрыт.');
    await editMsg(env.BOT_TOKEN, userId, msgId!, '🔒 Терминал ASUNARO закрыт.');
    return;
  }

  await answerCb(env.BOT_TOKEN, cbId);
}
