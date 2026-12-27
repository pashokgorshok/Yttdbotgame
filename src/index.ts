import { Env } from './types';
import { ROLES } from './yttdData';
import { askGemini } from './gemini';
import {
  TgUpdate,
  TgMessage,
  TgUser,
  answerCb,
  editMsg,
  esc,
  isTgChatAdmin,
  sendMsg,
  tgCall,
  deleteMsg,
  userLink,
} from './telegram';
import {
  handleAdminCallback,
  handleAdminInput,
  renderAdminHome,
} from './adminPanel';
import { getWeek } from './cleanup';

export { GlobalStoreDO } from './globalStore';
export { GameRoomDO } from './gameRoom';

function rulesText(withAutoDeleteNote = false, weeklyNorm = 0): string {
  const note = withAutoDeleteNote
    ? `\n\n<i>⏳ Это сообщение исчезнет через минуту, чтобы не засорять чат.</i>`
    : '';
  const norm = weeklyNorm
    ? `\n\n📌 <b>Норма за неделю:</b> ${weeklyNorm} сообщений (пн–вс, по МСК)`
    : '';
  return (
    `╔══ 📖 <b>ПРАВИЛА · ОСНОВНАЯ ИГРА YTTD</b> ══╗\n\n` +
    Object.values(ROLES)
      .map((r) => `${r.emoji} <b>${r.name}</b>\n${r.shortDesc}`)
      .join('\n\n') +
    `\n\n<b>Команды в чате:</b>\n` +
    `/newgame — открыть набор\n` +
    `/startgame — начать игру\n` +
    `/stopgame — остановить игру (админы)\n` +
    `/skip — пропустить фазу (админы)\n` +
    `/top — топ выживших флуда\n` +
    `/rules — правила (удаляются через минуту)\n` +
    `/ai — вопрос ИИ-помощнику\n` +
    `/id — свой ID и ID чата\n` +
    `/bind — привязать чат к админке` +
    norm +
    note
  );
}

function toMember(u: TgUser) {
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ');
  return { id: u.id, name, username: u.username };
}

/** Вход/выход участников: короткие сообщения, самоудаляются через минуту */
async function handleMembership(
  env: Env,
  global: DurableObjectStub<import('./globalStore').GlobalStoreDO>,
  chatId: number,
  msg: TgMessage
): Promise<void> {
  const joined = (msg.new_chat_members || []).filter((m: TgUser) => !m.is_bot);
  const left = msg.left_chat_member;

  for (const u of joined) {
    await global.trackMember(chatId, toMember(u));
    const sent = await sendMsg(
      env.BOT_TOKEN,
      chatId,
      `🩸 ${userLink(u.id, u.first_name)} вошёл во Флуд. Пусть выживёт сильнейший!`
    );
    if (sent) await global.scheduleAutoDelete(chatId, sent.message_id, 60);
  }
  if (left && !left.is_bot) {
    await global.removeMember(chatId, left.id);
    const sent = await sendMsg(
      env.BOT_TOKEN,
      chatId,
      `🚪 ${userLink(left.id, left.first_name)} покинул Флуд. Ошейник не спас...`
    );
    if (sent) await global.scheduleAutoDelete(chatId, sent.message_id, 60);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Удобная привязка вебхука: https://<worker>.workers.dev/setup?key=<секрет>
    // Секрет берётся из переменных ADMIN_PASSWORD или WEBHOOK_SECRET (дефолта больше нет)
    if (url.pathname === '/setup') {
      const key = url.searchParams.get('key');
      const expected = (env.ADMIN_PASSWORD || env.WEBHOOK_SECRET || '').trim();
      if (!expected || key !== expected) {
        return new Response('Forbidden', { status: 403 });
      }
      const webhookUrl = `${url.origin}/webhook`;
      const payload: Record<string, unknown> = { url: webhookUrl };
      if (env.WEBHOOK_SECRET) payload.secret_token = env.WEBHOOK_SECRET;
      const res = await tgCall(env.BOT_TOKEN, 'setWebhook', payload);
      return Response.json({ webhookUrl, telegram: res });
    }

    if (request.method !== 'POST' || url.pathname !== '/webhook') {
      return new Response('YTTD ASUNARO Bot is running.', { status: 200 });
    }

    if (env.WEBHOOK_SECRET) {
      const header = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
      if (header !== env.WEBHOOK_SECRET) {
        return new Response('Unauthorized', { status: 401 });
      }
    }

    // Ошибка не должна заставлять Telegram слать один и тот же апдейт по кругу
    try {
      const update = (await request.json()) as TgUpdate;
      await handleUpdate(env, update);
    } catch (err) {
      console.error('Update error:', err);
    }
    return new Response('OK', { status: 200 });
  },
};

