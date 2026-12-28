import { DurableObject } from 'cloudflare:workers';
import {
  AdminRole,
  AdminSession,
  AutoDeleteEntry,
  BannedUser,
  ChatActivity,
  ChatRecord,
  ChatSettings,
  Env,
  MemberRecord,
  PlayerStat,
  PmUserRecord,
  RoleBooking,
  RoleId,
  WarnRecord,
} from './types';
import { deleteMsg, tgCall, TgUser } from './telegram';
import { DEFAULT_SETTINGS, ROLES } from './yttdData';

export class GlobalStoreDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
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

  private async getAdminList(): Promise<number[]> {
    // Отозванные через панель ID не должны возвращаться из ADMIN_IDS
    const revoked = (await this.ctx.storage.get<number[]>('revokedAdmins')) || [];
    const envIds = this.parseAdminIds(this.env.ADMIN_IDS).filter((id) => !revoked.includes(id));
    let admins = await this.ctx.storage.get<number[]>('admins');
    if (admins === undefined) {
      admins = envIds;
      await this.ctx.storage.put('admins', admins);
      return admins;
    }
    if (admins.length === 0 && envIds.length > 0) {
      await this.ctx.storage.put('admins', envIds);
      return envIds;
    }
    const missing = envIds.filter((id) => !admins!.includes(id));
    if (missing.length > 0) {
      admins = [...admins!, ...missing];
      await this.ctx.storage.put('admins', admins);
    }
    return admins!;
  }

  async isAdmin(userId: number): Promise<boolean> {
    return (await this.getAdminList()).includes(userId);
  }

  /**
   * Статус админа: owner > admin > mod.
   * Админы из ADMIN_IDS считаются владельцами, выданные через панель — по записи.
   */
  async getAdminRole(userId: number): Promise<AdminRole | null> {
    const admins = await this.getAdminList();
    if (!admins.includes(userId)) return null;
    const roles = await this.getMap<AdminRole>('adminRoles');
    if (roles[String(userId)]) return roles[String(userId)];
    const revoked = (await this.ctx.storage.get<number[]>('revokedAdmins')) || [];
    const envIds = this.parseAdminIds(this.env.ADMIN_IDS).filter((id) => !revoked.includes(id));
    return envIds.includes(userId) ? 'owner' : 'admin';
  }

  async setAdminRole(userId: number, role: AdminRole): Promise<void> {
    const roles = await this.getMap<AdminRole>('adminRoles');
    roles[String(userId)] = role;
    await this.ctx.storage.put('adminRoles', roles);
  }

  async listAdmins(): Promise<{ id: number; name?: string; role: AdminRole }[]> {
    const admins = await this.getAdminList();
    const pmUsers = await this.getMap<PmUserRecord>('pmUsers');
    const out: { id: number; name?: string; role: AdminRole }[] = [];
    for (const id of admins) {
      const role = (await this.getAdminRole(id)) || 'admin';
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
    const admins = await this.getAdminList();
    if (admins.includes(userId)) {
      await this.setAdminRole(userId, role);
      return false;
    }
    admins.push(userId);
    await this.ctx.storage.put('admins', admins);
    await this.setAdminRole(userId, role);
    return true;
  }

  async revokeAdmin(userId: number): Promise<boolean> {
    const admins = await this.getAdminList();
    if (!admins.includes(userId)) return false;
    const revoked = (await this.ctx.storage.get<number[]>('revokedAdmins')) || [];
    await this.ctx.storage.put('revokedAdmins', [...revoked, userId]);
    await this.ctx.storage.put(
      'admins',
      admins.filter((id) => id !== userId)
    );
    const roles = await this.getMap<AdminRole>('adminRoles');
    delete roles[String(userId)];
    await this.ctx.storage.put('adminRoles', roles);
    await this.setAdminSession(userId, {});
    return true;
  }

  async logoutAdmin(userId: number): Promise<void> {
    // Права больше не привязаны к «сессии»: просто закрываем терминал
    await this.setAdminSession(userId, {});
  }

  async getAdminSession(userId: number): Promise<AdminSession> {
    const sessions = await this.getMap<AdminSession>('adminSessions');
    return sessions[String(userId)] || {};
  }

  async setAdminSession(userId: number, session: AdminSession): Promise<void> {
    const sessions = await this.getMap<AdminSession>('adminSessions');
    sessions[String(userId)] = session;
    await this.ctx.storage.put('adminSessions', sessions);
  }

  // --- Запись ролей (админ-функция) ---
  async getRoleBookings(): Promise<Record<RoleId, RoleBooking>> {
    const saved =
      (await this.ctx.storage.get<Record<string, RoleBooking>>('roleBookings')) || {};
    const out = {} as Record<RoleId, RoleBooking>;
    for (const id of Object.keys(ROLES) as RoleId[]) {
      out[id] = saved[id] || { status: 'free', updatedAt: 0 };
    }
    return out;
  }

  async setRoleBooking(roleId: RoleId, patch: Partial<RoleBooking>): Promise<RoleBooking> {
    const saved =
      (await this.ctx.storage.get<Record<string, RoleBooking>>('roleBookings')) || {};
    const prev: RoleBooking = saved[roleId] || { status: 'free', updatedAt: 0 };
    const next: RoleBooking = { ...prev, ...patch, updatedAt: Date.now() };
    // Освободили роль — забываем, кто её занимал
    if (patch.status === 'free') {
      delete next.holder;
      delete next.holderId;
    }
    saved[roleId] = next;
    await this.ctx.storage.put('roleBookings', saved);
    return next;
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
  async registerChat(chatId: number, title: string): Promise<ChatRecord> {
    const chats = await this.getMap<ChatRecord>('chats');
    const key = String(chatId);
    const existing = chats[key];
    const record: ChatRecord = existing
      ? { ...existing, title: title || existing.title, lastActive: Date.now() }
      : {
          chatId,
          title: title || `Chat ${chatId}`,
          // При включённом вайтлисте новый чат ждёт одобрения
          approved: !(await this.getWhitelistOnly()),
          settings: { ...DEFAULT_SETTINGS },
          gamesPlayed: 0,
          lastActive: Date.now(),
        };
    chats[key] = record;
    await this.ctx.storage.put('chats', chats);
    return record;
  }

  async listChats(): Promise<ChatRecord[]> {
    const chats = await this.getMap<ChatRecord>('chats');
    return Object.values(chats).sort((a, b) => b.lastActive - a.lastActive);
  }

  async getChat(chatId: number): Promise<ChatRecord | null> {
    const chats = await this.getMap<ChatRecord>('chats');
    return chats[String(chatId)] || null;
  }

  async getChatSettings(chatId: number): Promise<ChatSettings> {
    const chat = await this.getChat(chatId);
    return chat ? { ...DEFAULT_SETTINGS, ...chat.settings } : { ...DEFAULT_SETTINGS };
  }

  async updateChatSettings(chatId: number, patch: Partial<ChatSettings>): Promise<ChatSettings> {
    const chats = await this.getMap<ChatRecord>('chats');
    const key = String(chatId);
    if (!chats[key]) {
      await this.registerChat(chatId, `Chat ${chatId}`);
      return this.updateChatSettings(chatId, patch);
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

  async getWhitelistOnly(): Promise<boolean> {
    return Boolean(await this.ctx.storage.get<boolean>('whitelistOnly'));
  }

  async setWhitelistOnly(val: boolean): Promise<void> {
    await this.ctx.storage.put('whitelistOnly', val);
  }

  async isChatAllowed(chatId: number): Promise<boolean> {
    const wl = await this.getWhitelistOnly();
    if (!wl) return true;
    const chat = await this.getChat(chatId);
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
    const chat = await this.getChat(chatId);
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
    const next = Math.min(...list.map((d) => d.deleteAt));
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
        await this.ctx.storage.setAlarm(Math.min(...left.map((d) => d.deleteAt)));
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
