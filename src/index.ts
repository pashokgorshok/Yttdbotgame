import { Env } from './types';
import { CLAIM_MARKS, ROLES, findChar, getChar } from './yttdData';
import { askGemini, askGeminiAdmin } from './gemini';
import {
  TgUpdate,
  TgMessage,
  TgUser,
  answerCb,
  deleteMsg,
  editMsg,
  esc,
  forwardMsg,
  getChatHistory,
  isTgChatAdmin,
  sendMsg,
  tgCall,
  userLink,
} from './telegram';
import {
  handleAdminCallback,
  handleAdminInput,
  renderAdminHome,
} from './adminPanel';
import { getWeek } from './cleanup';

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
    `/report (в ответ) — жалоба админам\n` +
    `/info (в ответ) — карточка участника\n` +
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

/**
 * Репорт: /report в ответ на сообщение.
 * В ЛС каждого админа уходит полноценное сообщение: кто пожаловался, на кого,
 * из какого чата + само сообщение (копированием/пересылкой, а при неудаче — текстом).
 */
async function handleReport(
  env: Env,
  global: DurableObjectStub<import('./globalStore').GlobalStoreDO>,
  chatId: number,
  msg: TgMessage
): Promise<void> {
  const target = msg.reply_to_message;
  if (!target) {
    const hint = await sendMsg(
      env.BOT_TOKEN,
      chatId,
      '⚠️ Отправьте <code>/report</code> <b>в ответ</b> на сообщение, на которое жалуетесь.'
    );
    if (hint) await global.scheduleAutoDelete(chatId, hint.message_id, 30);
    if (msg.message_id) await global.scheduleAutoDelete(chatId, msg.message_id, 30);
    return;
  }

  const admins = await global.listAdmins();
  if (admins.length === 0) {
    const hint = await sendMsg(env.BOT_TOKEN, chatId, '⚠️ В боте ещё нет админ-состава — некому переслать репорт.');
    if (hint) await global.scheduleAutoDelete(chatId, hint.message_id, 30);
    return;
  }

  const reporter = msg.from;
  if (!reporter) return;
  const offender = target.from;
  const link =
    chatId <= -100 && target.message_id
      ? `\n🔗 <a href="https://t.me/c/${String(chatId).slice(4)}/${target.message_id}">Открыть в чате</a>`
      : '';
  const header =
    `🚨 <b>НОВЫЙ РЕПОРТ</b>\n` +
    `Кинул репорт: ${userLink(reporter.id, reporter.first_name)}\n` +
    `Репорт на: ${offender ? userLink(offender.id, offender.first_name) : '<i>неизвестно</i>'}\n` +
    `💬 Чат: ${esc(msg.chat.title || String(chatId))}` +
    (reporter.username ? ` (@${esc(reporter.username)})` : '') +
    link;

  // Текст жалобы обязательно попадает в ЛС, даже если копирование запрещено
  const content = target.text || target.caption || '';
  const fallback = content
    ? `<i>Содержимое сообщения:</i>\n<blockquote>${esc(content)}</blockquote>`
    : '<i>Сообщение без текста (фото, стикер, голосовое и т.п.).</i>';

  let delivered = 0;
  const deliveredTo: string[] = [];
  const failedTo: string[] = [];
  for (const a of admins) {
    const label = a.name ? esc(a.name) : `<code>${a.id}</code>`;
    try {
      const sent = await sendMsg(env.BOT_TOKEN, a.id, header);
      if (!sent) {
        failedTo.push(label);
        continue;
      }
      delivered += 1;
      deliveredTo.push(label);
      const copied = target.message_id
        ? await forwardMsg(env.BOT_TOKEN, chatId, target.message_id, a.id)
        : false;
      if (!copied) await sendMsg(env.BOT_TOKEN, a.id, fallback);
    } catch (err) {
      console.error('Report delivery error:', err);
      failedTo.push(label);
    }
  }

  // Страховка: если в ЛС не ушло ни одного репорта (админы не нажимали /start у бота),
  // оставляем жалобу в самом чате, чтобы она не потерялась
  if (delivered === 0) {
    const emergency = await sendMsg(
      env.BOT_TOKEN,
      chatId,
      `🚨 <b>Репорт</b> (в ЛС админам не доставлено — им нужно один раз нажать /start у бота)\n` +
        `${header.replace('🚨 <b>НОВЫЙ РЕПОРТ</b>\n', '')}\n` +
        fallback
    );
    if (emergency) await global.scheduleAutoDelete(chatId, emergency.message_id, 600);
  }

  const confirm = await sendMsg(
    env.BOT_TOKEN,
    chatId,
    (delivered > 0
      ? `✅ Репорт отправлен админ-составу (${delivered}): ${deliveredTo.join(', ')}.`
      : '⚠️ В ЛС доставить не удалось — репорт оставлен в чате.') +
      (failedTo.length
        ? `\n⚠️ Не дошло: ${failedTo.join(', ')} — этим админам нужно нажать /start у бота.`
        : '')
  );
  if (confirm) await global.scheduleAutoDelete(chatId, confirm.message_id, 30);
  if (msg.message_id) await global.scheduleAutoDelete(chatId, msg.message_id, 30);
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Удобная привязка вебхука: https://<worker>.workers.dev/setup?key=<секрет>
    // Секрет берётся из ADMIN_PASSWORD или WEBHOOK_SECRET; WEBHOOK_SECRET обязателен
    if (url.pathname === '/setup') {
      const key = (url.searchParams.get('key') || '').trim();
      const expected = (env.ADMIN_PASSWORD || env.WEBHOOK_SECRET || '').trim();
      if (!expected || key.length !== expected.length || key !== expected) {
        return new Response('Forbidden', { status: 403 });
      }
      const webhookUrl = `${url.origin}/webhook`;
      // Если WEBHOOK_SECRET не задан, хотя бы привязываем вебхук — иначе бот молчит совсем
      const res = await tgCall(env.BOT_TOKEN, 'setWebhook', {
        url: webhookUrl,
        ...(env.WEBHOOK_SECRET ? { secret_token: env.WEBHOOK_SECRET } : {}),
        allowed_updates: ['message', 'edited_message', 'callback_query'],
        drop_pending_updates: false,
      });
      const info = await tgCall<{ url?: string; pending_update_count?: number; last_error_message?: string }>(
        env.BOT_TOKEN,
        'getWebhookInfo',
        {}
      );
      const okHook = res.ok && info.ok;
      const html =
        `<!doctype html><meta charset="utf-8"><title>Webhook</title>` +
        `<body style="font-family:system-ui;max-width:640px;margin:40px auto;line-height:1.5">` +
        `<h2>${okHook ? '✅ Вебхук привязан' : '❌ Не удалось привязать вебхук'}</h2>` +
        `<p><b>URL:</b> <code>${webhookUrl}</code></p>` +
        `<p><b>secret_token:</b> ${env.WEBHOOK_SECRET ? 'задан (Telegram будет присылать заголовок)' : '❌ НЕ задан — добавьте <code>wrangler secret put WEBHOOK_SECRET</code>'}</p>` +
        `<p><b>Зарегистрировано в Telegram:</b> <code>${info.result?.url || '—'}</code><br>` +
        `<b>В очереди апдейтов:</b> ${info.result?.pending_update_count ?? '—'}` +
        (info.result?.last_error_message ? `<br><b>Последняя ошибка:</b> ${info.result.last_error_message}` : '') +
        `</p>` +
        (res.description ? `<p><b>Ответ Telegram:</b> ${res.description}</p>` : '') +
        `<p>Дальше: откройте бота в ЛС и отправьте <code>/diag</code> → «📨 Тест репорта».</p>` +
        `</body>`;
      return new Response(html, { status: okHook ? 200 : 502, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }

    if (request.method !== 'POST' || url.pathname !== '/webhook') {
      return new Response('YTTD ASUNARO Bot is running.', { status: 200 });
    }

    // Секрет вебхука: Telegram передаёт его в заголовке X-Telegram-Bot-Api-Secret-Token.
    // Заголовка не будет, если вебхук когда-то зарегистрировали без secret_token
    // (или WEBHOOK_SECRET появился позже регистрации) — тогда все апдейты падали в 401
    // и бот «молчал». Поэтому: запросы из сети Telegram принимаем и сами чиним вебхук,
    // а всё остальное — по-прежнему только с правильным секретом.
    const secret = (env.WEBHOOK_SECRET || '').trim();
    const header = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    const authorized = Boolean(secret) && header.length === secret.length && header === secret;

    if (!authorized) {
      const fromTelegram = (request.cf as { asOrganization?: string } | undefined)?.asOrganization === 'Telegram Messenger Network';
      if (!fromTelegram) {
        console.error('Webhook 401: неверный или отсутствующий X-Telegram-Bot-Api-Secret-Token');
        return new Response('Unauthorized', { status: 401 });
      }
      console.error(
        secret
          ? 'Webhook без secret_token: запрос от Telegram, перерегистрирую вебхук с секретом'
          : 'Webhook без секрета: WEBHOOK_SECRET не задан — обрабатываю апдейты только из сети Telegram'
      );
      if (secret) await repairWebhook(env, url.origin, ctx);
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

/**
 * Перерегистрирует вебхук с secret_token, если он был настроен без секрета.
 * Не чаще раза в 10 минут, чтобы этим нельзя было спамить Bot API.
 */
async function repairWebhook(env: Env, origin: string, ctx?: ExecutionContext): Promise<void> {
  const global = env.GLOBAL_STORE.get(env.GLOBAL_STORE.idFromName('global'));
  try {
    if (!(await global.takeWebhookFixSlot())) return;
  } catch (err) {
    console.error('Webhook repair slot error:', err);
    return;
  }
  const job = tgCall(env.BOT_TOKEN, 'setWebhook', {
    url: `${origin}/webhook`,
    secret_token: env.WEBHOOK_SECRET,
    allowed_updates: ['message', 'edited_message', 'callback_query'],
    drop_pending_updates: false,
  }).then((res) => {
    if (!res.ok) console.error('Webhook repair failed:', res.description);
    else console.log('Webhook перерегистрирован с secret_token:', `${origin}/webhook`);
  });
  if (ctx?.waitUntil) ctx.waitUntil(job);
  else await job;
}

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
        const page = Math.max(0, Number(pageStr) || 0);
        const cid = Number(chatIdStr) || 0;
        const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(cid ? `chat:${cid}` : 'pm-helper'));
        await room.sendCharPickerPm(user.id, cid || undefined, sec, page, cb.message?.message_id);
        await answerCb(env.BOT_TOKEN, cb.id);
        return;
      }

      if (data === 'diag:report') {
        if (!(await global.isAdmin(user.id))) {
          await answerCb(env.BOT_TOKEN, cb.id, 'Только для админ-состава.', true);
          return;
        }
        const admins = await global.listAdmins();
        let okCount = 0;
        const failed: string[] = [];
        for (const a of admins) {
          const sent = await sendMsg(
            env.BOT_TOKEN,
            a.id,
            '🧪 <b>Тест репорта</b>\n' +
              'Это проверочное сообщение из /diag.\n' +
              'Если вы его видите — /report и сигналы о занятых ролях будут приходить вам в ЛС.'
          );
          if (sent) okCount += 1;
          else failed.push(`<code>${a.id}</code>`);
        }
        await answerCb(env.BOT_TOKEN, cb.id, `Доставлено ${okCount}/${admins.length}`, okCount === 0);
        await sendMsg(
          env.BOT_TOKEN,
          user.id,
          okCount === admins.length
            ? `✅ Тест репорта: доставлено всем админам (${okCount}).`
            : `⚠️ Тест репорта: доставлено ${okCount}/${admins.length}.` +
                (failed.length ? `\nНе дошло: ${failed.join(', ')} — им нужно нажать /start у бота.` : '')
        );
        return;
      }

      if (data === 'noop') {
        await answerCb(env.BOT_TOKEN, cb.id);
        return;
      }

      if (data.startsWith('unclaim:')) {
        const charId = data.split(':')[1] || '';
        const ch = findChar(charId, await global.getCustomChars()) || {
          emoji: '🎭',
          name: charId || 'персонаж',
        };
        const res = await global.releaseChar(user.id, charId);
        if (res === 'released') {
          await answerCb(env.BOT_TOKEN, cb.id, 'Роль освобождена');
          if (cb.message?.message_id) {
            await editMsg(
              env.BOT_TOKEN,
              user.id,
              cb.message.message_id,
              `✅ Роль ${ch.emoji} <b>${esc(ch.name)}</b> освобождена — её может занять другой игрок.\n` +
                `<i>Выбрать нового персонажа: /char</i>`,
              [[{ text: '⬅️ К списку персонажей', callback_data: 'charsec:0:canon:0' }]]
            );
          }
        } else if (res === 'admin-locked') {
          await answerCb(env.BOT_TOKEN, cb.id, 'Ваш выбор снят, но бронь админ-состава осталась.', true);
          if (cb.message?.message_id) {
            await editMsg(
              env.BOT_TOKEN,
              user.id,
              cb.message.message_id,
              `✅ Ваш выбор ${ch.emoji} <b>${esc(ch.name)}</b> снят.\n` +
                `⛔ Роль осталась закреплённой админ-составом — её снимут в «🎭 Запись ролей».\n` +
                `<i>Выбрать другого персонажа: /char</i>`
            );
          }
        } else {
          await answerCb(
            env.BOT_TOKEN,
            cb.id,
            'Эта роль закреплена админ-составом — попросите админа снять бронь в «🎭 Запись ролей».',
            true
          );
        }
        return;
      }

      if (data.startsWith('setchar:')) {
        const [, chatIdStr, charId] = data.split(':');
        const ch = findChar(charId, await global.getCustomChars());
        if (!ch) {
          await answerCb(env.BOT_TOKEN, cb.id, '⛔ Такого персонажа нет в списке.', true);
          return;
        }
        // Персонаж занят (💍/🌚/🪡 в «Записи ролей» или выбрал другой игрок)
        const owner = await global.getClaimOwner(charId, user.id);
        if (owner) {
          const mark = CLAIM_MARKS[owner.status] || '💍';
          // Пишем в ЛС тому, кто занял роль; если владельца нет — сигнал админ-составу
          const sent = await global.notifyClaimAttempt(charId, user);
          const note =
            sent === 'owner+admins'
              ? `Уведомление ушло владельцу роли и админ-составу — если роль не его, её освободят.`
              : sent === 'owner'
                ? `Тому, кто занял роль, отправлено уведомление — если это не он, пусть освободит роль.`
                : sent === 'admins'
                  ? `Админ-составу отправлен запрос: бронь без владельца — её снимут или назначат хозяина.`
                  : `Повторный запрос — уведомление уже отправлено недавно (антиспам 2 мин).`;
          await answerCb(
            env.BOT_TOKEN,
            cb.id,
            `⛔ ${ch.emoji} ${ch.name} ${mark} уже занят` +
              (owner.userId ? `: ${owner.name}.\n` : ` (бронь админ-состава).\n`) +
              note,
            true
          );
          return;
        }
        await global.setFavoriteChar(user.id, charId);
        let msgText = `🎭 <b>Персонаж сохранён</b>`;
        const cid = Number(chatIdStr);
        if (cid !== 0) {
          const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${cid}`));
          msgText = await room.setPlayerCharInLobby(user.id, charId);
        }
        await answerCb(env.BOT_TOKEN, cb.id, 'Персонаж обновлён!');
        if (cb.message?.message_id) {
          // Запоминаем карточку и показываем подтверждение на ней же —
          // столбик сообщений в ЛС не копится
          await global.setCharPickMsgId(user.id, cb.message.message_id);
          await editMsg(
            env.BOT_TOKEN,
            user.id,
            cb.message.message_id,
            `${msgText}\n${ch.emoji} <b>${esc(ch.name)}</b>`,
            [[{ text: '↩️ К списку персонажей', callback_data: `charsec:${cid}:canon:0` }]]
          );
        }
        return;
      }

      if (data.startsWith('n:')) {
        const [, chatIdStr, act, target] = data.split(':');
        if (!['k', 'c', 'p', 's', 'f', 'back'].includes(act)) {
          await answerCb(env.BOT_TOKEN, cb.id);
          return;
        }
        const cid = Number(chatIdStr);
        if (!Number.isFinite(cid) || cid === 0) {
          await answerCb(env.BOT_TOKEN, cb.id);
          return;
        }
        const room = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(`chat:${cid}`));
        await room.handleNightPmAction(cb.id, cb.message?.message_id, user.id, act, target);
        return;
      }

      await answerCb(env.BOT_TOKEN, cb.id);
      return;
    }

    if (chat && (chat.type === 'group' || chat.type === 'supergroup')) {
      // Отключённые из админ-панели чаты полностью игнорируются
      if (await global.isChatDisabled(chat.id)) {
        await answerCb(env.BOT_TOKEN, cb.id);
        return;
      }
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
          `/report — жалоба админам (в ответ на сообщение)\n` +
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

    if (text === '/diag' || text === '/check') {
      if (!(await global.isAdmin(user.id))) {
        await sendMsg(env.BOT_TOKEN, user.id, '🔐 Диагностика доступна только админ-составу.');
        return;
      }
      const lines: string[] = ['🩺 <b>Диагностика бота</b>', ''];
      // 1. Токен и связь с Telegram
      const me = await tgCall<{ id: number; username?: string }>(env.BOT_TOKEN, 'getMe', {});
      lines.push(
        me.ok
          ? `✅ Токен и связь: @${esc(me.result?.username || 'бот')}`
          : `❌ getMe: ${esc(me.description || 'нет ответа')}`
      );
      // 2. Вебхук
      const hook = await tgCall<{ url?: string; pending_update_count?: number; last_error_message?: string }>(
        env.BOT_TOKEN,
        'getWebhookInfo',
        {}
      );
      if (hook.ok) {
        lines.push(
          `🌐 Вебхук: ${hook.result?.url ? esc(hook.result.url) : '<i>не задан (long polling?)</i>'}` +
            (hook.result?.last_error_message ? `\n⚠️ Ошибка: ${esc(hook.result.last_error_message)}` : '')
        );
      }
      // 3. Доставка в ЛС админам — то, без чего не работают /report и сигналы о ролях
      const admins = await global.listAdmins();
      lines.push('', `👥 <b>Админ-состав (${admins.length}):</b>`);
      for (const a of admins) {
        const probe = await tgCall(env.BOT_TOKEN, 'sendChatAction', { chat_id: a.id, action: 'typing' });
        lines.push(
          `${probe.ok ? '✅' : '❌'} <code>${a.id}</code> ${esc(a.name || '')} — ${a.role}` +
            (probe.ok ? '' : `: ${esc(probe.description || 'ЛС закрыта — нажмите /start у бота')}`)
        );
      }
      // 4. Роли: сколько закреплено и сколько игроков выбрали персонажа
      const claims = await global.getClaims();
      const busy = Object.entries(claims).filter(([, c]) => c.status !== 'free');
      const owners = await global.getCharOwners();
      lines.push(
        '',
        `🎭 Занятых/забронированных ролей: <b>${busy.length}</b>`,
        `👤 Игроков с выбранным персонажем: <b>${owners.length}</b>`,
        `<i>Сигнал о занятой роли уходит владельцу, если он выбран через /char, иначе — админ-составу.</i>`
      );
      // 5. Gemini
      lines.push(
        '',
        env.GEMINI_API_KEY
          ? `🤖 Gemini: ключ задан${env.GEMINI_MODEL ? `, модель ${esc(env.GEMINI_MODEL)}` : ''}`
          : '⚠️ Gemini: ключ не задан'
      );
      lines.push(
        '',
        `<i>Если у админа ❌ — он должен один раз нажать /start у бота.</i>`,
        `<i>Если в логах Worker видны 401 на /webhook — вебхук зарегистрирован без secret_token: ` +
          `откройте в браузере <code>/setup?key=&lt;WEBHOOK_SECRET&gt;</code>.</i>`
      );
      await sendMsg(env.BOT_TOKEN, user.id, lines.join('\n'), [
        [{ text: '📨 Тест репорта', callback_data: 'diag:report' }],
      ]);
      return;
    }

    if (text.split(/[@\s]/)[0].toLowerCase() === '/start') {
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

    // ИИ-помощник (Gemini) в ЛС — ответ остаётся навсегда.
    // Админ-состав получает Gemini с полной инструкцией по админ-панели
    const pmCmd = text.split(/[@\s]/)[0].toLowerCase();
    if (pmCmd === '/ai' || pmCmd === '/ask') {
      const question = text.split(/\s+/).slice(1).join(' ').trim();
      if (!question) {
        await sendMsg(
          env.BOT_TOKEN,
          user.id,
          '🤖 Напишите вопрос после команды: <code>/ai как играть за Ключника?</code>'
        );
        return;
      }
      const answer = (await global.isAdmin(user.id))
        ? await askGeminiAdmin(env, question)
        : await askGemini(env, question);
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

    // Чат, навсегда отключённый из админ-панели: бот полностью игнорирует его
    if (await global.isChatDisabled(chatId)) return;

    // Вход/выход участников: бот видит их и пишет короткие сообщения,
    // которые через минуту удаляются сами
    if (msg.new_chat_members || msg.left_chat_member) {
      await global.registerChat(chatId, chatTitle);
      await handleMembership(env, global, chatId, msg);
      return;
    }

    const cmd = text.split(/[@\s]/)[0].toLowerCase();
    // Репорт и служебные команды не должны исчезать из-за ночного/посмертного мута
    const muteExempt = cmd === '/report' || cmd === '/жалоба';
    // Ограничение чата: ночь — все молчат, мёртвые — молчат всегда во время игры
    // Админы чата и бот-админы могут писать
    const muteReason = muteExempt ? null : await room.getMuteReason(msg.from.id);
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

    if (cmd === '/report' || cmd === '/жалоба') {
      await handleReport(env, global, chatId, msg);
      return;
    }

    // Варны: /warn, /warns, /resetwarns — в ответ на сообщение участника
    if (cmd === '/warn' || cmd === '/warns' || cmd === '/resetwarns') {
      const target = msg.reply_to_message?.from;
      const ok =
        (await global.isAdmin(msg.from.id)) ||
        (await isTgChatAdmin(env.BOT_TOKEN, chatId, msg.from.id));
      let out: string;
      if (!ok) {
        out = '⛔ Управлять предупреждениями может только админ-состав.';
      } else if (!target || target.is_bot) {
        out = '⚠️ Отправьте команду <b>в ответ</b> на сообщение участника.';
      } else if (cmd === '/warn') {
        const reason = text.split(/\s+/).slice(1).join(' ').trim();
        const rec = await global.addWarn(chatId, target.id, reason || undefined);
        out =
          `⚠️ ${userLink(target.id, target.first_name)} получил предупреждение (<b>${rec.count}/3</b>).` +
          (reason ? `\nПричина: <i>${esc(reason)}</i>` : '') +
          (rec.count >= 3 ? '\n🚨 <b>3 предупреждения — стоит рассмотреть бан!</b>' : '');
      } else if (cmd === '/warns') {
        const rec = await global.getWarns(chatId, target.id);
        out =
          rec.count > 0
            ? `📋 Предупреждения ${userLink(target.id, target.first_name)}: <b>${rec.count}/3</b>` +
              (rec.reasons.length
                ? `\n${rec.reasons.map((r, i) => `${i + 1}. ${esc(r)}`).join('\n')}`
                : '')
            : `✅ У ${userLink(target.id, target.first_name)} предупреждений нет.`;
      } else {
        const removed = await global.resetWarns(chatId, target.id);
        out = removed
          ? `🧹 Предупреждения ${userLink(target.id, target.first_name)} обнулены.`
          : '⚠️ Предупреждений не было.';
      }
      const sent = await sendMsg(env.BOT_TOKEN, chatId, out);
      if (sent) await global.scheduleAutoDelete(chatId, sent.message_id, 120);
      if (msg.message_id) await global.scheduleAutoDelete(chatId, msg.message_id, 30);
      return;
    }

    if (cmd === '/info') {
      const target = msg.reply_to_message?.from || msg.from;
      const ch = getChar(await global.getFavoriteChar(target.id), await global.getCustomChars());
      const warns = await global.getWarns(chatId, target.id);
      const { counts } = await global.getWeekActivity(chatId, getWeek().key);
      const weekMsgs = counts[String(target.id)] || 0;
      const stat = await global.getUserStat(chatId, target.id);
      const norm = (await global.getChatSettings(chatId)).weeklyNorm || 0;
      const body =
        `👤 <b>Карточка участника</b>\n` +
        `Имя: ${userLink(target.id, [target.first_name, target.last_name].filter(Boolean).join(' '))}\n` +
        `🆔 ID: <code>${target.id}</code>${target.username ? ` (@${esc(target.username)})` : ''}\n` +
        `🎭 Персонаж: ${ch.emoji} <b>${esc(ch.name)}</b>\n` +
        `💬 Сообщений за неделю: <b>${weekMsgs}</b>${norm ? ` (норма ${norm})` : ''}\n` +
        (stat ? `🏆 Побед: ${stat.wins} / Игр: ${stat.games}\n` : '') +
        `⚠️ Предупреждения: <b>${warns.count}/3</b>`;
      await sendMsg(env.BOT_TOKEN, chatId, body);
      if (msg.message_id) await global.scheduleAutoDelete(chatId, msg.message_id, 15);
      return;
    }

    // /purge N — мгновенно удалить последние N сообщений (макс. 50)
    if (cmd === '/purge') {
      const ok =
        (await global.isAdmin(msg.from.id)) ||
        (await isTgChatAdmin(env.BOT_TOKEN, chatId, msg.from.id));
      if (!ok) {
        const sent = await sendMsg(env.BOT_TOKEN, chatId, '⛔ Чистить чат может только админ-состав.');
        if (sent) await global.scheduleAutoDelete(chatId, sent.message_id, 15);
        if (msg.message_id) await global.scheduleAutoDelete(chatId, msg.message_id, 15);
        return;
      }
      const n = Math.max(1, Math.min(50, Number(text.split(/\s+/)[1]) || 10));
      // ID сообщений в Telegram не идут подряд — берём реальные id из истории
      const ids = await getChatHistory(env.BOT_TOKEN, chatId, n + 1);
      let removed = 0;
      for (const id of ids) {
        if (await deleteMsg(env.BOT_TOKEN, chatId, id)) removed += 1;
      }
      const sent = await sendMsg(env.BOT_TOKEN, chatId, `🧹 Удалено сообщений: <b>${removed}</b>`);
      if (sent) await global.scheduleAutoDelete(chatId, sent.message_id, 15);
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
