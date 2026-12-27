import { Env } from './types';
import { esc } from './telegram';

// gemini-2.0-flash отключён 1 июня 2026
const GEMINI_MODEL = 'gemini-3.8-flash';

const SYSTEM_PROMPT =
  'Ты — ИИ-помощник в Telegram-боте игры по мотивам Your Turn To Die (YTTD). ' +
  'Отвечай по-русски, кратко и по делу, дружелюбным тоном ведущего Флор-мастера. ' +
  'Не выдумывай правила игры бота, если не уверен — лучше посоветуй обратиться к админам или /rules.';

interface GeminiResponse {
  candidates?: {
    content?: {
      parts?: { text?: string }[];
    };
  }[];
}

export async function askGemini(env: Env, question: string): Promise<string> {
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
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: question.slice(0, 2000) }] }],
          // Запас под «размышления» модели, чтобы ответ не обрезался
          generationConfig: { maxOutputTokens: 4096 },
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
