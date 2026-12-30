export type FloorMasterId = 'miley' | 'safalin' | 'ranger' | 'midori';
export type GameMode = 'mafia' | 'classic';
export type RoleId = 'executor' | 'keymaster' | 'sage' | 'sacrifice' | 'guardian' | 'commoner';
export type Phase = 'idle' | 'lobby' | 'night' | 'day' | 'vote' | 'finished';

export type RoleBookingStatus = 'free' | 'taken' | 'reserved' | 'admin';

export interface RoleBooking {
  status: RoleBookingStatus;
  holder?: string;
  holderId?: number;
  updatedAt: number;
}

export interface MemberRecord {
  id: number;
  name: string;
  username?: string;
}

export interface ChatActivity {
  members: Record<string, MemberRecord>;
  weeks: Record<string, Record<string, number>>;
}

export interface Env {
  BOT_TOKEN: string;
  ADMIN_PASSWORD?: string;
  ADMIN_IDS?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  WEBHOOK_SECRET?: string;
  GLOBAL_STORE: DurableObjectNamespace<import('./entry').GlobalStoreDO>;
  GAME_ROOM: DurableObjectNamespace<import('./entry').GameRoomDO>;
}

export interface ChatSettings {
  floorMaster: FloorMasterId;
  mode: GameMode;
  openVote: boolean;
  nightSec: number;
  daySec: number;
  voteSec: number;
  lobbySec: number;
  minPlayers: number;
  allowEarlyDayVote: boolean;
  rulesText?: string;
  weeklyNorm?: number;
}

export interface ChatRecord {
  chatId: number;
  title: string;
  approved: boolean;
  /** Чат навсегда отключён из админ-панели: бот его полностью игнорирует */
  disabled?: boolean;
  settings: ChatSettings;
  gamesPlayed: number;
  lastActive: number;
}

export interface AdminSession {
  selectedChatId?: number;
  awaitingInput?:
    | 'broadcast'
    | 'broadcast_all'
    | 'chatmsg'
    | 'ban'
    | 'unban'
    | 'grant'
    | 'revoke'
    | 'rules'
    | 'norm'
    | 'gemini'
    | 'cholder'
    | 'addchar';
  /** Персонаж «Записи ролей», для которого ждём ввод (кто занял) */
  pendingClaimId?: string;
  /** Текущий экран и стек навигации для кнопки «⬅️ Назад» */
  screen?: string;
  navStack?: string[];
}

/** Иерархия доступа к админ-панели */
export type AdminRole = 'owner' | 'admin' | 'mod';

export interface WarnRecord {
  count: number;
  reasons: string[];
  updatedAt: number;
}

export interface AutoDeleteEntry {
  chatId: number;
  messageId: number;
  deleteAt: number;
}

export interface BannedUser {
  id: number;
  name?: string;
  reason?: string;
  bannedAt: number;
}

export interface PmUserRecord {
  id: number;
  username?: string;
  firstName: string;
  favoriteCharId?: string;
  /** Последняя карточка выбора персонажа в ЛС — её редактируем, чтобы не плодить сообщения */
  charPickMsgId?: number;
}

export interface PlayerStat {
  userId: number;
  name: string;
  wins: number;
  games: number;
  keymasterFails: number;
}

export interface CharacterInfo {
  id: string;
  name: string;
  emoji: string;
  section: 'canon' | 'asunaro' | 'extra' | 'meme';
}

export interface Player {
  id: number;
  name: string;
  username?: string;
  charId: string;
  role?: RoleId;
  alive: boolean;
  deathReason?: 'night' | 'vote' | 'collar';
  joinedAt: number;
}

export interface NightActions {
  executorVotes: Record<string, string>;
  sageTarget?: string;
  sageDone: boolean;
  guardianTarget?: string;
  guardianLastTarget?: string;
  guardianDone: boolean;
  keymasterDone: boolean;
  sacrificeFavId?: string;
  sacrificeFavPicked: boolean;
}

export interface GameState {
  chatId: number;
  chatTitle: string;
  gameId: string;
  phase: Phase;
  phaseSeq: number;
  dayNumber: number;
  hostUserId: number;
  players: Record<string, Player>;
  playerOrder: number[];
  settings: ChatSettings;
  lobbyMsgId?: number;
  dayMsgId?: number;
  voteMsgId?: number;
  nightActions: NightActions;
  dayReadyToVote: number[];
  votes: Record<string, string>;
  phaseEndsAt: number;
}
