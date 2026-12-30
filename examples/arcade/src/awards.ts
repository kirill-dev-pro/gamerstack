// What can be earned in the three games. Handed out by the rules, shown and
// kept by OpenVapor (https://openvapor.app).
import { achievement, playerData } from 'gamerstack'
import * as v from 'valibot'

const snake = (
  icon: string,
  title: [string, string],
  description: [string, string],
) => of('snakes', icon, title, description)
const car = (
  icon: string,
  title: [string, string],
  description: [string, string],
) => of('race', icon, title, description)
const card = (
  icon: string,
  title: [string, string],
  description: [string, string],
) => of('durak', icon, title, description)

function of(
  room: string,
  icon: string,
  [en, ru]: [string, string],
  [enText, ruText]: [string, string],
) {
  return achievement({
    room,
    icon,
    title: { en, ru },
    description: { en: enText, ru: ruText },
  })
}

export const snakeAwards = {
  snakeApple: snake(
    '🍎',
    ['First bite', 'Первый укус'],
    ['Eat an apple', 'Съесть яблоко'],
  ),
  snakeLong: snake(
    '🐍',
    ['Growing up', 'Подрос'],
    ['Reach a length of 50', 'Вырасти до длины 50'],
  ),
  snakeLonger: snake(
    '🎢',
    ['Long story', 'Длинная история'],
    ['Reach a length of 100', 'Вырасти до длины 100'],
  ),
  snakeLongest: snake(
    '🐉',
    ['Garden dragon', 'Садовый дракон'],
    ['Reach a length of 200', 'Вырасти до длины 200'],
  ),
  snakeCatch: snake(
    '💥',
    ['Cut off', 'Подрезал'],
    ['Make a snake crash into you', 'Кто-то врезался в вас'],
  ),
  snakeHunter: snake(
    '🕸️',
    ['Trapper', 'Ловчий'],
    [
      'Make three snakes crash into you in one life',
      'Три змейки врезались в вас за одну жизнь',
    ],
  ),
  snakePerson: snake(
    '🤝',
    ['Nothing personal', 'Ничего личного'],
    [
      'Make another person crash into you',
      'В вас врезался живой игрок, а не компьютер',
    ],
  ),
}

export const raceAwards = {
  raceFinish: car(
    '🏁',
    ['Still on the table', 'Удержался на столе'],
    ['Finish a race', 'Доехать до финиша'],
  ),
  raceWin: car(
    '🏆',
    ['King of the kitchen', 'Король кухни'],
    ['Win a race', 'Выиграть гонку'],
  ),
  raceClean: car(
    '✨',
    ['Not a crumb', 'Ни крошки мимо'],
    [
      'Win a race from the start without falling off the table',
      'Выиграть гонку от старта до финиша и ни разу не упасть со стола',
    ],
  ),
  raceFast: car(
    '⚡',
    ['Faster than a toaster', 'Быстрее тостера'],
    ['Drive a lap in under 11 seconds', 'Проехать круг быстрее 11 секунд'],
  ),
  raceComeback: car(
    '🐢',
    ['From the back', 'С последнего места'],
    [
      'Win a race after being last on its second lap or later',
      'Выиграть гонку, побывав последним на втором круге или позже',
    ],
  ),
  racePerson: car(
    '🤝',
    ['Eat my crumbs', 'Глотай крошки'],
    ['Finish ahead of another person', 'Обогнать живого игрока на финише'],
  ),
  raceTen: car(
    '🥇',
    ['Ten cups', 'Десять кубков'],
    ['Win ten races', 'Выиграть десять гонок'],
  ),
}

export const durakAwards = {
  durakSafe: card(
    '😌',
    ['Not today', 'Не сегодня'],
    ['Finish a game and not be the durak', 'Доиграть и не остаться дураком'],
  ),
  durakFool: card(
    '🤡',
    ['It happens', 'С кем не бывает'],
    ['Be the durak', 'Остаться в дураках'],
  ),
  durakFirst: card(
    '🚪',
    ['First one out', 'Первый на выход'],
    ['Be the first to get rid of all cards', 'Первым избавиться от всех карт'],
  ),
  durakWall: card(
    '🧱',
    ['The wall', 'Глухая оборона'],
    ['Beat six cards in one turn', 'Отбить шесть карт за один ход'],
  ),
  durakAce: card(
    '🃏',
    ['Heavy artillery', 'Тяжёлая артиллерия'],
    ['Beat a card with the ace of trumps', 'Побить карту козырным тузом'],
  ),
  durakStreak: card(
    '🍀',
    ['Three in a row', 'Три подряд'],
    [
      'Do not be the durak in three games in a row',
      'Три раздачи подряд не оставаться дураком',
    ],
  ),
  durakCompany: card(
    '🤝',
    ['Good company', 'Хорошая компания'],
    [
      'Finish a game with another person at the table',
      'Доиграть за одним столом с живым игроком',
    ],
  ),
  durakRegular: card(
    '🪑',
    ['A regular', 'Завсегдатай'],
    ['Finish 25 games', 'Доиграть 25 раздач'],
  ),
}

/** What has to be counted over many matches. */
export const career = playerData({
  schema: v.object({
    raceWins: v.optional(v.number(), 0),
    durakGames: v.optional(v.number(), 0),
  }),
  initial: () => ({ raceWins: 0, durakGames: 0 }),
})
