import { DurableObject } from 'cloudflare:workers';
import { CharacterInfo, Env, GameState, Player, RoleId } from './types';
import {
  CHARACTERS,
  DEFAULT_SETTINGS,
  EXECUTION_SCENES,
  FLOOR_MASTERS,
  NIGHT_DEATH_SCENES,
  ROLES,
  SECTIONS,
  CLAIM_MARKS,
  findChar,
  getChar,
  randomItem,
} from './yttdData';
import {
  InlineButton,
  TgUser,
  answerCb,
  editMsg,
  esc,
  isTgChatAdmin,
  sendMsg,
  userLink,
} from './telegram';

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class GameRoomDO extends DurableObject<Env> {
  /** Кэш кастомных персонажей, добавленных админами */
  private customChars: CharacterInfo[] | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private getGlobal() {
    return this.env.GLOBAL_STORE.get(this.env.GLOBAL_STORE.idFromName('global'));
  }

  private getCharInfo(charId?: string) {
    return getChar(charId, this.customChars || []);
  }

  private async getState(): Promise<GameState | null> {
    if (this.customChars === null) {
      this.customChars = await this.getGlobal().getCustomChars().catch(() => []);
    }
    return (await this.ctx.storage.get<GameState>('state')) || null;
  }

  private async saveState(state: GameState): Promise<void> {
    await this.ctx.storage.put('state', state);
  }

  private createEmptyState(chatId: number, chatTitle: string, hostUserId: number): GameState {
    return {
      chatId,
      chatTitle,
      gameId: crypto.randomUUID().slice(0, 8),
      phase: 'idle',
      phaseSeq: 0,
      dayNumber: 0,
      hostUserId,
      players: {},
      playerOrder: [],
      settings: { ...DEFAULT_SETTINGS },
      nightActions: {
        executorVotes: {},
        sageDone: false,
        guardianDone: false,
        keymasterDone: false,
        sacrificeFavPicked: false,
      },
      dayReadyToVote: [],
      votes: {},
      phaseEndsAt: 0,
    };
  }

  private async scheduleAlarm(msFromNow: number): Promise<number> {
    const target = Date.now() + msFromNow;
    await this.ctx.storage.setAlarm(target);
    return target;
  }

  private alivePlayers(state: GameState): Player[] {
    return state.playerOrder.map((id) => state.players[String(id)]).filter((p) => p && p.alive);
  }

  private allPlayers(state: GameState): Player[] {
    return state.playerOrder.map((id) => state.players[String(id)]).filter(Boolean);
  }

  private pickFreeChar(state: GameState, preferredId?: string): string {
    const used = new Set(this.allPlayers(state).map((p) => p.charId));
    const pool = [...CHARACTERS, ...(this.customChars || [])];
    if (preferredId && pool.some((c) => c.id === preferredId) && !used.has(preferredId)) {
      return preferredId;
    }
    const free = pool.filter((c) => !used.has(c.id));
    return free.length > 0 ? randomItem(free).id : randomItem(pool).id;
  }

  private formatPlayerLabel(p: Player, withLink = true): string {
    const ch = this.getCharInfo(p.charId);
    const namePart = withLink ? userLink(p.id, p.name) : esc(p.name);
    return `${ch.emoji} <b>${ch.name}</b> · ${namePart}`;
  }

  // --- Публичные методы (вызываются из Worker / AdminPanel) ---

  async getStatusSummary(): Promise<string> {
    const st = await this.getState();
    if (!st || st.phase === 'idle' || st.phase === 'finished') {
      return 'Сейчас активной игры нет.';
    }
    const alive = this.alivePlayers(st).length;
    const total = st.playerOrder.length;
    return `Фаза: <b>${st.phase.toUpperCase()}</b> | День ${st.dayNumber} | Живы: ${alive}/${total}`;
  }

  async openLobby(chatId: number, chatTitle: string, host: TgUser): Promise<void> {
    const global = this.getGlobal();
    await global.registerChat(chatId, chatTitle);

    if (!(await global.isChatAllowed(chatId))) {
      await sendMsg(this.env.BOT_TOKEN, chatId, '⛔ Этот чат не одобрен администратором ASUNARO.');
      return;
    }
    if (await global.isBanned(host.id)) {
      await sendMsg(this.env.BOT_TOKEN, chatId, `🚫 ${userLink(host.id, host.first_name)} отстранён от игр.`);
      return;
    }

    const current = await this.getState();
    if (current && current.phase !== 'idle' && current.phase !== 'finished') {
      await sendMsg(
        this.env.BOT_TOKEN,
        chatId,
        '⚠️ В этом чате уже идёт набор или игра! Используйте /stopgame (для админов).'
      );
      return;
    }

    const settings = await global.getChatSettings(chatId);
    const state = this.createEmptyState(chatId, chatTitle, host.id);
    state.phase = 'lobby';
    state.phaseSeq = 1;
    state.settings = settings;

    const pmKnown = await global.isPmKnown(host.id);
    if (pmKnown) {
      const fav = await global.getFavoriteChar(host.id);
      state.players[String(host.id)] = {
        id: host.id,
        name: host.first_name,
        username: host.username,
        charId: this.pickFreeChar(state, fav),
        alive: true,
        joinedAt: Date.now(),
      };
      state.playerOrder.push(host.id);
    }

    state.phaseEndsAt = await this.scheduleAlarm(settings.lobbySec * 1000);
    await this.saveState(state);

    const botUsername = await global.getBotUsername();
    const { text, buttons } = this.renderLobby(state, botUsername);
    const msg = await sendMsg(this.env.BOT_TOKEN, chatId, text, buttons);
    if (msg) {
      const fresh = await this.getState();
      if (fresh && fresh.gameId === state.gameId) {
        fresh.lobbyMsgId = msg.message_id;
        await this.saveState(fresh);
      }
    }
  }

  private renderLobby(state: GameState, botUsername: string): { text: string; buttons: InlineButton[][] } {
    const fm = FLOOR_MASTERS[state.settings.floorMaster];
    const players = this.allPlayers(state);
    const modeLabel =
      state.settings.mode === 'mafia' ? '🔪 Кровавая Мафия YTTD' : '🃏 Канон Основная Игра';

    const listText =
      players.length > 0
        ? players.map((p, i) => `${i + 1}. ${this.formatPlayerLabel(p)}`).join('\n')
        : '<i>Пока никого... Будь первым смельчаком!</i>';

    const text =
      `╔══ 🩸 <b>ОСНОВНАЯ ИГРА · НАБОР</b> ══╗\n` +
      `${fm.emoji} <b>Ведущий:</b> ${fm.title}\n` +
      `<blockquote>${fm.lobbyOpen}</blockquote>\n` +
      `🎮 <b>Режим:</b> ${modeLabel}\n` +
      `👥 <b>Участники (${players.length}/${state.settings.minPlayers}+):</b>\n` +
      `${listText}\n\n` +
      `<i>💡 Если вы впервые играете с ботом — сначала нажмите «Активировать ЛС», чтобы получить Карту Роли.</i>`;

    const buttons: InlineButton[][] = [
      [
        { text: '🩸 Войти в игру', callback_data: 'join' },
        { text: '🚪 Выйти', callback_data: 'leave' },
      ],
      [{ text: '🎭 Сменить персонажа (в ЛС)', callback_data: 'pickchar' }],
      [{ text: '▶️ Начать Основную Игру', callback_data: 'start' }],
    ];

    if (botUsername) {
      buttons.splice(1, 0, [
        {
          text: '🤖 Активировать ЛС и войти',
          url: `https://t.me/${botUsername}?start=join_${state.chatId}`,
        },
      ]);
    }

    return { text, buttons };
  }

  async joinFromPmDeepLink(user: TgUser): Promise<string> {
    const state = await this.getState();
    if (!state || state.phase !== 'lobby') {
      return '⚠️ Набор в этом чате сейчас не открыт. Откройте новый командой /newgame в группе!';
    }
    const global = this.getGlobal();
    if (await global.isBanned(user.id)) {
      return '🚫 Вы отстранены от участия в играх этого чата.';
    }
    if (state.players[String(user.id)]) {
      return `✅ Вы уже в списке участников чата <b>${esc(state.chatTitle)}</b>!`;
    }
    if (state.playerOrder.length >= 20) {
      return '⚠️ Лобби заполнено (максимум 20 игроков).';
    }

    const fav = await global.getFavoriteChar(user.id);
    state.players[String(user.id)] = {
      id: user.id,
      name: user.first_name,
      username: user.username,
      charId: this.pickFreeChar(state, fav),
      alive: true,
      joinedAt: Date.now(),
    };
    state.playerOrder.push(user.id);
    await this.saveState(state);

    await this.refreshLobbyMessage(state);
    const ch = this.getCharInfo(state.players[String(user.id)].charId);
    return (
      `🩸 Вы вошли в Основную Игру чата <b>${esc(state.chatTitle)}</b>!\n` +
      `Ваш персонаж: ${ch.emoji} <b>${ch.name}</b>\n\n` +
      `Хотите выбрать другого персонажа? Нажмите /char`
    );
  }

  private async refreshLobbyMessage(state: GameState): Promise<void> {
    if (!state.lobbyMsgId) return;
    const botUsername = await this.getGlobal().getBotUsername();
    const { text, buttons } = this.renderLobby(state, botUsername);
    await editMsg(this.env.BOT_TOKEN, state.chatId, state.lobbyMsgId, text, buttons);
  }

  async handleGroupCallback(cbId: string, user: TgUser, data: string): Promise<void> {
    const state = await this.getState();
    const global = this.getGlobal();

    if (data === 'join') {
      if (!state || state.phase !== 'lobby') {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Набор уже закрыт!', true);
        return;
      }
      if (await global.isBanned(user.id)) {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Вы отстранены от игр.', true);
        return;
      }
      if (!(await global.isPmKnown(user.id))) {
        await answerCb(
          this.env.BOT_TOKEN,
          cbId,
          'Сначала нажмите кнопку «🤖 Активировать ЛС и войти» ниже, чтобы бот мог присылать вам Карту Роли!',
          true
        );
        return;
      }
      if (state.players[String(user.id)]) {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Вы уже в игре!');
        return;
      }
      if (state.playerOrder.length >= 20) {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Максимум 20 участников!', true);
        return;
      }
      const fav = await global.getFavoriteChar(user.id);
      state.players[String(user.id)] = {
        id: user.id,
        name: user.first_name,
        username: user.username,
        charId: this.pickFreeChar(state, fav),
        alive: true,
        joinedAt: Date.now(),
      };
      state.playerOrder.push(user.id);
      await this.saveState(state);
      await answerCb(this.env.BOT_TOKEN, cbId, 'Вы вступили в Основную Игру!');
      await this.refreshLobbyMessage(state);
      return;
    }

    if (data === 'leave') {
      if (!state || state.phase !== 'lobby') {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Выйти можно только во время набора.', true);
        return;
      }
      if (!state.players[String(user.id)]) {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Вас нет в списке.');
        return;
      }
      delete state.players[String(user.id)];
      state.playerOrder = state.playerOrder.filter((id) => id !== user.id);
      await this.saveState(state);
      await answerCb(this.env.BOT_TOKEN, cbId, 'Вы покинули зал ожидания.');
      await this.refreshLobbyMessage(state);
      return;
    }

    if (data === 'pickchar') {
      if (!(await global.isPmKnown(user.id))) {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Сначала напишите боту /start в ЛС!', true);
        return;
      }
      await this.sendCharPickerPm(user.id, state?.chatId);
      await answerCb(this.env.BOT_TOKEN, cbId, 'Список персонажей отправлен в ЛС!');
      return;
    }

    if (data === 'start') {
      if (!state || state.phase !== 'lobby') {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Нет активного лобби.', true);
        return;
      }
      const isBotAdmin = await global.isAdmin(user.id);
      const isChatAdm = await isTgChatAdmin(this.env.BOT_TOKEN, state.chatId, user.id);
      if (user.id !== state.hostUserId && !isBotAdmin && !isChatAdm) {
        await answerCb(
          this.env.BOT_TOKEN,
          cbId,
          'Запустить игру может создатель лобби или администратор.',
          true
        );
        return;
      }
      await answerCb(this.env.BOT_TOKEN, cbId, 'Запуск механизма...');
      await this.startGame(state);
      return;
    }

    if (data === 'earlyvote') {
      if (!state || state.phase !== 'day') {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Обсуждение уже завершено.');
        return;
      }
      const p = state.players[String(user.id)];
      if (!p || !p.alive) {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Голосовать могут только живые участники!', true);
        return;
      }
      if (!state.dayReadyToVote.includes(user.id)) {
        state.dayReadyToVote.push(user.id);
        await this.saveState(state);
      }
      const aliveCount = this.alivePlayers(state).length;
      const needed = Math.ceil(aliveCount / 2);
      await answerCb(
        this.env.BOT_TOKEN,
        cbId,
        `Голосов за переход: ${state.dayReadyToVote.length}/${needed}`
      );
      if (state.dayReadyToVote.length >= needed) {
        await this.startVote(state);
      } else if (state.dayMsgId) {
        await editMsg(
          this.env.BOT_TOKEN,
          state.chatId,
          state.dayMsgId,
          this.renderDayText(state),
          [
            [
              {
                text: `🗳 Перейти к голосованию (${state.dayReadyToVote.length}/${needed})`,
                callback_data: 'earlyvote',
              },
            ],
          ]
        );
      }
      return;
    }

    if (data.startsWith('vote:')) {
      if (!state || state.phase !== 'vote') {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Голосование закрыто!', true);
        return;
      }
      const voter = state.players[String(user.id)];
      if (!voter || !voter.alive) {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Мёртвые и зрители не голосуют!', true);
        return;
      }
      const target = data.slice(5);
      if (target !== 'skip') {
        const targetPlayer = state.players[target];
        if (!targetPlayer || !targetPlayer.alive) {
          await answerCb(this.env.BOT_TOKEN, cbId, 'Кандидат недоступен.', true);
          return;
        }
      }
      state.votes[String(user.id)] = target;
      await this.saveState(state);

      const targetPlayer = target === 'skip' ? undefined : state.players[target];
      const targetLabel = target === 'skip' || !targetPlayer
        ? 'Воздержаться'
        : this.getCharInfo(targetPlayer.charId).name;
      await answerCb(this.env.BOT_TOKEN, cbId, `Выбор принят: ${targetLabel}`);

      const aliveCount = this.alivePlayers(state).length;
      if (Object.keys(state.votes).length >= aliveCount) {
        await this.resolveVote(state);
      } else {
        await this.refreshVoteMessage(state);
      }
      return;
    }
  }

  /**
   * Карточка выбора персонажа в ЛС.
   * Если известно id последней карточки — редактируем её же,
   * а не шлём новую: в ЛС не копится столбик сообщений.
   */
  async sendCharPickerPm(
    userId: number,
    chatId?: number,
    section: string = 'canon',
    page = 0,
    messageId?: number
  ): Promise<void> {
    const global = this.getGlobal();
    // Обновляем кастомных персонажей на случай добавления их админом
    this.customChars = await global.getCustomChars().catch(() => []);
    const current = SECTIONS[section] ? section : 'canon';
    const all = [...CHARACTERS, ...this.customChars];
    const list = all.filter((c) => c.section === current);

    const PER_PAGE = 8;
    const totalPages = Math.max(1, Math.ceil(list.length / PER_PAGE));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = list.slice(safePage * PER_PAGE, safePage * PER_PAGE + PER_PAGE);
    const cid = chatId || 0;

    const buttons: InlineButton[][] = [];

    // Кнопки разделов
    buttons.push([
      { text: (current === 'canon' ? '• ' : '') + '🩸 Канон', callback_data: `charsec:${cid}:canon:0` },
      { text: (current === 'asunaro' ? '• ' : '') + '🔪 ASUNARO', callback_data: `charsec:${cid}:asunaro:0` },
    ]);
    buttons.push([
      { text: (current === 'extra' ? '• ' : '') + '✨ Доп.', callback_data: `charsec:${cid}:extra:0` },
      { text: (current === 'meme' ? '• ' : '') + '🎭 Мемы', callback_data: `charsec:${cid}:meme:0` },
    ]);

    // Индикатор рядом с каждой ролью: Свободно — без метки, 💍 Занято, 🌚 Забронирован, 🪡 Админ
    const owners = await global.getCharOwners();
    const takenBy = new Map<string, number>();
    for (const o of owners) takenBy.set(o.charId, o.userId);
    const claims = await global.getClaims();
    for (const [id, rec] of Object.entries(claims)) {
      if (rec.status !== 'free' && !takenBy.has(id)) takenBy.set(id, -1);
    }
    const labelFor = (ch: CharacterInfo): string => {
      const holderId = takenBy.get(ch.id);
      const rec = claims[ch.id];
      let mark = '';
      if (holderId === userId) mark = ' ✅';
      else if (rec && rec.status !== 'free') mark = ` ${CLAIM_MARKS[rec.status]}`;
      else if (holderId !== undefined) mark = ' 💍';
      const label = `${ch.emoji} ${ch.name}${mark}`;
      return label.length > 60 ? label.slice(0, 59) + '…' : label;
    };

    for (let i = 0; i < slice.length; i += 2) {
      buttons.push(
        slice.slice(i, i + 2).map((ch) => ({
          text: labelFor(ch),
          callback_data: `setchar:${cid}:${ch.id}`,
        }))
      );
    }

    // Навигация по страницам + простая кнопка «Назад»
    const nav: InlineButton[] = [];
    if (totalPages > 1) {
      if (safePage > 0) {
        nav.push({ text: '⬅️', callback_data: `charsec:${cid}:${current}:${safePage - 1}` });
      }
      nav.push({ text: `${safePage + 1}/${totalPages}`, callback_data: 'noop' });
      if (safePage < totalPages - 1) {
        nav.push({ text: '➡️', callback_data: `charsec:${cid}:${current}:${safePage + 1}` });
      }
    }
    buttons.push(nav);
    if (current !== 'canon' || safePage !== 0) {
      buttons.push([{ text: '⬅️ Назад', callback_data: `charsec:${cid}:canon:0` }]);
    }

    const text =
      `🎭 <b>Выбор персонажа</b>\n` +
      `${SECTIONS[current].emoji} <b>${SECTIONS[current].title}</b> · стр. ${safePage + 1}/${totalPages}\n\n` +
      `Свободно — без метки · 💍 Занято · 🌚 Забронирован · 🪡 Админ\n` +
      `✅ — твой выбор.\nНажми на роль — выбор запомнится для будущих игр.\n` +
      `<i>Если нажать на занятую роль, тому, кто её занял, придёт уведомление в ЛС.</i>`;

    // Редактируем прежнюю карточку, если она есть (Telegram не даёт править очень
    // старые сообщения — тогда отправляем новую и запоминаем её id)
    let edited = false;
    const targetMsgId = messageId || (await global.getCharPickMsgId(userId));
    if (targetMsgId) {
      edited = await editMsg(this.env.BOT_TOKEN, userId, targetMsgId, text, buttons);
      if (edited) await global.setCharPickMsgId(userId, targetMsgId);
    }
    if (!edited) {
      const sent = await sendMsg(this.env.BOT_TOKEN, userId, text, buttons);
      if (sent) await global.setCharPickMsgId(userId, sent.message_id);
    }
  }

  async setPlayerCharInLobby(userId: number, charId: string): Promise<string> {
    const state = await this.getState();
    const ch = this.getCharInfo(charId);
    if (!state || state.phase !== 'lobby' || !state.players[String(userId)]) {
      return `✅ Любимый персонаж обновлён: ${ch.emoji} <b>${ch.name}</b>`;
    }
    const takenByOther = this.allPlayers(state).some(
      (p) => p.id !== userId && p.charId === charId
    );
    if (takenByOther) {
      return `⚠️ Персонажа ${ch.emoji} <b>${ch.name}</b> уже занял другой участник в этом лобби! (Но он сохранён в избранное на будущее)`;
    }
    state.players[String(userId)].charId = charId;
    await this.saveState(state);
    await this.refreshLobbyMessage(state);
    return `🎭 Ваш персонаж в текущей игре изменён на ${ch.emoji} <b>${ch.name}</b>!`;
  }

  async tryCommandStart(chatId: number, userId: number): Promise<void> {
    const state = await this.getState();
    if (!state || state.phase !== 'lobby') {
      await sendMsg(this.env.BOT_TOKEN, chatId, '⚠️ Нет открытого лобби. Создайте: /newgame');
      return;
    }
    const global = this.getGlobal();
    const ok =
      userId === state.hostUserId ||
      (await global.isAdmin(userId)) ||
      (await isTgChatAdmin(this.env.BOT_TOKEN, chatId, userId));
    if (!ok) {
      await sendMsg(this.env.BOT_TOKEN, chatId, '⛔ Начать игру может хост лобби или админ.');
      return;
    }
    await this.startGame(state);
  }

  async forceStop(chatId: number, byName: string): Promise<boolean> {
    const state = await this.getState();
    if (!state || state.phase === 'idle' || state.phase === 'finished') return false;
    state.phase = 'finished';
    state.phaseSeq += 1;
    await this.ctx.storage.deleteAlarm();
    await this.saveState(state);
    await sendMsg(
      this.env.BOT_TOKEN,
      chatId,
      `🛑 <b>Экстренная остановка!</b>\nИгра прервана администратором (${esc(byName)}).`
    );
    return true;
  }

  async forceSkip(chatId: number): Promise<boolean> {
    const state = await this.getState();
    if (!state || state.phase === 'idle' || state.phase === 'finished') return false;
    if (state.phase === 'lobby') {
      return this.startGame(state);
    }
    if (state.phase === 'night') {
      await this.resolveNight(state);
      return true;
    }
    if (state.phase === 'day') {
      await this.startVote(state);
      return true;
    }
    if (state.phase === 'vote') {
      await this.resolveVote(state);
      return true;
    }
    return false;
  }
  /** Проверка, нужно ли удалять сообщение пользователя */
  async getMuteReason(userId: number): Promise<'night' | 'dead' | null> {
    const state = await this.getState();
    if (!state || state.phase === 'idle' || state.phase === 'lobby' || state.phase === 'finished') {
      return null;
    }
    // Ночью молчат все
    if (state.phase === 'night') {
      return 'night';
    }
    // Днём и на голосовании молчат мёртвые
    const player = state.players[String(userId)];
    if (player && !player.alive) {
      return 'dead';
    }
    return null;
  }

  // --- Распределение ролей и Старт ---
  private assignRoles(count: number, mode: 'mafia' | 'classic'): RoleId[] {
    if (mode === 'classic') {
      const roles: RoleId[] = ['keymaster', 'sage', 'sacrifice'];
      while (roles.length < count) roles.push('commoner');
      return shuffle(roles.slice(0, count));
    }

    // Режим Mafia YTTD
    if (count === 3) {
      return shuffle(['executor', 'sage', 'keymaster']);
    }
    if (count === 4) {
      return shuffle(['executor', 'keymaster', 'sage', 'sacrifice']);
    }
    if (count === 5) {
      return shuffle(['executor', 'keymaster', 'sage', 'guardian', 'sacrifice']);
    }
    const execCount = count >= 10 ? 3 : 2;
    const roles: RoleId[] = [];
    for (let i = 0; i < execCount; i++) roles.push('executor');
    roles.push('keymaster', 'sage', 'guardian', 'sacrifice');
    while (roles.length < count) roles.push('commoner');
    return shuffle(roles);
  }

  private async startGame(state: GameState): Promise<boolean> {
    if (state.playerOrder.length < state.settings.minPlayers) {
      await sendMsg(
        this.env.BOT_TOKEN,
        state.chatId,
        `⚠️ Недостаточно участников! Нужно минимум <b>${state.settings.minPlayers}</b> (сейчас ${state.playerOrder.length}).`
      );
      return false;
    }

    const shuffledIds = shuffle(state.playerOrder);
    const roles = this.assignRoles(shuffledIds.length, state.settings.mode);
    shuffledIds.forEach((uid, idx) => {
      state.players[String(uid)].role = roles[idx];
      state.players[String(uid)].alive = true;
    });

    state.dayNumber = 1;
    state.phaseSeq += 1;

    const all = this.allPlayers(state);
    const keymaster = all.find((p) => p.role === 'keymaster');
    const executors = all.filter((p) => p.role === 'executor');

    // Отправка секретных карт в ЛС
    const cardResults = await Promise.allSettled(
      all.map(async (p) => {
        const meta = ROLES[p.role!];
        const ch = this.getCharInfo(p.charId);
        let extra = '';

        if (p.role === 'sage' && keymaster) {
          extra += `\n\n🗝 <b>Секрет Мудреца:</b> Ключник в этой игре — ${this.formatPlayerLabel(keymaster, false)}! Берегите его от казни.`;
        }
        if (p.role === 'executor' && executors.length > 1) {
          const mates = executors
            .filter((e) => e.id !== p.id)
            .map((e) => this.formatPlayerLabel(e, false))
            .join('\n• ');
          extra += `\n\n🤝 <b>Ваши напарники ASUNARO:</b>\n• ${mates}`;
        }

        const cardMsg =
          `╔══ 🃏 <b>ВАША КАРТА РОЛИ</b> ══╗\n` +
          `Чат: <b>${esc(state.chatTitle)}</b>\n` +
          `Персонаж: ${ch.emoji} <b>${ch.name}</b>\n\n` +
          `${meta.emoji} <b>Карта: ${meta.name}</b>\n` +
          `<blockquote>${meta.cardText}</blockquote>` +
          extra;

        await sendMsg(this.env.BOT_TOKEN, p.id, cardMsg);
      })
    );

    const failedCards = all.filter((_, i) => cardResults[i]?.status === 'rejected');
    if (failedCards.length > 0) {
      await sendMsg(
        this.env.BOT_TOKEN,
        state.chatId,
        `⚠️ Не удалось отправить карты в ЛС: ${failedCards.map((p) => esc(p.name)).join(', ')}. ` +
          `Попросите их написать боту /start в ЛС.`
      );
    }

    const fm = FLOOR_MASTERS[state.settings.floorMaster];
    const roster = all.map((p, i) => `${i + 1}. ${this.formatPlayerLabel(p)}`).join('\n');
    await sendMsg(
      this.env.BOT_TOKEN,
      state.chatId,
      `╔══ ⛓ <b>ОСНОВНАЯ ИГРА НАЧАЛАСЬ</b> ══╗\n` +
        `${fm.emoji} <b>${fm.name}:</b>\n` +
        `<blockquote>${fm.gameStart}</blockquote>\n` +
        `👥 <b>Участники испытания (${all.length}):</b>\n${roster}`
    );

    if (state.settings.mode === 'classic') {
      // В классике сразу выдаём Жертве выбор фаворита в ЛС и запускаем День 1
      const sac = all.find((p) => p.role === 'sacrifice');
      if (sac) await this.sendSacrificeFavPrompt(state, sac);
      await this.startDay(state);
    } else {
      await this.startNight(state);
    }
    return true;
  }

  // --- Ночная фаза ---
  private async startNight(state: GameState): Promise<void> {
    state.phase = 'night';
    state.phaseSeq += 1;
    state.nightActions = {
      executorVotes: {},
      sageDone: false,
      guardianLastTarget: state.nightActions.guardianTarget,
      guardianTarget: undefined,
      guardianDone: false,
      keymasterDone: false,
      sacrificeFavId: state.nightActions.sacrificeFavId,
      sacrificeFavPicked: state.nightActions.sacrificeFavPicked,
    };
    state.phaseEndsAt = await this.scheduleAlarm(state.settings.nightSec * 1000);
    await this.saveState(state);

    const fm = FLOOR_MASTERS[state.settings.floorMaster];
    await sendMsg(
      this.env.BOT_TOKEN,
      state.chatId,
      `╔══ 🌙 <b>НОЧЬ ${state.dayNumber}</b> ══╗\n` +
        `${fm.emoji} <b>${fm.name}:</b>\n` +
        `<blockquote>${fm.nightStart}</blockquote>\n` +
        `⏳ Активные карты делают свой выбор в ЛС с ботом (${state.settings.nightSec} сек.)...`
    );

    const alive = this.alivePlayers(state);
    await Promise.allSettled(
      alive.map(async (p) => {
        if (p.role === 'executor') await this.sendExecutorPrompt(state, p);
        if (p.role === 'sage') await this.sendSagePrompt(state, p);
        if (p.role === 'guardian') await this.sendGuardianPrompt(state, p);
        if (p.role === 'keymaster') await this.sendKeymasterPrompt(state, p);
        if (p.role === 'sacrifice' && !state.nightActions.sacrificeFavPicked) {
          await this.sendSacrificeFavPrompt(state, p);
        }
      })
    );
  }

  private buildTargetButtons(
    state: GameState,
    actionCode: string,
    filterFn: (p: Player) => boolean,
    withSkip = true
  ): InlineButton[][] {
    const targets = this.alivePlayers(state).filter(filterFn);
    const rows: InlineButton[][] = targets.map((t) => {
      const ch = this.getCharInfo(t.charId);
      return [
        {
          text: `${ch.emoji} ${ch.name} (${t.name})`,
          callback_data: `n:${state.chatId}:${actionCode}:${t.id}`,
        },
      ];
    });
    if (withSkip) {
      rows.push([{ text: '⏭ Пропустить ночь', callback_data: `n:${state.chatId}:${actionCode}:skip` }]);
    }
    // Простая кнопка «Назад»: возвращает карточку к выбору действия
    rows.push([{ text: '⬅️ Назад', callback_data: `n:${state.chatId}:back:${actionCode}` }]);
    return rows;
  }

  /** Карточка ночного выбора для игрока: текст + кнопки (null — действие уже сделано) */
  private nightPrompt(
    state: GameState,
    p: Player
  ): { text: string; buttons: InlineButton[][] } | null {
    if (p.role === 'executor') {
      return {
        text: `🔪 <b>Ночь ${state.dayNumber} · Выбор ASUNARO</b>\nКого вы устраните этой ночью?`,
        buttons: this.buildTargetButtons(state, 'k', (t) => t.role !== 'executor'),
      };
    }
    if (p.role === 'sage' && !state.nightActions.sageDone) {
      return {
        text: `🔮 <b>Ночь ${state.dayNumber} · Проверка Мудреца</b>\nЧьё досье проверить этой ночью?`,
        buttons: this.buildTargetButtons(state, 'c', (t) => t.id !== p.id),
      };
    }
    if (p.role === 'guardian' && !state.nightActions.guardianDone) {
      const last = state.nightActions.guardianLastTarget;
      return {
        text: `🛡 <b>Ночь ${state.dayNumber} · Защита</b>\nКого прикрыть от ночной ловушки?`,
        buttons: this.buildTargetButtons(state, 'p', (t) => String(t.id) !== last),
      };
    }
    if (p.role === 'keymaster' && !state.nightActions.keymasterDone) {
      return {
        text: `🗝 <b>Ночь ${state.dayNumber} · Интуиция Ключника</b>\nПросканировать коридор на опасность?`,
        buttons: [
          [{ text: '📡 Просканировать коридор', callback_data: `n:${state.chatId}:s:scan` }],
          [{ text: '⏭ Пропустить', callback_data: `n:${state.chatId}:s:skip` }],
          [{ text: '⬅️ Назад', callback_data: `n:${state.chatId}:back:s` }],
        ],
      };
    }
    if (p.role === 'sacrifice' && !state.nightActions.sacrificeFavPicked) {
      return {
        text:
          `🩸 <b>Выбор Фаворита Жертвы</b>\n` +
          `Если вас казнят на голосовании, этот человек выживет и победит вместе с вами:`,
        buttons: this.buildTargetButtons(state, 'f', (t) => t.id !== p.id, false),
      };
    }
    return null;
  }

  private async sendRolePrompt(state: GameState, p: Player): Promise<void> {
    const prompt = this.nightPrompt(state, p);
    if (!prompt) return;
    await sendMsg(this.env.BOT_TOKEN, p.id, prompt.text, prompt.buttons);
  }

  private async sendExecutorPrompt(state: GameState, p: Player): Promise<void> {
    await this.sendRolePrompt(state, p);
  }

  private async sendSagePrompt(state: GameState, p: Player): Promise<void> {
    await this.sendRolePrompt(state, p);
  }

  private async sendGuardianPrompt(state: GameState, p: Player): Promise<void> {
    await this.sendRolePrompt(state, p);
  }

  private async sendKeymasterPrompt(state: GameState, p: Player): Promise<void> {
    await this.sendRolePrompt(state, p);
  }

  private async sendSacrificeFavPrompt(state: GameState, p: Player): Promise<void> {
    await this.sendRolePrompt(state, p);
  }

  async handleNightPmAction(
    cbId: string,
    msgId: number | undefined,
    userId: number,
    act: string,
    target: string
  ): Promise<void> {
    const state = await this.getState();
    if (!state) {
      await answerCb(this.env.BOT_TOKEN, cbId, 'Игра не найдена.', true);
      return;
    }

    const player = state.players[String(userId)];
    if (!player || !player.alive) {
      await answerCb(this.env.BOT_TOKEN, cbId, 'Вы не можете действовать.', true);
      return;
    }

    // «⬅️ Назад»: вернуть карточку к выбору действия
    if (act === 'back') {
      const prompt = this.nightPrompt(state, player);
      if (!prompt) {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Выбор уже сделан.', true);
        return;
      }
      await answerCb(this.env.BOT_TOKEN, cbId);
      if (msgId) {
        await editMsg(this.env.BOT_TOKEN, userId, msgId, prompt.text, prompt.buttons);
      } else {
        await sendMsg(this.env.BOT_TOKEN, userId, prompt.text, prompt.buttons);
      }
      return;
    }

    // Жертва может выбрать фаворита и в classic днём 1
    if (act === 'f' && player.role === 'sacrifice' && !state.nightActions.sacrificeFavPicked) {
      const favPlayer = state.players[target];
      if (!favPlayer || !favPlayer.alive) {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Цель недоступна.', true);
        return;
      }
      state.nightActions.sacrificeFavId = target;
      state.nightActions.sacrificeFavPicked = true;
      await this.saveState(state);
      await answerCb(this.env.BOT_TOKEN, cbId, 'Фаворит выбран!');
      if (msgId) {
        await editMsg(
          this.env.BOT_TOKEN,
          userId,
          msgId,
          `🩸 Ваш Фаворит: ${this.formatPlayerLabel(favPlayer, false)}. Добейтесь казни на голосовании!`
        );
      }
      if (state.phase === 'night') await this.checkNightComplete(state);
      return;
    }

    if (state.phase !== 'night') {
      await answerCb(this.env.BOT_TOKEN, cbId, 'Ночь уже закончилась!', true);
      return;
    }

    if (target !== 'skip' && target !== 'scan') {
      const t = state.players[target];
      if (!t || !t.alive) {
        await answerCb(this.env.BOT_TOKEN, cbId, 'Эта цель сейчас недоступна.', true);
        return;
      }
    }

    let summary = 'Выбор принят.';
    if (act === 'k' && player.role === 'executor') {
      state.nightActions.executorVotes[String(userId)] = target;
      summary =
        target === 'skip'
          ? '🔪 Вы решили не атаковать этой ночью.'
          : `🔪 Ваша цель на ночь: ${this.formatPlayerLabel(state.players[target], false)}`;
    } else if (act === 'c' && player.role === 'sage' && !state.nightActions.sageDone) {
      state.nightActions.sageDone = true;
      state.nightActions.sageTarget = target;
      if (target === 'skip') {
        summary = '🔮 Вы пропустили проверку этой ночью.';
      } else {
        const t = state.players[target];
        const isExec = t.role === 'executor';
        summary =
          `🔮 Результат проверки ${this.formatPlayerLabel(t, false)}:\n` +
          (isExec
            ? '⚠️ <b>ОПАСНОСТЬ! Это Исполнитель ASUNARO!</b>'
            : '✅ <b>Чист.</b> Не является Исполнителем ASUNARO.');
      }
    } else if (act === 'p' && player.role === 'guardian' && !state.nightActions.guardianDone) {
      state.nightActions.guardianDone = true;
      state.nightActions.guardianTarget = target === 'skip' ? undefined : target;
      summary =
        target === 'skip'
          ? '🛡 Вы никого не прикрыли этой ночью.'
          : `🛡 Вы встали на защиту ${this.formatPlayerLabel(state.players[target], false)}.`;
    } else if (act === 's' && player.role === 'keymaster' && !state.nightActions.keymasterDone) {
      state.nightActions.keymasterDone = true;
      if (target === 'skip') {
        summary = '🗝 Вы остались в тени этой ночью.';
      } else {
        const others = this.alivePlayers(state).filter((x) => x.id !== userId);
        const bad = others.filter((x) => x.role === 'executor' || x.role === 'sacrifice');
        if (bad.length > 0 && others.length >= 2) {
          const pickedBad = randomItem(bad);
          const rest = others.filter((x) => x.id !== pickedBad.id);
          const pickedOther = randomItem(rest);
          const pair = shuffle([pickedBad, pickedOther]);
          summary =
            `📡 <b>Скан коридора завершён!</b>\n` +
            `Среди этих двоих <b>точно есть угроза</b> (Исполнитель или Жертва):\n` +
            `• ${this.formatPlayerLabel(pair[0], false)}\n` +
            `• ${this.formatPlayerLabel(pair[1], false)}`;
        } else {
          summary = '📡 В коридоре подозрительно тихо...';
        }
      }
    } else {
      await answerCb(this.env.BOT_TOKEN, cbId, 'Действие уже выполнено или недоступно.');
      return;
    }

    await this.saveState(state);
    await answerCb(this.env.BOT_TOKEN, cbId, 'Принято!');
    if (msgId) {
      await editMsg(this.env.BOT_TOKEN, userId, msgId, summary);
    }
    await this.checkNightComplete(state);
  }

  private async checkNightComplete(state: GameState): Promise<void> {
    const alive = this.alivePlayers(state);
    const executors = alive.filter((p) => p.role === 'executor');
    const execReady = executors.every((e) => Boolean(state.nightActions.executorVotes[String(e.id)]));
    const sageReady = !alive.some((p) => p.role === 'sage') || state.nightActions.sageDone;
    const guardReady = !alive.some((p) => p.role === 'guardian') || state.nightActions.guardianDone;
    const keyReady = !alive.some((p) => p.role === 'keymaster') || state.nightActions.keymasterDone;
    const sacReady =
      !alive.some((p) => p.role === 'sacrifice') || state.nightActions.sacrificeFavPicked;

    if (execReady && sageReady && guardReady && keyReady && sacReady) {
      await this.resolveNight(state);
    }
  }

  private async resolveNight(state: GameState): Promise<void> {
    if (state.phase !== 'night') return;
    await this.ctx.storage.deleteAlarm();

    const fm = FLOOR_MASTERS[state.settings.floorMaster];
    const votes = Object.values(state.nightActions.executorVotes).filter((v) => v !== 'skip');
    let killTargetId: string | undefined;

    if (votes.length > 0) {
      const counts: Record<string, number> = {};
      for (const v of votes) counts[v] = (counts[v] || 0) + 1;
      const max = Math.max(...Object.values(counts));
      const top = Object.keys(counts).filter((k) => counts[k] === max);
      killTargetId = randomItem(top);
    }

    let report = `╔══ ☀️ <b>УТРО ДНЯ ${state.dayNumber}</b> ══╗\n`;
    if (!killTargetId) {
      report += `${fm.emoji} <b>${fm.name}:</b>\n<blockquote>${fm.dayCalm}</blockquote>`;
    } else if (killTargetId === state.nightActions.guardianTarget) {
      report += `${fm.emoji} <b>${fm.name}:</b>\n<blockquote>${fm.daySaved}</blockquote>\n🛡 Нападение было сорвано Защитником!`;
    } else {
      const victim = state.players[killTargetId];
      if (victim && victim.alive) {
        victim.alive = false;
        victim.deathReason = 'night';
        const roleMeta = ROLES[victim.role!];
        const scene = randomItem(NIGHT_DEATH_SCENES);
        report +=
          `💀 <b>Ночная жертва!</b>\n` +
          `${this.formatPlayerLabel(victim)} — ${scene}\n` +
          `🃏 Открытая карта: ${roleMeta.emoji} <b>${roleMeta.name}</b>`;
      }
    }

    await this.saveState(state);
    await sendMsg(this.env.BOT_TOKEN, state.chatId, report);

    if (await this.checkMafiaVictory(state)) return;
    await this.startDay(state);
  }

  // --- Дневная фаза ---
  private renderDayText(state: GameState): string {
    const alive = this.alivePlayers(state);
    const dead = this.allPlayers(state).filter((p) => !p.alive);

    const aliveList = alive.map((p, i) => `${i + 1}. ${this.formatPlayerLabel(p)}`).join('\n');
    const deadList =
      dead.length > 0
        ? `\n\n🪦 <b>Выбывшие:</b>\n` +
          dead
            .map((p) => `• <s>${esc(this.getCharInfo(p.charId).name)} (${esc(p.name)})</s> — ${ROLES[p.role!].emoji} ${ROLES[p.role!].name}`)
            .join('\n')
        : '';

    return (
      `╔══ 💬 <b>ДЕНЬ ${state.dayNumber} · ОБСУЖДЕНИЕ</b> ══╗\n` +
      `⏱ Время на дебаты: <b>${state.settings.daySec} сек.</b>\n\n` +
      `💚 <b>Живые участники (${alive.length}):</b>\n` +
      `${aliveList}${deadList}\n\n` +
      `<i>Обсудите подозрения в чате! Помните: казнь Ключника погубит всех, а казнь Жертвы отдаст ей победу.</i>`
    );
  }

  private async startDay(state: GameState): Promise<void> {
    state.phase = 'day';
    state.phaseSeq += 1;
    state.dayReadyToVote = [];
    state.phaseEndsAt = await this.scheduleAlarm(state.settings.daySec * 1000);
    await this.saveState(state);

    const aliveCount = this.alivePlayers(state).length;
    const needed = Math.ceil(aliveCount / 2);
    const buttons = state.settings.allowEarlyDayVote
      ? [[{ text: `🗳 Перейти к голосованию (0/${needed})`, callback_data: 'earlyvote' }]]
      : undefined;

    const msg = await sendMsg(this.env.BOT_TOKEN, state.chatId, this.renderDayText(state), buttons);
    if (msg) {
      const fresh = await this.getState();
      if (fresh && fresh.gameId === state.gameId && fresh.phaseSeq === state.phaseSeq) {
        fresh.dayMsgId = msg.message_id;
        await this.saveState(fresh);
      }
    }
  }

  // --- Голосование (Majority Vote) ---
  private buildVotePayload(state: GameState): { text: string; buttons: InlineButton[][] } {
    const fm = FLOOR_MASTERS[state.settings.floorMaster];
    const alive = this.alivePlayers(state);
    const totalVoted = Object.keys(state.votes).length;

    let statusLines = '';
    if (state.settings.openVote) {
      const tally: Record<string, string[]> = {};
      for (const [voterId, target] of Object.entries(state.votes)) {
        const vp = state.players[voterId];
        if (!vp) continue;
        if (!tally[target]) tally[target] = [];
        tally[target].push(this.getCharInfo(vp.charId).emoji + ' ' + esc(vp.name));
      }
      const rows = Object.entries(tally).map(([t, voters]) => {
        const p = state.players[t];
        const label =
          t === 'skip' || !p
            ? '🏳️ Воздержаться'
            : `${this.getCharInfo(p.charId).emoji} ${esc(this.getCharInfo(p.charId).name)}`;
        return `• <b>${label}</b> (${voters.length}): ${voters.join(', ')}`;
      });
      statusLines = rows.length > 0 ? `\n\n📊 <b>Бюллетени:</b>\n${rows.join('\n')}` : '';
    }

    const text =
      `╔══ ⚖️ <b>MAJORITY VOTE · ДЕНЬ ${state.dayNumber}</b> ══╗\n` +
      `${fm.emoji} <b>${fm.name}:</b>\n` +
      `<blockquote>${fm.voteStart}</blockquote>\n` +
      `🗳 Проголосовало: <b>${totalVoted}/${alive.length}</b> (таймер ${state.settings.voteSec}с)` +
      statusLines;

    const buttons: InlineButton[][] = alive.map((p) => {
      const ch = this.getCharInfo(p.charId);
      return [{ text: `${ch.emoji} ${ch.name} (${p.name})`, callback_data: `vote:${p.id}` }];
    });
    buttons.push([{ text: '🏳️ Воздержаться от казни', callback_data: 'vote:skip' }]);

    return { text, buttons };
  }

  private async startVote(state: GameState): Promise<void> {
    if (state.phase === 'vote') return;
    state.phase = 'vote';
    state.phaseSeq += 1;
    state.votes = {};
    state.phaseEndsAt = await this.scheduleAlarm(state.settings.voteSec * 1000);
    await this.saveState(state);

    const { text, buttons } = this.buildVotePayload(state);
    const msg = await sendMsg(this.env.BOT_TOKEN, state.chatId, text, buttons);
    if (msg) {
      const fresh = await this.getState();
      if (fresh && fresh.gameId === state.gameId && fresh.phaseSeq === state.phaseSeq) {
        fresh.voteMsgId = msg.message_id;
        await this.saveState(fresh);
      }
    }
  }

  private async refreshVoteMessage(state: GameState): Promise<void> {
    if (!state.voteMsgId) return;
    const { text, buttons } = this.buildVotePayload(state);
    await editMsg(this.env.BOT_TOKEN, state.chatId, state.voteMsgId, text, buttons);
  }

  private async resolveVote(state: GameState): Promise<void> {
    if (state.phase !== 'vote') return;
    await this.ctx.storage.deleteAlarm();

    const fm = FLOOR_MASTERS[state.settings.floorMaster];
    const counts: Record<string, number> = {};
    let sacrificeDoubleUsed = false;

    for (const [voterId, target] of Object.entries(state.votes)) {
      const voter = state.players[voterId];
      if (!voter || !voter.alive) continue;
      if (target !== 'skip' && (!state.players[target] || !state.players[target].alive)) continue;
      // Двойной голос Жертвы учитывается только при выборе казни, не при воздержании
      const weight = voter.role === 'sacrifice' && target !== 'skip' ? 2 : 1;
      if (weight === 2) sacrificeDoubleUsed = true;
      counts[target] = (counts[target] || 0) + weight;
    }

    const entries = Object.entries(counts);
    let maxVotes = 0;
    let leaders: string[] = [];
    for (const [t, c] of entries) {
      if (c > maxVotes) {
        maxVotes = c;
        leaders = [t];
      } else if (c === maxVotes) {
        leaders.push(t);
      }
    }

    const summaryLines = entries
      .sort((a, b) => b[1] - a[1])
      .map(([t, c]) => {
        const label =
          t === 'skip'
            ? '🏳️ Воздержаться'
            : this.formatPlayerLabel(state.players[t]);
        return `• ${label}: <b>${c}</b> гол.`;
      })
      .join('\n');

    let header =
      `╔══ 📜 <b>ИТОГИ ГОЛОСОВАНИЯ</b> ══╗\n` +
      (summaryLines || '<i>Никто не отдал голос.</i>') +
      (sacrificeDoubleUsed ? '\n<i>🩸 В урне учтён двойной голос Жертвы!</i>' : '') +
      '\n\n';

    // Ничья или пропуск
    if (leaders.length !== 1 || leaders[0] === 'skip') {
      await sendMsg(
        this.env.BOT_TOKEN,
        state.chatId,
        header + '⚖️ <b>Большинство не набрано / Ничья!</b> Сегодня ошейники молчат — никто не казнён.'
      );
      if (state.settings.mode === 'classic') {
        state.dayNumber += 1;
        await this.startDay(state);
      } else {
        state.dayNumber += 1;
        await this.startNight(state);
      }
      return;
    }

    const executed = state.players[leaders[0]];
    const roleMeta = ROLES[executed.role!];

    // 1. КАЗНЬ КЛЮЧНИКА
    if (executed.role === 'keymaster') {
      for (const p of this.alivePlayers(state)) {
        p.alive = false;
        p.deathReason = p.id === executed.id ? 'vote' : 'collar';
      }
      await sendMsg(
        this.env.BOT_TOKEN,
        state.chatId,
        header +
          `💥 <b>КАЗНЁН КЛЮЧНИК:</b> ${this.formatPlayerLabel(executed)}!\n\n` +
          `${fm.emoji} <b>${fm.name}:</b>\n<blockquote>${fm.execKeymaster}</blockquote>\n` +
          `☠️ <b>Все ошейники взорвались одновременно! Погибли ВСЕ участники.</b>`
      );
      await this.finishGame(state, 'none', true);
      return;
    }

    // 2. КАЗНЬ ЖЕРТВЫ
    if (executed.role === 'sacrifice') {
      const favId = state.nightActions.sacrificeFavId;
      const favPlayer = favId ? state.players[favId] : undefined;
      for (const p of this.alivePlayers(state)) {
        if (p.id !== executed.id && (!favPlayer || p.id !== favPlayer.id)) {
          p.alive = false;
          p.deathReason = 'collar';
        }
      }
      const favText =
        favPlayer && favPlayer.alive
          ? `\n🤝 Вместе с ней спасается выбранный Фаворит: ${this.formatPlayerLabel(favPlayer)}!`
          : '';
      await sendMsg(
        this.env.BOT_TOKEN,
        state.chatId,
        header +
          `🩸 <b>КАЗНЕНА ЖЕРТВА:</b> ${this.formatPlayerLabel(executed)}!\n\n` +
          `${fm.emoji} <b>${fm.name}:</b>\n<blockquote>${fm.execSacrifice}</blockquote>` +
          favText
      );
      await this.finishGame(state, 'sacrifice', false, [
        executed.id,
        ...(favPlayer && favPlayer.alive ? [favPlayer.id] : []),
      ]);
      return;
    }

    // 3. Обычная казнь
    executed.alive = false;
    executed.deathReason = 'vote';
    await sendMsg(
      this.env.BOT_TOKEN,
      state.chatId,
      header +
        `⚰️ <b>КАЗНЁН:</b> ${this.formatPlayerLabel(executed)}\n` +
        `${randomItem(EXECUTION_SCENES)}\n` +
        `🃏 Карта казнённого: ${roleMeta.emoji} <b>${roleMeta.name}</b>\n\n` +
        `${fm.emoji} <b>${fm.name}:</b>\n<blockquote>${fm.execNormal}</blockquote>`
    );

    if (state.settings.mode === 'classic') {
      // В классике казнь не-Ключника и не-Жертвы = победа выживших!
      await this.finishGame(state, 'survivors');
      return;
    }

    if (await this.checkMafiaVictory(state)) return;

    state.dayNumber += 1;
    await this.startNight(state);
  }

  private async checkMafiaVictory(state: GameState): Promise<boolean> {
    if (state.settings.mode === 'classic') return false;
    const alive = this.alivePlayers(state);
    const execs = alive.filter((p) => p.role === 'executor').length;
    const others = alive.length - execs;

    if (execs === 0) {
      await this.finishGame(state, 'survivors');
      return true;
    }
    if (execs >= others) {
      await this.finishGame(state, 'asunaro');
      return true;
    }
    return false;
  }

  private async finishGame(
    state: GameState,
    winner: 'survivors' | 'asunaro' | 'sacrifice' | 'none',
    keymasterFail = false,
    explicitWinnerIds?: number[]
  ): Promise<void> {
    state.phase = 'finished';
    state.phaseSeq += 1;
    await this.ctx.storage.deleteAlarm();
    await this.saveState(state);

    const fm = FLOOR_MASTERS[state.settings.floorMaster];
    const all = this.allPlayers(state);

    let title = '';
    let quote = '';
    if (winner === 'survivors') {
      title = '🏆 ПОБЕДА ВЫЖИВШИХ!';
      quote = fm.winSurvivors;
    } else if (winner === 'asunaro') {
      title = '🔪 ПОБЕДА ASUNARO (ИСПОЛНИТЕЛЕЙ)!';
      quote = fm.winAsunaro;
    } else if (winner === 'sacrifice') {
      title = '🩸 ТРИУМФ ЖЕРТВЫ!';
      quote = fm.execSacrifice;
    } else {
      title = '💥 ТОТАЛЬНОЕ УНИЧТОЖЕНИЕ (КРАХ)!';
      quote = fm.execKeymaster;
    }

    const statEntries = all.map((p) => {
      let won = false;
      if (winner === 'survivors') won = ROLES[p.role!].team === 'survivors';
      else if (winner === 'asunaro') won = ROLES[p.role!].team === 'asunaro';
      else if (winner === 'sacrifice') won = Boolean(explicitWinnerIds?.includes(p.id));
      return { userId: p.id, name: p.name, won, keymasterFail: keymasterFail && p.role === 'keymaster' };
    });

    await this.getGlobal().recordGameResult(state.chatId, statEntries);

    const reveal = all
      .map((p) => {
        const rm = ROLES[p.role!];
        const status = p.alive ? '💚' : '💀';
        const isWin = statEntries.find((s) => s.userId === p.id)?.won ? '🏅' : '';
        return `${status}${isWin} ${this.formatPlayerLabel(p)} — ${rm.emoji} <b>${rm.name}</b>`;
      })
      .join('\n');

    await sendMsg(
      this.env.BOT_TOKEN,
      state.chatId,
      `╔══ 🏁 <b>${title}</b> ══╗\n` +
        `${fm.emoji} <b>${fm.name}:</b>\n<blockquote>${quote}</blockquote>\n` +
        `📜 <b>Раскрытие всех карт:</b>\n${reveal}\n\n` +
        `<i>Чтобы начать новую игру, напишите /newgame</i>`
    );
  }

  // --- Таймер Durable Object (Alarms) ---
  async alarm(): Promise<void> {
    try {
      const state = await this.getState();
      if (!state || state.phase === 'idle' || state.phase === 'finished') return;
      if (Date.now() + 300 < state.phaseEndsAt) {
        await this.ctx.storage.setAlarm(state.phaseEndsAt);
        return;
      }

      if (state.phase === 'lobby') {
        state.phase = 'idle';
        await this.saveState(state);
        await sendMsg(
          this.env.BOT_TOKEN,
          state.chatId,
          '⌛ Время ожидания в лобби истекло. Набор отменён (/newgame для нового).'
        );
        return;
      }

      if (state.phase === 'night') {
        await this.resolveNight(state);
      } else if (state.phase === 'day') {
        await this.startVote(state);
      } else if (state.phase === 'vote') {
        await this.resolveVote(state);
      }
    } catch (err) {
      console.error('Alarm error:', err);
    }
  }
}
