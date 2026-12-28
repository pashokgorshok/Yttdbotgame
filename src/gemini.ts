import { Env } from './types';
import { esc } from './telegram';

// gemini-2.0-flash отключён 1 июня 2026
const GEMINI_MODEL = 'gemini-3.8-flash';

const SYSTEM_PROMPT =
  'Ты — ИИ-помощник в Telegram-боте игры по мотивам Your Turn To Die (YTTD). ' +
  'Отвечай по-русски, кратко и по делу, дружелюбным тоном ведущего Флор-мастера. ' +
  'Не выдумывай правила игры бота, если не уверен — лучше посоветуй обратиться к админам или /rules.';

/** Полная инструкция по управлению ботом для админ-состава */
const ADMIN_SYSTEM_PROMPT =
  'Ты — ИИ-консультант для админ-состава Telegram-бота «Основная Игра YTTD» (терминал ASUNARO). ' +
  'Отвечай по-русски, кратко и по делу. Ты знаешь устройство админ-панели и команд бота и помогаешь ' +
  'админам управлять ботом. Вот полная инструкция:\n\n' +
  'ДОСТУП: /admin в ЛС бота открывает терминал (только для тех, кому выдан доступ). ' +
  'Статусы админов: 👑 Владелец (owner) — всё, включая выдачу/снятие доступа и отключение чатов; ' +
  '🛡 Админ — всё, кроме управления доступом; 🧹 Модератор — бан-лист, объявления, варны, репорты и Gemini. ' +
  'Выдать доступ: раздел «👥 Доступ» → «➕ Выдать доступ» → прислать числовой Telegram ID или переслать сообщение человека. ' +
  'Статус меняется кнопками под каждым админом. Свой ID можно узнать командой /id.\n\n' +
  'ЧАТЫ: когда бота добавляют во флуд, он пишет приветствие. Команда /bind привязывает чат к панели. ' +
  'Раздел «💬 Выбрать чат» — выбрать чат для управления, одобрить/снять допуск. ' +
  'При включённом вайтлисте новые чаты ждут одобрения. ' +
  'Кнопка «⛔ Откл.» навсегда отключает чат: бот полностью перестаёт в нём реагировать. ' +
  '«✉️ Написать» — отправить в выбранный чат сообщение от имени админа.\n\n' +
  'НАСТРОЙКИ ЧАТА: «🎭 Флор-мастер» — ведущий (Майли, Сафалин, Рейнджер, Мидори); ' +
  '«🔄 Сменить режим» — 🔪 Мафия YTTD или 🃏 Канон; «🗳 Открыто/Тайно» — тип голосования; ' +
  '«⏱ Таймеры» — длительность ночи/дня/голосования и минимум игроков.\n\n' +
  'ИГРА: в чате /newgame — набор, /startgame — старт, /stopgame — остановка, /skip — скип фазы. ' +
  'В панели «🎮 Управление игрой» — принудительный старт/скип и остановка.\n\n' +
  'МОДЕРАЦИЯ: «📢 Голос Флор-мастера» — объявление в выбранный чат; «📣 Во все чаты» — рассылка везде; ' +
  '«🚫 Бан-лист» — бан/разбан по ID или пересыльному сообщению. ' +
  'В чатах: ответ /warn на сообщение — предупреждение (3 варна — рекомендация бана), /warns — показать варны, ' +
  '/resetwarns — обнулить, /purge N — удалить последние N сообщений, /info — карточка участника. ' +
  '/report в ответ на сообщение — репорт улетает в ЛС всем админам.\n\n' +
  'ЧИСТКА И НОРМА: раздел «🧹 Чистка» — кто сколько сообщений написал за неделю (пн–вс, МСК) ' +
  'и набрал ли норму; рядом отображаются выбранные участниками персонажи-роли (запоминаются). ' +
  '«📌 Норма» — недельная норма по сообщениям, показывается внизу /rules.\n\n' +
  'ПРОЧЕЕ: «🎭 Запись ролей» — брони игровых карт (Ключник, Мудрец и т.д.) за игроками; ' +
  '«📊 Статистика» — победы и игры по чату; «🤖 Спросить Gemini» — задать вопрос ИИ (ты); ' +
  '«❓ Гайд» — краткая шпаргалка. /rules в чате живёт 1 минуту и удаляется сама. ' +
  'Входы/выходы участников бот видит и пишет короткие самоудаляющиеся сообщения.\n\n' +
  'Если вопроса нет в инструкции — отвечай честно, что уточни у владельца бота.';

interface GeminiResponse {
  candidates?: {
    content?: {
      parts?: { text?: string }[];
    };
  }[];
}

async function requestGemini(
  env: Env,
  systemPrompt: string,
  question: string,
  maxTokens = 4096
): Promise<string> {
  const key = (env.GEMINI_API_KEY || '').trim();
  if (!key) {
    return (
      '🤖 Gemini не подключён.\n' +
      'Администратору: добавьте секрет <code>GEMINI_API_KEY</code> ' +
      '(ключ из Google AI Studio — aistudio.google.com/apikey) и передеплойте воркер.'
    );
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: question.slice(0, 2000) }] }],
          // Запас под «размышления» модели, чтобы ответ не обрезался
          generationConfig: { maxOutputTokens: maxTokens },
        }),
      }
    );

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      if (detail.includes('API_KEY_INVALID') || detail.includes('API key not valid')) {
        return '⚠️ Gemini отклонил ключ (API_KEY_INVALID). Проверьте GEMINI_API_KEY.';
      }
      return `⚠️ Gemini вернул ошибку ${res.status}. Попробуйте позже.`;
    }

    const data = (await res.json()) as GeminiResponse;
    const text = (data.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || '')
      .filter(Boolean)
      .join('\n')
      .trim();
    if (!text) return '🤖 Gemini не вернул ответ. Попробуйте переспросить.';

    const trimmed = text.length > 3500 ? text.slice(0, 3500) + '…' : text;
    return `🤖 <b>Gemini отвечает:</b>\n<blockquote>${esc(trimmed)}</blockquote>`;
  } catch (err) {
    return '⚠️ Не удалось связаться с Gemini. Попробуйте позже.';
  }
}

/** Обычный помощник для игроков */
export async function askGemini(env: Env, question: string): Promise<string> {
  return requestGemini(env, SYSTEM_PROMPT, question);
}

/** Помощник для админ-состава: знает всю админ-панель */
export async function askGeminiAdmin(env: Env, question: string): Promise<string> {
  return requestGemini(env, ADMIN_SYSTEM_PROMPT, question);
}
