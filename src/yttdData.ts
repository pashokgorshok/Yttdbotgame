import { CharacterInfo, ChatSettings, FloorMasterId, RoleBookingStatus, RoleId } from './types';

export type { CharacterInfo };

export const DEFAULT_SETTINGS: ChatSettings = {
  floorMaster: 'miley',
  mode: 'mafia',
  openVote: true,
  nightSec: 45,
  daySec: 75,
  voteSec: 45,
  lobbySec: 180,
  minPlayers: 4,
  allowEarlyDayVote: true,
};

export const CHARACTERS: CharacterInfo[] = [
  // === Канон (Основные участники) ===
  { id: 'sara', name: 'Сара Чидоин', emoji: '🌸', section: 'canon' },
  { id: 'joe', name: 'Джо Тазуна', emoji: '🐕', section: 'canon' },
  { id: 'keiji', name: 'Кейджи Шиноги', emoji: '🕵️', section: 'canon' },
  { id: 'kanna', name: 'Канна Кизучи', emoji: '🪣', section: 'canon' },
  { id: 'qtaro', name: 'Кью-Таро Бургерберг', emoji: '⚾', section: 'canon' },
  { id: 'shin', name: 'Шин Цукими', emoji: '📱', section: 'canon' },
  { id: 'reko', name: 'Реко Ябусаме', emoji: '🎸', section: 'canon' },
  { id: 'nao', name: 'Нао Эгокоро', emoji: '🎨', section: 'canon' },
  { id: 'kai', name: 'Кай Сато', emoji: '🍳', section: 'canon' },
  { id: 'gin', name: 'Гин Ибуши', emoji: '🐱', section: 'canon' },
  { id: 'mishima', name: 'Казуми Мишима', emoji: '🚬', section: 'canon' },
  { id: 'alice', name: 'Элис Ябусаме', emoji: '⛓', section: 'canon' },
  { id: 'ranmaru', name: 'Ранмару Кагеяма', emoji: '🐑', section: 'canon' },
  { id: 'mai', name: 'Май Цуруги', emoji: '🥐', section: 'canon' },
  { id: 'hinako', name: 'Хинако Мишуку', emoji: '🎀', section: 'canon' },
  { id: 'hayasaka', name: 'Шунсуке Хаясака', emoji: '👓', section: 'canon' },
  { id: 'kurumada', name: 'Наомичи Курумада', emoji: '🥊', section: 'canon' },
  { id: 'anzu', name: 'Анзу Кинаши', emoji: '🤡', section: 'canon' },
  { id: 'kugie', name: 'Куги Кизучи', emoji: '👧', section: 'canon' },
  { id: 'megumi', name: 'Мегуми Сасахара', emoji: '💼', section: 'canon' },

  // === ASUNARO / Этажные ===
  { id: 'miley', name: 'Сью Майли', emoji: '👠', section: 'asunaro' },
  { id: 'ranger', name: 'Рио Рейнджер', emoji: '🎭', section: 'asunaro' },
  { id: 'safalin', name: 'Тиа Сафалин', emoji: '🧪', section: 'asunaro' },
  { id: 'gashu', name: 'Гашу Сато', emoji: '🎩', section: 'asunaro' },
  { id: 'midori', name: 'Мидори / Соу Хиёри', emoji: '🌀', section: 'asunaro' },

  // === Дополнительные ===
  { id: 'meister', name: 'Мейстер', emoji: '🔧', section: 'extra' },
  { id: 'maple', name: 'Мэйпл', emoji: '🍁', section: 'extra' },
  { id: 'meow', name: 'Мяу-чан', emoji: '😺', section: 'extra' },
  { id: 'ai_shin', name: 'ИИ Шин', emoji: '🤖', section: 'extra' },
  { id: 'urushin', name: 'Уршин', emoji: '🐻', section: 'extra' },
  { id: 'sei', name: 'Сей Сато', emoji: '👔', section: 'extra' },
  { id: 'ryoko', name: 'Рёко Хиросе', emoji: '👩‍⚕️', section: 'extra' },
  { id: 'jin', name: 'Джин Муто', emoji: '👨‍💼', section: 'extra' },
  { id: 'toko', name: 'Токо Рикуно', emoji: '📝', section: 'extra' },

  // === Мемы / Куклы / NPC ===
  { id: 'stronghold', name: 'Стронгхолд', emoji: '🏰', section: 'meme' },
  { id: 'ryu', name: 'Рю', emoji: '🐉', section: 'meme' },
  { id: 'klubnichka', name: 'Клубничка', emoji: '🍓', section: 'meme' },
  { id: 'dancing_doll', name: 'Танцующая кукла', emoji: '💃', section: 'meme' },
  { id: 'mr_police', name: 'Мистер полицейский', emoji: '👮', section: 'meme' },
  { id: 'botsun', name: 'Боцун', emoji: '🤖', section: 'meme' },
  { id: 'kobushi', name: 'Кобуши', emoji: '👊', section: 'meme' },
  { id: 'grusem', name: 'Грусем', emoji: '😱', section: 'meme' },
  { id: 'kuro', name: 'Куро', emoji: '🖤', section: 'meme' },
  { id: 'sara_father', name: 'Отец Сары', emoji: '👨', section: 'meme' },
  { id: 'babuyobidu', name: 'Бабу ЁБиду', emoji: '👵', section: 'meme' },
  { id: 'midori_scarf', name: 'Шарф Мидори', emoji: '🧣', section: 'meme' },
  { id: 'pidori', name: 'Пидори', emoji: '🏳️‍🌈', section: 'meme' },
];

