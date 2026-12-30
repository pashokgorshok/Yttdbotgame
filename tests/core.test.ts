import test from 'node:test';
import assert from 'node:assert/strict';
import { getWeek } from '../src/cleanup';
import { esc, splitMessage, shortCallback, userLink, MAX_MESSAGE_LEN } from '../src/telegram';
import {
  CHARACTERS,
  CLAIM_GROUPS,
  CLAIM_MARKS,
  DEFAULT_CLAIMS,
  findChar,
  getChar,
} from '../src/yttdData';
import { DEFAULT_SETTINGS } from '../src/yttdData';

test('getWeek: неделя начинается в понедельник по МСК', () => {
  // Воскресенье 22:30 МСК = 19:30 UTC → всё ещё текущая неделя (пн 16.06 – вс 22.06)
  const sundayLate = Date.UTC(2025, 5, 22, 19, 30);
  assert.deepEqual(getWeek(0, sundayLate), { key: '2025-06-16', label: '16.06 – 22.06' });

  // Понедельник 00:30 МСК = воскресенье 21:30 UTC → уже новая неделя
  const mondayEarly = Date.UTC(2025, 5, 22, 21, 30);
  assert.deepEqual(getWeek(0, mondayEarly), { key: '2025-06-23', label: '23.06 – 29.06' });
  assert.equal(getWeek(1, mondayEarly).key, '2025-06-16');
});

test('esc и userLink экранируют пользовательский ввод', () => {
  assert.equal(esc('<b>&"x"</b>'), '&lt;b&gt;&amp;"x"&lt;/b&gt;');
  assert.equal(esc(undefined), '');
  assert.equal(userLink(42, '<script>'), '<a href="tg://user?id=42">&lt;script&gt;</a>');
});

test('splitMessage режет длинный текст по строкам', () => {
  const long = Array.from({ length: 600 }, (_, i) => `строка ${i}`).join('\n');
  const parts = splitMessage(long);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= MAX_MESSAGE_LEN);
  assert.deepEqual(
    parts.join('\n').split('\n').filter(Boolean),
    long.split('\n').filter(Boolean)
  );
});

test('shortCallback укладывается в лимит байт', () => {
  const s = shortCallback('привет мир 🎭', 14);
  assert.ok(new TextEncoder().encode(s).length <= 14);
  assert.ok(s.startsWith('привет'));
});

test('CLAIM_GROUPS покрывает всех встроенных персонажей без дублей', () => {
  const ids = CHARACTERS.map((c) => c.id);
  const grouped = CLAIM_GROUPS.flatMap((g) => g.ids);
  assert.equal(new Set(grouped).size, grouped.length, 'нет дублей в группах');
  assert.deepEqual([...grouped].sort(), [...ids].sort());
  assert.ok(grouped.includes('midori_scarf'));
});

test('DEFAULT_CLAIMS содержит только известные id и допустимые статусы', () => {
  const ids = new Set(CHARACTERS.map((c) => c.id));
  const marks = new Set(Object.keys(CLAIM_MARKS));
  for (const [id, status] of Object.entries(DEFAULT_CLAIMS)) {
    assert.ok(ids.has(id), `неизвестный персонаж: ${id}`);
    assert.ok(marks.has(status), `неизвестный статус: ${status}`);
  }
  assert.equal(CLAIM_MARKS.free, '');
  assert.equal(CLAIM_MARKS.taken, '💍');
  assert.equal(CLAIM_MARKS.reserved, '🌚');
  assert.equal(CLAIM_MARKS.admin, '🪡');
});

test('findChar находит кастомных персонажей и не подменяет неизвестный id', () => {
  const custom = [{ id: 'custom_abc', name: 'Тест', emoji: '🎭', section: 'extra' as const }];
  assert.equal(findChar('custom_abc', custom)?.name, 'Тест');
  assert.equal(getChar('custom_abc', custom).name, 'Тест');
  assert.equal(findChar('unknown', custom), undefined);
  assert.equal(getChar('unknown', custom).id, CHARACTERS[0].id);
});

test('DEFAULT_SETTINGS задаёт разумные таймеры', () => {
  assert.ok(DEFAULT_SETTINGS.minPlayers >= 3);
  assert.ok(DEFAULT_SETTINGS.nightSec > 0 && DEFAULT_SETTINGS.daySec > 0);
});
