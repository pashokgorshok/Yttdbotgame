import { DurableObject } from 'cloudflare:workers';
import {
  AdminRole,
  AdminSession,
  AutoDeleteEntry,
  BannedUser,
  ChatActivity,
  ChatRecord,
  ChatSettings,
  CharacterInfo,
  Env,
  MemberRecord,
  PlayerStat,
  PmUserRecord,
  RoleBooking,
  RoleBookingStatus,
  WarnRecord,
} from './types';
import { deleteMsg, esc, sendMsg, tgCall, TgUser } from './telegram';
import { CHARACTERS, CLAIM_MARKS, DEFAULT_CLAIMS, DEFAULT_SETTINGS, getChar } from './yttdData';

/** Минимальный интервал между повторными уведомлениями об одной и той же попытке */
const CLAIM_NOTICE_COOLDOWN_MS = 120_000;

export class GlobalStoreDO extends DurableObject<Env> {
  /** Очередь сериализует все RPC-вызовы: параллельные read-modify-write не теряют данные */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.installQueue();
  }

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Durable Object вызывает RPC-методы напрямую на экземпляре, поэтому оборачиваем
   * собственные методы прототипа в очередь здесь. Внутренние вызовы идут только
   * через приватные _-реализации, чтобы не было повторного захвата очереди.
   */
  private installQueue(): void {
    const skip = new Set([
      'constructor',
      'locked',
      'installQueue',
      'getMap',
      'getAdminList',
      'getActivity',
      'parseAdminIds',
      'installQueue',
    ]);
    for (const name of Object.getOwnPropertyNames(GlobalStoreDO.prototype)) {
      if (skip.has(name) || name.startsWith('_')) continue;
      const proto = GlobalStoreDO.prototype as unknown as Record<string, unknown>;
      const original = proto[name];
      if (typeof original !== 'function') continue;
      (this as unknown as Record<string, unknown>)[name] = (...args: unknown[]) =>
        this.locked(() => (original as (...a: unknown[]) => Promise<unknown>).apply(this, args));
    }
  }

  private async getMap<T>(key: string): Promise<Record<string, T>> {
    return (await this.ctx.storage.get<Record<string, T>>(key)) || {};
  }

  async getBotUsername(): Promise<string> {
    const cached = await this.ctx.storage.get<string>('botUsername');
    if (cached) return cached;
    const me = await tgCall<{ username: string }>(this.env.BOT_TOKEN, 'getMe');
    if (me.ok && me.result?.username) {
      await this.ctx.storage.put('botUsername', me.result.username);
      return me.result.username;
    }
    return '';
  }

  // --- PM Users & Favorite Character ---
  async registerPmUser(user: TgUser): Promise<void> {
    const map = await this.getMap<PmUserRecord>('pmUsers');
    const prev = map[String(user.id)];
    map[String(user.id)] = {
      id: user.id,
      username: user.username,
      firstName: user.first_name,
      favoriteCharId: prev?.favoriteCharId,
      charPickMsgId: prev?.charPickMsgId,
    };
    await this.ctx.storage.put('pmUsers', map);
  }

  async isPmKnown(userId: number): Promise<boolean> {
    const map = await this.getMap<PmUserRecord>('pmUsers');
    return Boolean(map[String(userId)]);
  }

  async setFavoriteChar(userId: number, charId: string): Promise<void> {
    const map = await this.getMap<PmUserRecord>('pmUsers');
    const prev = map[String(userId)] || { id: userId, firstName: 'Игрок' };
    prev.favoriteCharId = charId;
    map[String(userId)] = prev;
    await this.ctx.storage.put('pmUsers', map);
  }

  async getFavoriteChar(userId: number): Promise<string | undefined> {
    const map = await this.getMap<PmUserRecord>('pmUsers');
    return map[String(userId)]?.favoriteCharId;
  }

  /** Все выбранные персонажи сразу: userId -> charId (для «Чистки» и /info) */
  async getFavoriteChars(): Promise<Record<string, string>> {
    const map = await this.getMap<PmUserRecord>('pmUsers');
    const out: Record<string, string> = {};
    for (const [id, rec] of Object.entries(map)) {
      if (rec.favoriteCharId) out[id] = rec.favoriteCharId;
    }
    return out;
  }

  /** Кто какие персонажи занял: список записей (для «Записи ролей» в панели) */
  async getCharOwners(): Promise<
    { userId: number; name: string; username?: string; charId: string }[]
  > {
    const map = await this.getMap<PmUserRecord>('pmUsers');
    const out: { userId: number; name: string; username?: string; charId: string }[] = [];
    for (const rec of Object.values(map)) {
      if (rec.favoriteCharId) {
        out.push({
          userId: rec.id,
          name: rec.firstName || `id${rec.id}`,
          username: rec.username,
          charId: rec.favoriteCharId,
        });
      }
    }
    return out;
  }

  /** id последней карточки выбора персонажа — её редактируем, чтобы не копился столбик */
  async getCharPickMsgId(userId: number): Promise<number | undefined> {
    const map = await this.getMap<PmUserRecord>('pmUsers');
    return map[String(userId)]?.charPickMsgId;
  }

  async setCharPickMsgId(userId: number, messageId: number): Promise<void> {
    const map = await this.getMap<PmUserRecord>('pmUsers');
    const prev = map[String(userId)] || { id: userId, firstName: 'Игрок' };
    prev.charPickMsgId = messageId;
    map[String(userId)] = prev;
    await this.ctx.storage.put('pmUsers', map);
  }

  // --- Admins (доступ выдаётся вручную, без пароля) ---

  // Разделители: запятая, пробел, точка с запятой — любой вариант записи работает
  private parseAdminIds(raw?: string): number[] {
    return (raw || '')
      .split(/[\s,;]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
  }

  /** Объединение ADMIN_IDS и выданных через панель, без записи на чтении */
  private async getAdminList(): Promise<number[]> {
    const revoked = (await this.ctx.storage.get<number[]>('revokedAdmins')) || [];
    const envIds = this.parseAdminIds(this.env.ADMIN_IDS).filter((id) => !revoked.includes(id));
    let admins = await this.ctx.storage.get<number[]>('admins');
    if (admins === undefined) admins = envIds;
    else admins = [...admins.filter((id) => !revoked.includes(id)), ...envIds.filter((id) => !admins!.includes(id))];
    return [...new Set(admins)];
  }

  async isAdmin(userId: number): Promise<boolean> {
    return (await this.getAdminList()).includes(userId);
  }

  private async _getAdminRole(userId: number): Promise<AdminRole | null> {
    const admins = await this.getAdminList();
    if (!admins.includes(userId)) return null;
    const roles = await this.getMap<AdminRole>('adminRoles');
    if (roles[String(userId)]) return roles[String(userId)];
    const revoked = (await this.ctx.storage.get<number[]>('revokedAdmins')) || [];
    const envIds = this.parseAdminIds(this.env.ADMIN_IDS).filter((id) => !revoked.includes(id));
    return envIds.includes(userId) ? 'owner' : 'admin';
  }

  /**
   * Статус админа: owner > admin > mod.
   * Админы из ADMIN_IDS считаются владельцами, выданные через панель — по записи.
   */
  async getAdminRole(userId: number): Promise<AdminRole | null> {
    return this._getAdminRole(userId);
  }

  private async _setAdminRole(userId: number, role: AdminRole): Promise<void> {
    const roles = await this.getMap<AdminRole>('adminRoles');
    roles[String(userId)] = role;
    await this.ctx.storage.put('adminRoles', roles);
  }

  async setAdminRole(userId: number, role: AdminRole): Promise<void> {
    await this._setAdminRole(userId, role);
  }

  async listAdmins(): Promise<{ id: number; name?: string; role: AdminRole }[]> {
    const admins = await this.getAdminList();
    const pmUsers = await this.getMap<PmUserRecord>('pmUsers');
    const out: { id: number; name?: string; role: AdminRole }[] = [];
    for (const id of admins) {
      const role = (await this._getAdminRole(id)) || 'admin';
      out.push({
        id,
        role,
        name: pmUsers[String(id)]?.firstName || pmUsers[String(id)]?.username,
      });
    }
    // Владельцы сверху
    const order: AdminRole[] = ['owner', 'admin', 'mod'];
    return out.sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
  }

  async grantAdmin(userId: number, role: AdminRole = 'admin'): Promise<boolean> {
    const revoked = (await this.ctx.storage.get<number[]>('revokedAdmins')) || [];
    await this.ctx.storage.put('revokedAdmins', revoked.filter((id) => id !== userId));
    let admins = (await this.ctx.storage.get<number[]>('admins')) || this.parseAdminIds(this.env.ADMIN_IDS);
    const envIds = this.parseAdminIds(this.env.ADMIN_IDS);
    admins = [...new Set([...admins, ...envIds])];
    const added = !admins.includes(userId);
    if (added) admins.push(userId);
    await this.ctx.storage.put('admins', admins);
    await this._setAdminRole(userId, role);
    return added;
  }

  async revokeAdmin(userId: number): Promise<boolean> {
    const admins = await this.getAdminList();
    if (!admins.includes(userId)) return false;
    // Влд не может снять влд: статус владельца защищён от снятия через бота
    if ((await this._getAdminRole(userId)) === 'owner') return false;
    const revoked = (await this.ctx.storage.get<number[]>('revokedAdmins')) || [];
    await this.ctx.storage.put('revokedAdmins', [...new Set([...revoked, userId])]);
    await this.ctx.storage.put('admins', admins.filter((id) => id !== userId));
    const roles = await this.getMap<AdminRole>('adminRoles');
    delete roles[String(userId)];
    await this.ctx.storage.put('adminRoles', roles);
    await this._setAdminSession(userId, {});
    return true;
  }

  async logoutAdmin(userId: number): Promise<void> {
    // Права больше не привязаны к «сессии»: просто закрываем терминал
    await this._setAdminSession(userId, {});
  }

  async getAdminSession(userId: number): Promise<AdminSession> {
    const sessions = await this.getMap<AdminSession>('adminSessions');
    return sessions[String(userId)] || {};
  }

  private async _setAdminSession(userId: number, session: AdminSession): Promise<void> {
    const sessions = await this.getMap<AdminSession>('adminSessions');
    sessions[String(userId)] = session;
    await this.ctx.storage.put('adminSessions', sessions);
  }

  async setAdminSession(userId: number, session: AdminSession): Promise<void> {
    await this._setAdminSession(userId, session);
  }

  // --- Запись ролей: статусы персонажей (админ-функция) ---
  /** Кастомные персонажи, добавленные админами через панель */
  private async _getCustomChars(): Promise<CharacterInfo[]> {
    return (await this.ctx.storage.get<CharacterInfo[]>('customChars')) || [];
  }

  async getCustomChars(): Promise<CharacterInfo[]> {
    return this._getCustomChars();
  }

  async addCustomChar(name: string, emoji = '🎭'): Promise<CharacterInfo> {
    const list = await this._getCustomChars();
    const ch: CharacterInfo = {
      id: `custom_${Date.now().toString(36)}`,
      name: name.slice(0, 32),
      emoji,
      section: 'extra',
    };
    list.push(ch);
    await this.ctx.storage.put('customChars', list);
    return ch;
  }

  /** Все записи ролей: статусы персонажей (стартовые — из DEFAULT_CLAIMS) */
  private async _getClaims(): Promise<Record<string, RoleBooking>> {
    const saved =
      (await this.ctx.storage.get<Record<string, RoleBooking>>('claims')) || {};
    const out: Record<string, RoleBooking> = {};
    for (const c of CHARACTERS) {
      out[c.id] = saved[c.id] || { status: DEFAULT_CLAIMS[c.id] || 'free', updatedAt: 0 };
    }
    for (const c of await this._getCustomChars()) {
      out[c.id] = saved[c.id] || { status: 'free', updatedAt: 0 };
    }
    return out;
  }

  async getClaims(): Promise<Record<string, RoleBooking>> {
    return this._getClaims();
  }

  async setClaim(charId: string, patch: Partial<RoleBooking>): Promise<RoleBooking> {
    const saved =
      (await this.ctx.storage.get<Record<string, RoleBooking>>('claims')) || {};
    const prev: RoleBooking = saved[charId] || { status: 'free', updatedAt: 0 };
    const next: RoleBooking = { ...prev, ...patch, updatedAt: Date.now() };
    // Освободили персонажа — забываем, кто его занимал
    if (patch.status === 'free') {
      delete next.holder;
      delete next.holderId;
    }
    saved[charId] = next;
    await this.ctx.storage.put('claims', saved);
    return next;
  }

  private async _getClaimOwner(
    charId: string,
    excludeUserId?: number
  ): Promise<{ userId?: number; name: string; status: RoleBookingStatus } | undefined> {
    const rec = (await this._getClaims())[charId];
    if (rec && rec.status !== 'free') {
      let holderId = rec.holderId;
      // «Записан» может быть указан по @username — находим реальный Telegram ID
      if (!holderId && rec.holder) {
        const clean = rec.holder.trim().toLowerCase().replace(/^@/, '');
        if (clean) {
          const pmUsers = await this.getMap<PmUserRecord>('pmUsers');
          const found = Object.values(pmUsers).find(
            (u) =>
              String(u.id) === clean ||
              u.username?.toLowerCase().replace(/^@/, '') === clean
          );
          if (found) holderId = found.id;
        }
      }
      if (holderId && holderId === excludeUserId) return undefined;
      if (holderId || rec.holder) {
        return {
          userId: holderId,
          name: rec.holder || (holderId ? `id${holderId}` : 'админ-состав'),
          status: rec.status,
        };
      }
    }
    // Ручной статус без указания владельца: если роль выбрал игрок через /char,
    // уведомление о попытке занять её должно уйти именно ему
    const map = await this.getMap<PmUserRecord>('pmUsers');
    for (const p of Object.values(map)) {
      if (p.favoriteCharId === charId && p.id !== excludeUserId) {
        return {
          userId: p.id,
          name: p.username ? `@${p.username}` : p.firstName || `id${p.id}`,
          status: rec && rec.status !== 'free' ? rec.status : 'taken',
        };
      }
    }
    // 💍/🌚/🪡 выставлены в «Записи ролей» без конкретного владельца:
    // роль всё равно занята — занять её нельзя, но и писать некому
    if (rec && rec.status !== 'free') {
      return { userId: undefined, name: 'админ-состав', status: rec.status };
    }
    return undefined;
  }

  /**
   * Кто занял персонажа: учитываем и ручной статус «Записи ролей» (💍/🌚/🪡),
   * и выбор игроков через /char. Ручной статус приоритетнее.
   */
  async getClaimOwner(
    charId: string,
    excludeUserId?: number
  ): Promise<{ userId?: number; name: string; status: RoleBookingStatus } | undefined> {
    return this._getClaimOwner(charId, excludeUserId);
  }

  /**
   * Окно для авто-починки регистрации вебхука: не чаще раза в 10 минут,
   * чтобы этим нельзя было спамить Bot API.
   */
  async takeWebhookFixSlot(windowMs = 600_000, now = Date.now()): Promise<boolean> {
    const last = (await this.ctx.storage.get<number>('webhookFixAt')) || 0;
    if (now - last < windowMs) return false;
    await this.ctx.storage.put('webhookFixAt', now);
    return true;
  }

  /** Пишет всем админам в ЛС, возвращает число доставленных сообщений (внутренний вызов) */
  private async _notifyAdmins(text: string, buttons?: { text: string; callback_data: string }[][]): Promise<number> {
    const admins = await this.getAdminList();
    let delivered = 0;
    for (const id of admins) {
      try {
        const sent = await sendMsg(this.env.BOT_TOKEN, id, text, buttons);
        if (sent) delivered += 1;
      } catch (err) {
        console.error('Admin notify error:', id, err);
      }
    }
    return delivered;
  }

  /**
   * Кто-то попытался выбрать занятого персонажа — пишем в ЛС тому, кто его занял
   * ('owner'), а если бронь без владельца — зовём админ-состав ('admins').
   * Антиспам: не чаще одного уведомления на пару (персонаж, претендент) за 2 минуты.
   */
  async notifyClaimAttempt(
    charId: string,
    requester: TgUser
  ): Promise<'owner+admins' | 'owner' | 'admins' | 'none'> {
    const key = `${charId}:${requester.id}`;
    const now = Date.now();
    const notices = await this.getMap<number>('claimNotices');
    if (notices[key] && now - notices[key] < CLAIM_NOTICE_COOLDOWN_MS) return 'none';

    const owner = await this._getClaimOwner(charId, requester.id);
    const ch = getChar(charId, await this._getCustomChars());
    const who = requester.username ? `@${esc(requester.username)}` : esc(requester.first_name);
    const mark = owner ? CLAIM_MARKS[owner.status] || '💍' : '';

    notices[key] = now;
    for (const k of Object.keys(notices)) {
      if (now - notices[k] > 86_400_000) delete notices[k];
    }
    await this.ctx.storage.put('claimNotices', notices);

    // Бронь за конкретным игроком
    if (owner?.userId) {
      const text =
        `⚠️ <b>Вашу роль хотят занять!</b>\n` +
        `${ch.emoji} <b>${esc(ch.name)}</b> — ${who} нажал на этого персонажа через /char, но роль уже занята вами.\n\n` +
        `Если это не вы — освободите роль одной кнопкой ниже, выберите другого персонажа в /char ` +
        `или снимите статус в «🎭 Запись ролей» админ-панели.`;
      const sent = await sendMsg(this.env.BOT_TOKEN, owner.userId, text, [
        [{ text: '↩️ Освободить роль', callback_data: `unclaim:${charId}` }],
        [{ text: '🎭 Выбрать другого', callback_data: 'charsec:0:canon:0' }],
      ]);
      // Админ-состав тоже в курсе: владельцу и админу (см. запрос владельца бота)
      const admins = await this._notifyAdmins(
        `🎭 <b>Попытку занять роль уже разбирают</b>\n` +
          `${ch.emoji} <b>${esc(ch.name)}</b> ${mark} — ${who} нажал в /char.\n` +
          `Владелец роли: ${esc(owner.name)}${sent ? ' — уведомление ему доставлено.' : ' — доставить в ЛС не удалось, проверьте /diag.'}\n` +
          `<i>Если владелец не тот, кого вы назначали — снимите бронь в «🎭 Запись ролей».</i>`,
        [[{ text: '🎭 Запись ролей', callback_data: 'adm:claims' }]]
      );
      if (sent) return admins > 0 ? 'owner+admins' : 'owner';
      // Игрок заблокировал бота или не начинал диалог — остаётся сигнал админ-составу
      return admins > 0 ? 'admins' : 'none';
    }

    // Бронь без владельца (💍/🌚/🪡 выставлены вручную) — сигнал админ-составу
    if (owner) {
      const delivered = await this._notifyAdmins(
        `🎭 <b>Просят роль</b> ${mark}\n` +
          `${ch.emoji} <b>${esc(ch.name)}</b> — ${who} нажал на занятого персонажа в /char.\n` +
          (owner.name && owner.name !== 'админ-состав' ? `Владелец брони: ${esc(owner.name)}\n` : '') +
          `Бронь без владельца: назначьте владельца (👤) или снимите статус — «🎭 Запись ролей» → ${esc(ch.name)}.`,
        [[{ text: '🎭 Запись ролей', callback_data: 'adm:claims' }]]
      );
      return delivered > 0 ? 'admins' : 'none';
    }

    return 'none';
  }

  /**
   * Освобождает роль: снимает выбор игрока и ручную бронь, если она за ним.
   * 'released' — роль свободна, 'admin-locked' — осталась за админ-составом,
   * 'not-yours' — освобождать было нечего.
   */
  async releaseChar(userId: number, charId: string): Promise<'released' | 'admin-locked' | 'not-yours'> {
    let cleared = false;

    const users = await this.getMap<PmUserRecord>('pmUsers');
    const rec = users[String(userId)];
    if (rec?.favoriteCharId === charId) {
      delete rec.favoriteCharId;
      users[String(userId)] = rec;
      await this.ctx.storage.put('pmUsers', users);
      cleared = true;
    }

    const claims = await this._getClaims();
    const claim = claims[charId];
    if (claim && claim.status !== 'free') {
      if (claim.holderId === userId) {
        claims[charId] = { status: 'free', updatedAt: Date.now() };
        await this.ctx.storage.put('claims', claims);
        return 'released';
      }
      // Бронь за админ-составом / другим игроком — снять её может только админ
      return cleared ? 'admin-locked' : 'not-yours';
    }

    return cleared ? 'released' : 'not-yours';
  }

  // --- Активность участников (для «Чистки») ---
  private async getActivity(chatId: number): Promise<ChatActivity> {
    return (
      (await this.ctx.storage.get<ChatActivity>(`activity:${chatId}`)) || { members: {}, weeks: {} }
    );
  }

  /** weekKey задан — засчитываем сообщение, иначе только запоминаем участника */
  async trackMember(chatId: number, member: MemberRecord, weekKey?: string): Promise<void> {
    const data = await this.getActivity(chatId);
    const id = String(member.id);
    data.members[id] = member;
    if (weekKey) {
      const week = data.weeks[weekKey] || {};
      week[id] = (week[id] || 0) + 1;
      data.weeks[weekKey] = week;
      // Храним последние 8 недель
      for (const old of Object.keys(data.weeks).sort().slice(0, -8)) delete data.weeks[old];
    }
    await this.ctx.storage.put(`activity:${chatId}`, data);
  }

  async removeMember(chatId: number, userId: number): Promise<void> {
    const data = await this.getActivity(chatId);
    delete data.members[String(userId)];
    await this.ctx.storage.put(`activity:${chatId}`, data);
  }

  async getWeekActivity(
    chatId: number,
    weekKey: string
  ): Promise<{ members: MemberRecord[]; counts: Record<string, number> }> {
    const data = await this.getActivity(chatId);
    return { members: Object.values(data.members), counts: data.weeks[weekKey] || {} };
  }

  // --- Chats & Settings ---
  private async _registerChat(chatId: number, title: string): Promise<ChatRecord> {
    const chats = await this.getMap<ChatRecord>('chats');
    const key = String(chatId);
    const existing = chats[key];
    const record: ChatRecord = existing
      ? { ...existing, title: title || existing.title, lastActive: Date.now() }
      : {
          chatId,
          title: title || `Chat ${chatId}`,
          // При включённом вайтлисте новый чат ждёт одобрения
          approved: !(await this._getWhitelistOnly()),
          settings: { ...DEFAULT_SETTINGS },
          gamesPlayed: 0,
          lastActive: Date.now(),
        };
    chats[key] = record;
    await this.ctx.storage.put('chats', chats);
    return record;
  }

  async registerChat(chatId: number, title: string): Promise<ChatRecord> {
    return this._registerChat(chatId, title);
  }

  async listChats(): Promise<ChatRecord[]> {
    const chats = await this.getMap<ChatRecord>('chats');
    return Object.values(chats).sort((a, b) => b.lastActive - a.lastActive);
  }

  private async _getChat(chatId: number): Promise<ChatRecord | null> {
    const chats = await this.getMap<ChatRecord>('chats');
    return chats[String(chatId)] || null;
  }

  async getChat(chatId: number): Promise<ChatRecord | null> {
    return this._getChat(chatId);
  }

  async getChatSettings(chatId: number): Promise<ChatSettings> {
    const chat = await this._getChat(chatId);
    return chat ? { ...DEFAULT_SETTINGS, ...chat.settings } : { ...DEFAULT_SETTINGS };
  }

  async updateChatSettings(chatId: number, patch: Partial<ChatSettings>): Promise<ChatSettings> {
    const chats = await this.getMap<ChatRecord>('chats');
    const key = String(chatId);
    if (!chats[key]) {
      chats[key] = await this._registerChat(chatId, `Chat ${chatId}`);
    }
    chats[key].settings = { ...DEFAULT_SETTINGS, ...chats[key].settings, ...patch };
    await this.ctx.storage.put('chats', chats);
    return chats[key].settings;
  }

  async toggleChatApproved(chatId: number): Promise<boolean> {
    const chats = await this.getMap<ChatRecord>('chats');
    const rec = chats[String(chatId)];
    if (!rec) return false;
    rec.approved = !rec.approved;
    await this.ctx.storage.put('chats', chats);
    return rec.approved;
  }

  private async _getWhitelistOnly(): Promise<boolean> {
    return Boolean(await this.ctx.storage.get<boolean>('whitelistOnly'));
  }

  async getWhitelistOnly(): Promise<boolean> {
    return this._getWhitelistOnly();
  }

  async setWhitelistOnly(val: boolean): Promise<void> {
    await this.ctx.storage.put('whitelistOnly', val);
  }

  async isChatAllowed(chatId: number): Promise<boolean> {
    if (!(await this._getWhitelistOnly())) return true;
    const chat = await this._getChat(chatId);
    return Boolean(chat?.approved);
  }

  // --- Отключение чатов (из админ-панели, навсегда) ---
  async setChatDisabled(chatId: number, disabled: boolean): Promise<void> {
    const chats = await this.getMap<ChatRecord>('chats');
    const key = String(chatId);
    if (chats[key]) {
      chats[key].disabled = disabled;
      await this.ctx.storage.put('chats', chats);
    }
  }

  async isChatDisabled(chatId: number): Promise<boolean> {
    const chat = await this._getChat(chatId);
    return Boolean(chat?.disabled);
  }

  // --- Banlist ---
  async banUser(userId: number, name?: string, reason?: string): Promise<void> {
    const bans = await this.getMap<BannedUser>('bans');
    bans[String(userId)] = { id: userId, name, reason, bannedAt: Date.now() };
    await this.ctx.storage.put('bans', bans);
  }

  async unbanUser(userId: number): Promise<boolean> {
    const bans = await this.getMap<BannedUser>('bans');
    if (!bans[String(userId)]) return false;
    delete bans[String(userId)];
    await this.ctx.storage.put('bans', bans);
    return true;
  }

  async isBanned(userId: number): Promise<boolean> {
    const bans = await this.getMap<BannedUser>('bans');
    return Boolean(bans[String(userId)]);
  }

  async listBanned(): Promise<BannedUser[]> {
    const bans = await this.getMap<BannedUser>('bans');
    return Object.values(bans).sort((a, b) => b.bannedAt - a.bannedAt);
  }

  // --- Предупреждения (варны) ---
  async addWarn(chatId: number, userId: number, reason?: string): Promise<WarnRecord> {
    const map = await this.getMap<Record<string, WarnRecord>>('warns');
    const chatMap = map[String(chatId)] || {};
    const rec = chatMap[String(userId)] || { count: 0, reasons: [], updatedAt: 0 };
    rec.count += 1;
    if (reason) rec.reasons.push(reason.slice(0, 100));
    rec.updatedAt = Date.now();
    chatMap[String(userId)] = rec;
    map[String(chatId)] = chatMap;
    await this.ctx.storage.put('warns', map);
    return rec;
  }

  async getWarns(chatId: number, userId: number): Promise<WarnRecord> {
    const map = await this.getMap<Record<string, WarnRecord>>('warns');
    return map[String(chatId)]?.[String(userId)] || { count: 0, reasons: [], updatedAt: 0 };
  }

  async resetWarns(chatId: number, userId: number): Promise<boolean> {
    const map = await this.getMap<Record<string, WarnRecord>>('warns');
    const chatMap = map[String(chatId)];
    if (!chatMap || !chatMap[String(userId)]) return false;
    delete chatMap[String(userId)];
    map[String(chatId)] = chatMap;
    await this.ctx.storage.put('warns', map);
    return true;
  }

  // --- Автоудаление сообщений (правила, уведомления о входе/выходе и т.п.) ---
  async scheduleAutoDelete(chatId: number, messageId: number, delaySec: number): Promise<void> {
    const list = (await this.ctx.storage.get<AutoDeleteEntry[]>('autoDeletes')) || [];
    list.push({ chatId, messageId, deleteAt: Date.now() + Math.max(5, delaySec) * 1000 });
    await this.ctx.storage.put('autoDeletes', list);

    const current = await this.ctx.storage.getAlarm();
    const next = list.reduce((min, d) => Math.min(min, d.deleteAt), Infinity);
    if (current === null || next < current) {
      await this.ctx.storage.setAlarm(next);
    }
  }

  async alarm(): Promise<void> {
    try {
      const now = Date.now();
      const pending = (await this.ctx.storage.get<AutoDeleteEntry[]>('autoDeletes')) || [];
      const due = pending.filter((d) => d.deleteAt <= now);

      if (due.length > 0) {
        await this.ctx.storage.put('autoDeletes', pending.filter((d) => d.deleteAt > now));
        for (const d of due) {
          await deleteMsg(this.env.BOT_TOKEN, d.chatId, d.messageId);
        }
      }

      // Перечитываем: пока удаляли, могли добавиться новые записи
      const left = (await this.ctx.storage.get<AutoDeleteEntry[]>('autoDeletes')) || [];
      if (left.length > 0) {
        await this.ctx.storage.setAlarm(left.reduce((min, d) => Math.min(min, d.deleteAt), Infinity));
      }
    } catch (err) {
      console.error('AutoDelete alarm error:', err);
    }
  }

  // --- Stats ---
  async recordGameResult(
    chatId: number,
    entries: { userId: number; name: string; won: boolean; keymasterFail?: boolean }[]
  ): Promise<void> {
    const chats = await this.getMap<ChatRecord>('chats');
    if (chats[String(chatId)]) {
      chats[String(chatId)].gamesPlayed += 1;
      await this.ctx.storage.put('chats', chats);
    }

    const allStats = await this.getMap<Record<string, PlayerStat>>('stats');
    const chatStats = allStats[String(chatId)] || {};

    for (const e of entries) {
      const k = String(e.userId);
      const prev = chatStats[k] || {
        userId: e.userId,
        name: e.name,
        wins: 0,
        games: 0,
        keymasterFails: 0,
      };
      prev.name = e.name;
      prev.games += 1;
      if (e.won) prev.wins += 1;
      if (e.keymasterFail) prev.keymasterFails += 1;
      chatStats[k] = prev;
    }

    allStats[String(chatId)] = chatStats;
    await this.ctx.storage.put('stats', allStats);
  }

  async getChatTop(chatId: number): Promise<PlayerStat[]> {
    const allStats = await this.getMap<Record<string, PlayerStat>>('stats');
    const chatStats = allStats[String(chatId)] || {};
    return Object.values(chatStats)
      .sort((a, b) => b.wins - a.wins || a.games - b.games)
      .slice(0, 15);
  }

  /** Статистика одного участника чата (для /info) */
  async getUserStat(chatId: number, userId: number): Promise<PlayerStat | null> {
    const allStats = await this.getMap<Record<string, PlayerStat>>('stats');
    return allStats[String(chatId)]?.[String(userId)] || null;
  }
}