/** Поиск персонажа среди встроенных и добавленных админами (без подмены на Сару) */
export function findChar(charId?: string, extra: CharacterInfo[] = []): CharacterInfo | undefined {
  return (
    CHARACTERS.find((c) => c.id === charId) ||
    extra.find((c) => c.id === charId)
  );
}

/** безопасный вариант для отображения: если id неизвестен — первый каноничный персонаж */
export function getChar(charId?: string, extra: CharacterInfo[] = []): CharacterInfo {
  return findChar(charId, extra) || CHARACTERS[0];
}

/** Индикатор занятости роли по принятой условности */
export const CLAIM_MARKS: Record<RoleBookingStatus, string> = {
  free: '',
  taken: '💍',
  reserved: '🌚',
  admin: '🪡',
};

/** Группы персонажей в «Записи ролей» админ-панели */
export const CLAIM_GROUPS: { key: string; emoji: string; title: string; ids: string[] }[] = [
  {
    key: 'victims',
    emoji: '🩸',
    title: 'Жертвы игр',
    ids: [
      'sara', 'joe', 'keiji', 'kanna', 'qtaro', 'shin', 'reko', 'nao', 'kai', 'gin',
      'mishima', 'alice', 'ranmaru', 'mai', 'hinako', 'hayasaka', 'kurumada', 'anzu', 'kugie', 'megumi',
    ],
  },
  {
    key: 'masters',
    emoji: '🔪',
    title: 'Мастера этажей',
    ids: ['miley', 'ranger', 'safalin', 'gashu', 'midori', 'meister'],
  },
  {
    key: 'other',
    emoji: '✨',
    title: 'Другое',
    ids: [
      'maple', 'meow', 'ai_shin', 'urushin', 'sei', 'ryoko', 'jin', 'toko',
      'stronghold', 'ryu', 'klubnichka', 'dancing_doll', 'mr_police', 'botsun',
      'kobushi', 'grusem', 'kuro', 'sara_father', 'babuyobidu', 'midori_scarf', 'pidori',
    ],
  },
];

/** Стартовые статусы персонажей в «Записи ролей» (💍 занято · 🌚 забронирован · 🪡 админ) */
export const DEFAULT_CLAIMS: Record<string, RoleBookingStatus> = {
  keiji: 'taken',
  kanna: 'taken',
  qtaro: 'taken',
  shin: 'admin',
  kai: 'admin',
  gin: 'taken',
  mishima: 'taken',
  alice: 'admin',
  ranmaru: 'taken',
  hinako: 'taken',
  hayasaka: 'taken',
  kurumada: 'taken',
  anzu: 'admin',
  megumi: 'taken',
  safalin: 'taken',
  midori: 'admin',
  meister: 'taken',
  maple: 'taken',
  ai_shin: 'taken',
  sei: 'taken',
  ryoko: 'taken',
  ryu: 'taken',
  mr_police: 'taken',
  botsun: 'taken',
  kobushi: 'taken',
  grusem: 'taken',
  sara_father: 'taken',
  babuyobidu: 'taken',
  pidori: 'taken',
};

export const SECTIONS: Record<string, { emoji: string; title: string }> = {
  canon: { emoji: '🩸', title: 'Канон · Участники Основной Игры' },
  asunaro: { emoji: '🔪', title: 'ASUNARO · Этажные мастера' },
  extra: { emoji: '✨', title: 'Дополнительные персонажи' },
  meme: { emoji: '🎭', title: 'Мемы · Куклы · NPC' },
};

export interface RoleMeta {
  id: RoleId;
  name: string;
  emoji: string;
  team: 'survivors' | 'asunaro' | 'sacrifice';
  shortDesc: string;
  cardText: string;
}

