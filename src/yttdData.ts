import { CharacterInfo, ChatSettings, FloorMasterId, RoleId } from './types';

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
  // Основные участники
  { id: 'sara', name: 'Сара Чидоин', emoji: '🌸' },
  { id: 'joe', name: 'Джо Тазуна', emoji: '🐕' },
  { id: 'keiji', name: 'Кейджи Шиноги', emoji: '🕵️' },
  { id: 'kanna', name: 'Канна Кизучи', emoji: '🪣' },
  { id: 'qtaro', name: 'Кью-Таро Бургерберг', emoji: '⚾' },
  { id: 'shin', name: 'Шин Цукими', emoji: '📱' },
  { id: 'reko', name: 'Реко Ябусаме', emoji: '🎸' },
  { id: 'nao', name: 'Нао Эгокоро', emoji: '🎨' },
  { id: 'kai', name: 'Кай Сато', emoji: '🍳' },
  { id: 'gin', name: 'Гин Ибуши', emoji: '🐱' },
  { id: 'mishima', name: 'Казуми Мишима', emoji: '🚬' },
  { id: 'alice', name: 'Элис Ябусаме', emoji: '⛓' },
  { id: 'ranmaru', name: 'Ранмару Кагеяма', emoji: '🐑' },
  { id: 'mai', name: 'Май Цуруги', emoji: '🥐' },
  { id: 'hinako', name: 'Хинако Мишуку', emoji: '🎀' },
  { id: 'hayasaka', name: 'Шунсуке Хаясака', emoji: '👓' },
  { id: 'kurumada', name: 'Наомичи Курумада', emoji: '🥊' },
  { id: 'anzu', name: 'Анзу Кинаши', emoji: '🤡' },
  { id: 'kugie', name: 'Куги Кизучи', emoji: '👧' },
  { id: 'megumi', name: 'Мегуми Сасахара', emoji: '💼' },

  // Этажные / ASUNARO
  { id: 'miley', name: 'Сью Майли', emoji: '👠' },
  { id: 'ranger', name: 'Рио Рейнджер', emoji: '🎭' },
  { id: 'safalin', name: 'Тиа Сафалин', emoji: '🧪' },
  { id: 'gashu', name: 'Гашу Сато', emoji: '🎩' },
  { id: 'midori', name: 'Мидори / Соу Хиёри', emoji: '🌀' },

  // Дополнительные
  { id: 'meister', name: 'Мейстер', emoji: '🔧' },
  { id: 'maple', name: 'Мэйпл', emoji: '🍁' },
  { id: 'meow', name: 'Мяу-чан', emoji: '😺' },
  { id: 'ai_shin', name: 'ИИ Шин', emoji: '🤖' },
  { id: 'urushin', name: 'Уршин', emoji: '🐻' },
  { id: 'sei', name: 'Сей Сато', emoji: '👔' },
  { id: 'ryoko', name: 'Рёко Хиросе', emoji: '👩‍⚕️' },
  { id: 'jin', name: 'Джин Муто', emoji: '👨‍💼' },
  { id: 'toko', name: 'Токо Рикуно', emoji: '📝' },

  // Куклы / мемы / NPC
  { id: 'stronghold', name: 'Стронгхолд', emoji: '🏰' },
  { id: 'ryu', name: 'Рю', emoji: '🐉' },
  { id: 'klubnichka', name: 'Клубничка', emoji: '🍓' },
  { id: 'dancing_doll', name: 'Танцующая кукла', emoji: '💃' },
  { id: 'mr_police', name: 'Мистер полицейский', emoji: '👮' },
  { id: 'botsun', name: 'Боцун', emoji: '🤖' },
  { id: 'kobushi', name: 'Кобуши', emoji: '👊' },
  { id: 'grusem', name: 'Грусем', emoji: '😱' },
  { id: 'kuro', name: 'Куро', emoji: '🖤' },
  { id: 'sara_father', name: 'Отец Сары', emoji: '👨' },
  { id: 'babuyobidu', name: 'Бабу ЁБиду', emoji: '👵' },
  { id: 'midori_scarf', name: 'Шарф Мидори', emoji: '🧣' },
  { id: 'pidori', name: 'Пидори', emoji: '🏳️‍🌈' },
];

export function getChar(charId?: string): CharacterInfo {
  return CHARACTERS.find((c) => c.id === charId) || CHARACTERS[0];
}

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
