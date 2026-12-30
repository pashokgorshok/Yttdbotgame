import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/**
 * Глобальное хранилище сериализует RPC через очередь (locked()).
 * Если публичный метод вызовет другой публичный метод, очередь встанет
 * в дедлок: вызов будет ждать сам себя, и бот молча перестанет отвечать
 * (именно так «пропадали» уведомления о ролях). Проверяем это статически.
 */
const SOURCE = readFileSync(new URL('../src/globalStore.ts', import.meta.url), 'utf8');

/** Методы, которые не оборачиваются в очередь */
const NOT_QUEUED = new Set(['getMap', 'getAdminList', 'getActivity', 'parseAdminIds', 'installQueue']);

function classMethods(src: string): Map<string, string> {
  const positions: { pos: number; name: string }[] = [];
  const re = /^ {2}(?:private |protected )?(?:async )?([a-zA-Z_][\w]*)\s*\(/gm;
  for (const m of src.matchAll(re)) {
    positions.push({ pos: m.index || 0, name: m[1] });
  }
  const bodies = new Map<string, string>();
  positions.forEach((entry, i) => {
    const end = i + 1 < positions.length ? positions[i + 1].pos : src.length;
    const chunk = src.slice(entry.pos, end);
    bodies.set(entry.name, (bodies.get(entry.name) || '') + chunk);
  });
  return bodies;
}

test('globalStore: публичные RPC не вызывают другие публичные RPC (нет дедлока очереди)', () => {
  const methods = classMethods(SOURCE);
  const isInner = (name: string) => name.startsWith('_') || NOT_QUEUED.has(name);
  const offenders: string[] = [];
  for (const [name, body] of methods) {
    if (isInner(name) || name === 'constructor') continue;
    for (const other of methods.keys()) {
      if (other === name || isInner(other)) continue;
      if (new RegExp(`this\\.${other}\\s*\\(`).test(body)) offenders.push(`${name} → ${other}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('globalStore: уведомление о занятой роли доходит и до владельца, и до админов', () => {
  const methods = classMethods(SOURCE);
  const body = methods.get('notifyClaimAttempt') || '';
  assert.match(body, /Вашу роль хотят занять/);
  assert.match(body, /unclaim:/);
  assert.match(body, /_notifyAdmins\(/);
  // Владелец и админ-состав получают сигнал (запрос владельца бота)
  assert.match(body, /return admins > 0 \? 'owner\+admins' : 'owner'/);
  assert.match(body, /return admins > 0 \? 'admins' : 'none'/);
});