export const ROLES: Record<RoleId, RoleMeta> = {
  executor: {
    id: 'executor',
    name: 'Исполнитель ASUNARO',
    emoji: '🔪',
    team: 'asunaro',
    shortDesc: 'Тёмная сторона. Ночью устраняет участников.',
    cardText:
      'Вы работаете на <b>ASUNARO</b>. Каждую ночь выбирайте цель для устранения. ' +
      'Ваша цель — сравняться по численности с выжившими (но избегайте казни Ключника!).',
  },
  keymaster: {
    id: 'keymaster',
    name: 'Ключник (Keymaster)',
    emoji: '🗝',
    team: 'survivors',
    shortDesc: 'Если казнят днём — погибнут ВСЕ.',
    cardText:
      'Главная карта Основной Игры! <b>Если вас казнят на дневном голосовании — ошейники сработают у ВСЕХ, и игра будет проиграна.</b>\n' +
      'Ночью вы можете сделать «Скан коридора» — узнать 2 имена, среди которых есть хотя бы 1 Исполнитель или Жертва.',
  },
  sage: {
    id: 'sage',
    name: 'Мудрец (Sage)',
    emoji: '🔮',
    team: 'survivors',
    shortDesc: 'Знает Ключника и проверяет игроков ночью.',
    cardText:
      'Вы — глаза выживших. В начале игры вам автоматически открывается личность <b>Ключника</b>.\n' +
      'Каждую ночь вы можете проверить одного участника и узнать, является ли он Исполнителем ASUNARO.',
  },
  sacrifice: {
    id: 'sacrifice',
    name: 'Жертва (Sacrifice)',
    emoji: '🩸',
    team: 'sacrifice',
    shortDesc: 'Имеет 2 голоса (×2). Побеждает, если её казнят днём.',
    cardText:
      'Проклятая карта! Ваш голос на дневной казни считается за <b>ДВА (×2)</b>.\n' +
      'Ваша цель — <b>добиться собственной казни на голосовании!</b> Заранее выберите <b>Фаворита</b>: при вашей казни победите и выживете только вы двое.',
  },
  guardian: {
    id: 'guardian',
    name: 'Защитник',
    emoji: '🛡',
    team: 'survivors',
    shortDesc: 'Ночью прикрывает выбранного участника от гибели.',
    cardText:
      'Вы защищаете участников от ночных ловушек ASUNARO. Каждую ночь выбирайте, кого прикрыть ' +
      '(нельзя защищать одного и того же человека две ночи подряд).',
  },
  commoner: {
    id: 'commoner',
    name: 'Обыватель (Commoner)',
    emoji: '🎭',
    team: 'survivors',
    shortDesc: 'Обычный участник без ночных сил, но с решающим голосом.',
    cardText:
      'У вас нет особых полномочий ночью, но именно ваш голос и дедукция решают судьбу Основной Игры на голосовании.',
  },
};

export interface FloorMasterFlavor {
  id: FloorMasterId;
  name: string;
  emoji: string;
  title: string;
  lobbyOpen: string;
  gameStart: string;
  nightStart: string;
  dayCalm: string;
  daySaved: string;
  voteStart: string;
  execNormal: string;
  execKeymaster: string;
  execSacrifice: string;
  winSurvivors: string;
  winAsunaro: string;
}