async function handleUpdate(env: Env, update: TgUpdate): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));

  // --- CALLBACK QUERIES ---
  if (update.callback_query) {
    const cb = update.callback_query;
    const data = cb.data || '';
    const chat = cb.message?.chat;
    const user = cb.from;

    if (chat?.type === 'private') {
      await global.registerPmUser(user);

      if (data.startsWith('adm:')) {
        await handleAdminCallback(env, cb.id, user.id, cb.message?.message_id, data);
        return;
      }
      if (data.startsWith('charsec:')) {
  const [, chatIdStr, sec, pageStr] = data.split(':');
  const page = Number(pageStr) || 0;
  const cid = Number(chatIdStr) || 0;
  const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(cid ? `chat:${cid}` : 'pm-helper'));
  // передаём message_id, чтобы редактировать
  await room.sendCharPickerPm(user.id, cid || undefined, sec, page, cb.message?.message_id);
  await answerCb(env.BOT_TOKEN, cb.id);
  return;
      }

      if (data === 'noop') {
        await answerCb(env.BOT_TOKEN, cb.id);
        return;
      }

      if (data.startsWith('setchar:')) {
        const [, chatIdStr, charId] = data.split(':');
        await global.setFavoriteChar(user.id, charId);
        let msgText = `🎭 Любимый персонаж сохранён!`;
        const cid = Number(chatIdStr);
        if (cid !== 0) {
          const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${cid}`));
          msgText = await room.setPlayerCharInLobby(user.id, charId);
        }
        await answerCb(env.BOT_TOKEN, cb.id, 'Персонаж обновлён!');
        if (cb.message?.message_id) {
          await editMsg(env.BOT_TOKEN, user.id, cb.message.message_id, msgText);
        }
        return;
      }

      if (data.startsWith('n:')) {
        const [, chatIdStr, act, target] = data.split(':');
        const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${chatIdStr}`));
        await room.handleNightPmAction(cb.id, cb.message?.message_id, user.id, act, target);
        return;
      }

      await answerCb(env.BOT_TOKEN, cb.id);
      return;
    }

    if (chat && (chat.type === 'group' || chat.type === 'supergroup')) {
      const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${chat.id}`));
      await room.handleGroupCallback(cb.id, user, data);
      return;
    }
    return;
  }

  // --- MESSAGES ---
  const msg = update.message;
  if (!msg || !msg.from) return;

  // Авторегистрация + приветствие при добавлении бота
  if (msg.new_chat_members && msg.chat.type !== 'private') {
    const me = await global.getBotUsername();
    // Приветствуем только когда добавили именно этого бота, а не любого
    const botAdded = msg.new_chat_members.some((m) => m.is_bot && m.username === me);
    await global.registerChat(msg.chat.id, msg.chat.title || 'Флуд по YTTD');

    if (botAdded) {
      await sendMsg(
        env.BOT_TOKEN,
        msg.chat.id,
        `🩸 <b>Добро пожаловать в Основную Игру (YTTD)!</b>\n\n` +
          `Я бот для проведения игр по мотивам Your Turn To Die.\n\n` +
          `<b>Основные команды:</b>\n` +
          `/newgame — открыть набор в игру\n` +
          `/startgame — начать игру\n` +
          `/stopgame — остановить (только админы)\n` +
          `/rules — правила и роли (удалятся через минуту)\n` +
          `/ai — вопрос ИИ-помощнику\n` +
          `/id — свой ID и ID чата\n` +
          `/top — таблица побед\n` +
          `/bind — привязать чат к админке\n\n` +
          `<i>Сделайте меня администратором с правом «Удаление сообщений», чтобы я мог чистить чат ночью, удалять правила и приветствия.</i>`
      );
    }
  }

  const text = (msg.text || '').trim();

  // --- ЛИЧНЫЕ СООБЩЕНИЯ ---
  if (msg.chat.type === 'private') {
    const user = msg.from;
    await global.registerPmUser(user);

    // Если админ вводит текст для бродкаста, бана, доступа или записи ролей
    if (await handleAdminInput(env, msg)) return;

    if (text === '/admin') {
      if (await global.isAdmin(user.id)) {
        await renderAdminHome(env, user.id);
      } else {
        await sendMsg(
          env.BOT_TOKEN,
          user.id,
          '🔐 <b>Доступ к терминалу ASUNARO — только по приглашению.</b>\n' +
            'Попросите администратора выдать вам доступ через раздел «👥 Доступ» админ-панели.'
        );
      }
      return;
    }

    if (text.startsWith('/start')) {
      const param = text.split(/\s+/)[1] || '';
      if (param.startsWith('join_')) {
        const chatId = Number(param.slice(5));
        if (Number.isFinite(chatId) && chatId !== 0) {
          const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${chatId}`));
          const reply = await room.joinFromPmDeepLink(user);
          await sendMsg(env.BOT_TOKEN, user.id, reply);
          return;
        }
      }

      await sendMsg(
        env.BOT_TOKEN,
        user.id,
        `🩸 <b>Добро пожаловать в Основную Игру (YTTD)!</b>\n` +
          `Теперь я смогу присылать вам Карту Роли и ночные задания.\n\n` +
          `🎭 Нажмите /char чтобы выбрать любимого персонажа YTTD.\n` +
          `📖 Нажмите /rules чтобы изучить роли.`
      );
      return;
    }

    if (text === '/char') {
      const dummyRoom = env.GAME_ROOM.get(env.GAME_ROOM.idFromName('pm-helper'));
      await dummyRoom.sendCharPickerPm(user.id);
      return;
    }

    if (text === '/rules') {
      // В ЛС норму показываем, только если чат один (иначе неясно, чья она)
      const chats = await global.listChats();
      const norm = chats.length === 1 ? chats[0].settings.weeklyNorm || 0 : 0;
      await sendMsg(env.BOT_TOKEN, user.id, rulesText(false, norm));
      return;
    }

    // ИИ-помощник (Gemini) в ЛС — ответ остаётся навсегда
    if (text.startsWith('/ai') || text.startsWith('/ask')) {
      const question = text.split(/\s+/).slice(1).join(' ').trim();
      if (!question) {
        await sendMsg(
          env.BOT_TOKEN,
          user.id,
          '🤖 Напишите вопрос после команды: <code>/ai как играть за Ключника?</code>'
        );
        return;
      }
      const answer = await askGemini(env, question);
      // gemini.ts возвращает готовое HTML-сообщение (включая текст ошибок)
      await sendMsg(env.BOT_TOKEN, user.id, answer);
      return;
    }

    return;
  }

  // --- ГРУППОВЫЕ ЧАТЫ (ФЛУДЫ) ---
  if (msg.chat.type === 'group' || msg.chat.type === 'supergroup') {
    const chatId = msg.chat.id;
    const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${chatId}`));
    const chatTitle = msg.chat.title || 'Флуд по YTTD';

    // Вход/выход участников: бот видит их и пишет короткие сообщения,
    // которые через минуту удаляются сами
    if (msg.new_chat_members || msg.left_chat_member) {
      await global.registerChat(chatId, chatTitle);
      await handleMembership(env, global, chatId, msg);
      return;
    }

    // Ограничение чата: ночь — все молчат, мёртвые — молчат всегда во время игры
    // Админы чата и бот-админы могут писать
    const muteReason = await room.getMuteReason(msg.from.id);
    if (muteReason) {
      const isBotAdm = await global.isAdmin(msg.from.id);
      const isChatAdm = await isTgChatAdmin(env.BOT_TOKEN, chatId, msg.from.id);
      if (!isBotAdm && !isChatAdm) {
        await deleteMsg(env.BOT_TOKEN, chatId, msg.message_id);
        return;
      }
    }

    // Считаем сообщения для нормы (команды, боты и служебный аккаунт Telegram не в счёт)
    if (!text.startsWith('/')) {
      if (!msg.from.is_bot && msg.from.id !== 777000) {
        await global.trackMember(chatId, toMember(msg.from), getWeek().key);
      }
      return;
    }

    const cmd = text.split(/[@\s]/)[0].toLowerCase();
    if (cmd === '/newgame' || cmd === '/game' || cmd === '/yttd') {
      await room.openLobby(chatId, chatTitle, msg.from);
      return;
    }

    if (cmd === '/startgame') {
      await room.tryCommandStart(chatId, msg.from.id);
      return;
    }

    if (cmd === '/stopgame') {
      const ok =
        (await global.isAdmin(msg.from.id)) ||
        (await isTgChatAdmin(env.BOT_TOKEN, chatId, msg.from.id));
      if (!ok) {
        await sendMsg(env.BOT_TOKEN, chatId, '⛔ Остановить игру может только администратор.');
        return;
      }
      await room.forceStop(chatId, msg.from.first_name);
      return;
    }

    if (cmd === '/skip') {
      const ok =
        (await global.isAdmin(msg.from.id)) ||
        (await isTgChatAdmin(env.BOT_TOKEN, chatId, msg.from.id));
      if (!ok) return;
      await room.forceSkip(chatId);
      return;
    }

    if (cmd === '/rules') {
      // Правила в группе живут ровно минуту: удаляется и сам пост, и команда
      const norm = (await global.getChatSettings(chatId)).weeklyNorm || 0;
      const sent = await sendMsg(env.BOT_TOKEN, chatId, rulesText(true, norm));
      if (sent) await global.scheduleAutoDelete(chatId, sent.message_id, 60);
      if (msg.message_id) await global.scheduleAutoDelete(chatId, msg.message_id, 60);
      return;
    }

    if (cmd === '/id') {
      const sent = await sendMsg(
        env.BOT_TOKEN,
        chatId,
        `🆔 Ваш Telegram ID: <code>${msg.from.id}</code>\n💬 ID этого чата: <code>${chatId}</code>\n\n` +
          `<i>ID нужен администратору, чтобы выдать доступ через раздел «👥 Доступ».</i>`
      );
      if (sent) await global.scheduleAutoDelete(chatId, sent.message_id, 60);
      if (msg.message_id) await global.scheduleAutoDelete(chatId, msg.message_id, 60);
      return;
    }

    if (cmd === '/ai' || cmd === '/ask') {
      const question = text.split(/\s+/).slice(1).join(' ').trim();
      if (msg.message_id) await global.scheduleAutoDelete(chatId, msg.message_id, 30);
      if (!question) {
        const hint = await sendMsg(
          env.BOT_TOKEN,
          chatId,
          '🤖 Напишите вопрос после команды: <code>/ai как играть за Мудреца?</code>'
        );
        if (hint) await global.scheduleAutoDelete(chatId, hint.message_id, 30);
        return;
      }
      const answer = await askGemini(env, question);
      // Ответ Gemini удаляется сам через 2 минуты, чтобы не засорять чат
      const sent = await sendMsg(env.BOT_TOKEN, chatId, answer);
      if (sent) await global.scheduleAutoDelete(chatId, sent.message_id, 120);
      return;
    }

    if (cmd === '/top') {
      const top = await global.getChatTop(chatId);
      const body =
        top.length > 0
          ? top
              .map(
                (s, i) =>
                  `${i + 1}. <b>${esc(s.name)}</b> — 🏆 ${s.wins} побед (${s.games} игр)`
              )
              .join('\n')
          : '<i>Пока не сыграно ни одной игры.</i>';
      await sendMsg(env.BOT_TOKEN, chatId, `🏆 <b>ТАБЛИЦА ВЫЖИВШИХ</b>\n\n${body}`);
      return;
    }

    if (cmd === '/bind') {
      await global.registerChat(chatId, chatTitle);
      await sendMsg(
        env.BOT_TOKEN,
        chatId,
        `🔗 Чат <b>${esc(chatTitle)}</b> (<code>${chatId}</code>) привязан к терминалу ASUNARO!`
      );
      return;
    }
  }
}
