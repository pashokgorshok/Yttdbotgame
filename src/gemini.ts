import { Env } from './types';
import { esc } from './telegram';

// При 503 («The model is overloaded») пробуем следующую модель из списка.
// Первой идёт модель из секрета GEMINI_MODEL (если задана), затем актуальные alias'ы.
// gemini-2.0-flash отключён 1 июня 2026, поэтому в конце только 3.x/2.5 и alias flash-latest.
const DEFAULT_MODELS = ['gemini-flash-latest', 'gemini-2.5-flash'];
const RETRY_DELAYS_MS = [800, 1600];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  'статус владельца защищён: владельца нельзя снять, понизить или забрать у него доступ — в боте влд не может снять влд. ' +
  '🛡 Админ — всё, кроме управления доступом; 🧹 Модератор — бан-лист, объявления, варны, репорты и Gemini. ' +
  'Выдать доступ: раздел «👥 Доступ» → «➕ Выдать доступ» → прислать числовой Telegram ID или переслать сообщение человека. ' +
  'Статус меняется кнопками под каждым админом. Свой ID можно узнать командой /id.\n\n' +
  'ЧАТЫ: когда бота добавляют во флуд, он пишет приветствие. Команда /bind привязывает чат к панели. ' +
  'Раздел «💬 Выбрать чат» — выбрать чат для управления, одобрить/снять допуск. ' +
  'При включённом вайтлисте новые чаты ждут одобрения. ' +
  'Кнопка «⛔ Откл.» навсегда отключает чат: бот полностью перестаёт в нём реагировать. ' +
  '«✉️ Написать» — отправить в выбранный чат сообщение от имени админа.\n\n' +
  'НАСТРОЙКИ БОТА: раздел «⚙️ Настройки бота» объединяет выбор чата, ведущего, режим, тип голосования, таймеры, норму и вайтлист. ' +
  'В каждом разделе есть «⬅️ Назад» (возврат на предыдущий экран) и «🖥 В терминал». ' +
  'Кнопка «⬅️ Назад» есть и в выборе персонажа (/char), и в ночных карточках в ЛС (возврат к списку целей). ' +
  '«🎭 Флор-мастер» — ведущий (Майли, Сафалин, Рейнджер, Мидори); ' +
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
  'ПРОЧЕЕ: «🎭 Запись ролей» — все персонажи со статусами в группах «🩸 Жертвы игр», «🔪 Мастера этажей», «✨ Другое»: Свободно, 💍 Занято, 🌚 Забронирован, 🪡 Админ. ' +
  'Если игрок нажимает занятую роль в /char, бот показывает окно «перс занят» и отправляет в ЛС владельцу роли и админ-составу уведомление с просьбой освободить роль, если это не он ' +
  '(в уведомлении кнопки «↩️ Освободить роль» и «🎭 Выбрать другого»). ' +
  'Роли со статусом, выставленным в «Записи ролей» без владельца, закреплены за админ-составом: уведомление не уходит, бронь снимает только админ. ' +
  'Рядом с каждой ролью стоит индикатор: Свободно — без метки, 💍 Занято, 🌚 Забронирован, 🪡 Админ. ' +
  'Кнопка «➕ Добавить своего персонажа» — свои варианты. ' +
  '«📊 Статистика» — победы и игры по чату; «🤖 Спросить Gemini» — задать вопрос ИИ (ты); ' +
  '«❓ Гайд» — краткая шпаргалка. /rules в чате живёт 1 минуту и удаляется сама. ' +
  'Входы/выходы участников бот видит и пишет короткие самоудаляющиеся сообщения.\n\n' +
  'Самопроверка бота: /diag в ЛС — токен, вебхук, доставка в ЛС админам (кнопка «📨 Тест репорта»), роли, Gemini. ' +
  'Если вопроса нет в инструкции — отвечай честно, что уточни у владельца бота.';

interface GeminiResponse {
  candidates?: {
    content?: {
      parts?: { text?: string }[];
    };
  }[];
}

interface ModelCallResult {
  ok: boolean;
  status?: number;
  detail?: string;
  text?: string;
}

async function callModel(
  key: string,
  model: string,
  systemPrompt: string,
  question: string,
  maxTokens: number
): Promise<ModelCallResult> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: question.slice(0, 2000) }] }],
        // Запас под «размышления» модели, чтобы ответ не обрезался
        generationConfig: { maxOutputTokens: maxTokens },
      }),
      signal: AbortSignal.timeout(20000),
    }
  );

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    return { ok: false, status: res.status, detail };
  }

  const data = (await res.json()) as GeminiResponse;
  const text = (data.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || '')
    .filter(Boolean)
    .join('\n')
    .trim();
  return { ok: true, text };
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

  // Основная модель + запасные: 503 «model is overloaded» лечится ретраем или сменой модели
  const models = [(env.GEMINI_MODEL || '').trim(), ...DEFAULT_MODELS].filter(
    (m, i, arr) => m && arr.indexOf(m) === i
  );

  try {
    let lastStatus: number | undefined;
    let invalidKey = false;

    for (const model of models) {
      for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
        if (attempt > 0) await sleep(RETRY_DELAYS_MS[attempt - 1]);
        let result: ModelCallResult;
        try {
          result = await callModel(key, model, systemPrompt, question, maxTokens);
        } catch {
          continue; // сетевой сбой — на ретрай/следующую модель
        }

        if (result.ok) {
          if (!result.text) return '🤖 Gemini не вернул ответ. Попробуйте переспросить.';
          const trimmed = result.text.length > 3500 ? result.text.slice(0, 3500) + '…' : result.text;
          return `🤖 <b>Gemini отвечает:</b>\n<blockquote>${esc(trimmed)}</blockquote>`;
        }

        lastStatus = result.status;
        if (
          result.detail?.includes('API_KEY_INVALID') ||
          result.detail?.includes('API key not valid')
        ) {
          invalidKey = true;
          break; // смена модели не поможет
        }
        // Ретраим только временные ошибки (429/5xx); 4xx вроде 400/404 — сразу следующая модель
        const transient = result.status === 429 || (result.status !== undefined && result.status >= 500);
        if (!transient) break;
      }
      if (invalidKey) break;
    }

    if (invalidKey) {
      return '⚠️ Gemini отклонил ключ (API_KEY_INVALID). Проверьте GEMINI_API_KEY.';
    }
    if (lastStatus === 503 || lastStatus === 429) {
      return '⚠️ Gemini сейчас перегружен (503/429) — все модели и ретраи исчерпаны. Попробуйте через минуту.';
    }
    return `⚠️ Gemini вернул ошибку ${lastStatus ?? 'сети'}. Попробуйте позже.`;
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
