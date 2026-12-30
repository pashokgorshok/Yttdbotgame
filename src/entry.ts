// Точка входа воркера: исправления поверх базовых Durable Objects
import { GameRoomDO as BaseRoom } from './gameRoom';
import { GlobalStoreDO } from './globalStore';
import { GameState } from './types';
import { TgUser, answerCb } from './telegram';

export { default } from './index';
// Очередь и все исправления GlobalStoreDO встроены в сам класс
export { GlobalStoreDO };

export class GameRoomDO extends BaseRoom {
  /** Все действия, меняющие игру, выполняются строго по одному */
  private queue: Promise<unknown> = Promise.resolve();

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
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
