// Точка входа воркера: исправления поверх GameRoomDO и GlobalStoreDO
import { GameRoomDO as BaseRoom } from './gameRoom';
import { GlobalStoreDO as BaseStore } from './globalStore';
import { GameState, PmUserRecord } from './types';
import { TgUser, answerCb } from './telegram';

export { default } from './index';

export class GameRoomDO extends BaseRoom {
  /** Все действия, меняющие игру, выполняются строго по одному */
  private queue: Promise<unknown> = Promise.resolve();

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async openLobby(chatId: number, chatTitle: string, host: TgUser): Promise<void> {
    return this.locked(() => super.openLobby(chatId, chatTitle, host));
  }

  async joinFromPmDeepLink(user: TgUser): Promise<string> {
    return this.locked(() => super.joinFromPmDeepLink(user));
  }

  async handleGroupCallback(cbId: string, user: TgUser, data: string): Promise<void> {
    return this.locked(() => super.handleGroupCallback(cbId, user, data));
  }

  async setPlayerCharInLobby(userId: number, charId: string): Promise<string> {
    return this.locked(() => super.setPlayerCharInLobby(userId, charId));
  }

  async tryCommandStart(chatId: number, userId: number): Promise<void> {
    return this.locked(() => super.tryCommandStart(chatId, userId));
  }

  async forceStop(chatId: number, byName: string): Promise<boolean> {
    return this.locked(() => super.forceStop(chatId, byName));
  }

  async forceSkip(chatId: number): Promise<boolean> {
    return this.locked(() => super.forceSkip(chatId));
  }

  async alarm(): Promise<void> {
    return this.locked(() => super.alarm());
  }

  async handleNightPmAction(
    cbId: string,
    msgId: number | undefined,
    userId: number,
    act: string,
    target: string
  ): Promise<void> {
    return this.locked(async () => {
      // Отсекаем недопустимые цели, в том числе со старых кнопок
      const state = await this.ctx.storage.get<GameState>('state');
      if (state && target !== 'skip' && target !== 'scan') {
        const t = state.players[target];
        const repeat = act === 'p' && target === state.nightActions.guardianLastTarget;
        const ally = act === 'k' && t?.role === 'executor';
        if (!t || !t.alive || repeat || ally) {
          await answerCb(this.env.BOT_TOKEN, cbId, 'Эта цель сейчас недоступна.', true);
          return;
        }
      }
      await super.handleNightPmAction(cbId, msgId, userId, act, target);
    });
  }
}

export class GlobalStoreDO extends BaseStore {
  private async pmUser(userId: number): Promise<PmUserRecord | undefined> {
    const map = await this.ctx.storage.get<Record<string, PmUserRecord>>('pmUsers');
    return map?.[String(userId)];
  }

  /** Не теряем id карточки выбора персонажа */
  async registerPmUser(user: TgUser): Promise<void> {
    const cardId = (await this.pmUser(user.id))?.charPickMsgId;
    await super.registerPmUser(user);
    if (cardId) await this.setCharPickMsgId(user.id, cardId);
  }

  /** Записанный по @username или ID может выбрать своего персонажа */
  async getClaimOwner(charId: string, excludeUserId?: number) {
    const rec = (await this.getClaims())[charId];
    if (excludeUserId && rec && rec.status !== 'free' && !rec.holderId && rec.holder) {
      const holder = rec.holder.trim().toLowerCase().replace(/^@/, '');
      const username = (await this.pmUser(excludeUserId))?.username?.toLowerCase();
      if (holder === String(excludeUserId) || holder === username) return undefined;
    }
    return super.getClaimOwner(charId, excludeUserId);
  }
}