export const FLOOR_MASTERS: Record<FloorMasterId, FloorMasterFlavor> = {
  miley: {
    id: 'miley',
    name: 'Сью Майли',
    emoji: '👠',
    title: 'Смеющаяся кукла · Сью Майли',
    lobbyOpen: '«Ахаха! Скучно без крови, не так ли? Занимайте свои места у трибун!»',
    gameStart: '«Время пришло! Повернём ручку механизма и посмотрим, кто сломается первым~»',
    nightStart: '«Свет гаснет, мои хорошие... Не споткнитесь о чужой труп в коридоре!»',
    dayCalm: '«Скукота-а! Никто не умер этой ночью. Как же так, Исполнители?»',
    daySaved: '«Ох, как досадно! Ловушка сработала впустую — кто-то слишком хорошо защищён~»',
    voteStart: '«Внимание! Начинается <b>MAJORITY VOTE</b>! Выберите того, чья голова полетит с плеч!»',
    execNormal: '«Прощай, неудачник! Ошейник настроен на максимум~ Ахахаха!»',
    execKeymaster: '«БОЖЕЧКИ, ВЫ КАЗНИЛИ КЛЮЧНИКА!! Умрите же все разом! Какой чудесный финал!»',
    execSacrifice: '«Ой-ой, вы повелись на блеф Жертвы! Все остальные могут прощаться с жизнью~»',
    winSurvivors: '«Тц... Вы всё-таки прошли это испытание. Какое разочарование!»',
    winAsunaro: '«Блестяще! ASUNARO празднует победу на ваших костях!»',
  },
  safalin: {
    id: 'safalin',
    name: 'Тиа Сафалин',
    emoji: '🧪',
    title: 'Плачущая кукла · Тиа Сафалин',
    lobbyOpen: '«П-простите... Мне велели начать новую Основную Игру. Пожалуйста, входите...»',
    gameStart: '«Карты розданы... Умоляю, берегите себя и не доверяйте слепо!»',
    nightStart: '«Наступает ночь... Я приготовила успокоительное, но не уверена, что оно спасёт...»',
    dayCalm: '«Слава богу... Сегодня все проснулись живыми. Мне так спокойно...»',
    daySaved: '«Фух! Чья-то защита сработала в последний миг! Это настоящее чудо...»',
    voteStart: '«Простите меня... Но вы обязаны проголосовать на <b>MAJORITY VOTE</b>...»',
    execNormal: '«Мне правда ужасно жаль... *всхлип* Приговор приведён в исполнение...»',
    execKeymaster: '«НЕТ! Вы выбрали Ключника!.. Простите... Ошейники уже активированы...»',
    execSacrifice: '«Вы казнили Жертву... Ох нет, правила требуют устранить всех остальных...»',
    winSurvivors: '«Вы справились! Вы правда выжили!.. Я так рада за вас!»',
    winAsunaro: '«Исполнители захватили зал... Простите, что не смогла остановить это...»',
  },
  ranger: {
    id: 'ranger',
    name: 'Рио Рейнджер',
    emoji: '🎭',
    title: 'Кукла-наряжалка · Рио Рейнджер',
    lobbyOpen: '«Эй, мешки с мясом! Быстро в строй, а то заберу ваши шмотки без спроса!»',
    gameStart: '«Ха! Выглядите жалко со своими карточками. Давайте уже начнём резню!»',
    nightStart: '«Темнота, темнота! Кто же сегодня лишится головы? Делаю ставки!»',
    dayCalm: '«Чего?! Ни одного трупа?! Вы там совсем уснули?! Отстой!»',
    daySaved: '«Тьфу! Какой-то умник прикрыл цель! Зануды вы все!»',
    voteStart: '«Голосуем, уроды! <b>MAJORITY VOTE</b> объявляется открытым!»',
    execNormal: '«БАБАХ! Одним клоуном меньше! Оставлю твой прикид себе~»',
    execKeymaster: '«ХАХАХАХА! Идиоты! Это же был КЛЮЧНИК! Взрывайтесь все к чертям!»',
    execSacrifice: '«Воу! Вы реально отдали победу Жертве?! Ну вы и лохи! Ловите проигрыш!»',
    winSurvivors: '«Чёрт, выжили всё-таки... Бесите. В следующий раз не повезёт!»',
    winAsunaro: '«Чистая зачистка! Отличная работа, агенты ASUNARO!»',
  },
  midori: {
    id: 'midori',
    name: 'Мидори',
    emoji: '🌀',
    title: 'Мастер этажа · Соу Хиёри (Мидори)',
    lobbyOpen: '«Добрый день, дорогие участники. Подпишите согласие и войдите в круг~»',
    gameStart: '«Превосходно. Все ошейники проверены, контракты активны. Начинаем.»',
    nightStart: '«Ночь идеально подходит для тайных сделок и тихих предательств, не так ли?»',
    dayCalm: '«Удивительно гармоничная ночь. Ни единой капли крови на полу.»',
    daySaved: '«Кто-то вмешался в чужой сценарий и спас обречённого. Любопытный ход~»',
    voteStart: '«Пора проявить демократию. <b>MAJORITY VOTE</b> — сделайте ваш роковой выбор.»',
    execNormal: '«Какое искреннее сожаление. Ваш контракт расторгнут навсегда.»',
    execKeymaster: '«Ох, какая трагическая ошибка — казнить Ключника. Благодарю за шоу~»',
    execSacrifice: '«Идеальная манипуляция со стороны Жертвы. Снимаю шляпу перед победителем~»',
    winSurvivors: '«Впечатляюще. Вы оказались умнее, чем казались на бумаге.»',
    winAsunaro: '«Именно такого результата мы и ожидали. Добро пожаловать в бездну.»',
  },
};

export const NIGHT_DEATH_SCENES = [
  'в темноте коридора раздался тихий щелчок лезвия и глухой стук о пол.',
  'ошейник внезапно вспыхнул багровым, выпустив смертельный разряд тока.',
  'ловушка-манекен сработала безотказно — в комнате остался лишь холодный силуэт.',
  'скрытый дротик с нейротоксином мгновенно оборвал дыхание жертвы.',
];

export const EXECUTION_SCENES = [
  'Пол под ногами разверзся, а ошейник с шипением сомкнулся, завершая отсчёт.',
  'Со стен вырвались стальные тросы — приговор Основной Игры был приведён в действие.',
  'Лампы замигали красным, и финальный импульс ошейника погасил жизнь участника.',
];

export function randomItem<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}
