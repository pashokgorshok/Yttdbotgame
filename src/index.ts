import { Env } from './types';
import { ROLES } from './yttdData';
import {
  TgUpdate,
  answerCb,
  editMsg,
  esc,
  isTgChatAdmin,
  sendMsg,
  tgCall,
  deleteMsg,
} from './telegram';
import {
  handleAdminCallback,
  handleAdminInput,
  renderAdminHome,
} from './adminPanel';

export { GlobalStoreDO } from './globalStore';
export { GameRoomDO } from './gameRoom';

function rulesText(): string {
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
    `/bind — привязать чат к админке`
  );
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

    const update = (await request.json()) as TgUpdate;
    await handleUpdate(env, update);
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
        await room.sendCharPickerPm(user.id, cid || undefined, sec, page);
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
    const botAdded = msg.new_chat_members.some((m) => m.is_bot);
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
          `/rules — правила и роли\n` +
          `/top — таблица побед\n` +
          `/bind — привязать чат к админке\n\n` +
          `<i>Сделайте меня администратором с правом «Удаление сообщений», чтобы я мог чистить чат ночью и от мёртвых.</i>`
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
      await sendMsg(env.BOT_TOKEN, user.id, rulesText());
      return;
    }

    return;
  }

  // --- ГРУППОВЫЕ ЧАТЫ (ФЛУДЫ) ---
  if (msg.chat.type === 'group' || msg.chat.type === 'supergroup') {
    const chatId = msg.chat.id;
    const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${chatId}`));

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

    if (!text.startsWith('/')) return;

    const cmd = text.split(/[@\s]/)[0].toLowerCase();
    const chatTitle = msg.chat.title || 'Флуд по YTTD';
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
      await sendMsg(env.BOT_TOKEN, chatId, rulesText());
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
