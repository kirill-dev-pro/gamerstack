// What the three games say, in English and in Russian. The games speak the
// language of the site around them: English on their own page.
import type { News, Seat } from './durak/game'

const PLACES = ['', '1st', '2nd', '3rd', '4th', '5th', '6th']

const english = {
  play: 'Play',
  again: 'Try again',
  changeName: 'Change your name',
  yourName: 'Your name',
  invite: 'Invite friends',
  copied: 'Link copied',
  lost: 'Connection lost, returning',
  over: 'The match is over',
  silent: 'The server does not answer',
  refused: {
    full: 'This room is full',
    no_room: 'There is no such room, or it is over',
    gone: 'This match is over',
    kicked: 'You were put out of this room',
    draining: 'A new version is starting. Try again',
    storage: 'Saved data is unavailable. Try again',
  } as Record<string, string>,
  computer: (name: string) => name,

  length: (n: number) => `Your length was ${n}`,

  win: 'You win!',
  lose: (winner: string, place: number) =>
    `${winner} wins, you are ${PLACES[place]}`,
  place: (place: number) => `${PLACES[place]}!`,

  /** Jack, queen, king and ace. */
  ranks: ['J', 'Q', 'K', 'A'],
  youAreDurak: 'You are the durak!',
  news: {
    deal: (who) => `New cards. ${who} starts`,
    attack: (who) => `${who} attacks`,
    throw: (who) => `${who} throws one in`,
    beat: (who) => `${who} beats it`,
    give: (who) => `${who} gives up and takes`,
    taken: (who) => `${who} takes the cards`,
    beaten: (who) => `${who} has beaten everything`,
    fool: (who) => `${who} is the durak!`,
    draw: () => 'A draw!',
  } satisfies Record<News['what'], (who: string) => string>,
  watch: 'You watch, and get cards in the next game',
  safe: 'No cards left: you are not the durak!',
  youTake: 'You take these. Others may add more',
  beatIt: 'Beat the card, or take it',
  allBeaten: 'All beaten. Maybe somebody adds one more',
  yourTurn: (defender: string) => `Your turn: attack ${defender} with any card`,
  attacks: (who: string) => `${who} attacks`,
  throwIn: 'Throw in a card of the same rank, or pass',
  hasToBeat: (who: string) => `${who} has to beat it`,
  waiting: 'Waiting for the others',
  take: 'Take',
  pass: 'Pass',
  newCards: 'New cards',
  newCardsIn: (seconds: number) => `New cards in ${seconds}`,
  trump: (suit: string) => `${suit} is trump`,
  left: (cards: number) => `${cards} left`,
  noMore: 'No more cards',
  out: 'is out',
  takes: 'takes',
  defends: 'defends',
  attacking: 'attacks',
}
export type Words = typeof english

const NAMES: Record<string, string> = {
  Boris: 'Борис',
  Olga: 'Ольга',
  Lev: 'Лев',
  Vera: 'Вера',
  Igor: 'Игорь',
  Nina: 'Нина',
}

const russian: Words = {
  play: 'Играть',
  again: 'Попробовать ещё раз',
  changeName: 'Изменить имя',
  yourName: 'Ваше имя',
  invite: 'Позвать друзей',
  copied: 'Ссылка скопирована',
  lost: 'Связь пропала, возвращаемся',
  over: 'Матч окончен',
  silent: 'Сервер не отвечает',
  refused: {
    full: 'В этой комнате нет мест',
    no_room: 'Такой комнаты нет, или она уже закрыта',
    gone: 'Этот матч закончился',
    kicked: 'Вас исключили из комнаты',
    draining: 'Запускается новая версия. Попробуйте ещё раз',
    storage: 'Сохранения недоступны. Попробуйте ещё раз',
  },
  computer: (name) => NAMES[name] ?? name.replace(/^Robot/, 'Робот'),

  length: (n) => `Ваша длина: ${n}`,

  win: 'Победа!',
  lose: (winner, place) => `Первое место: ${winner}. Ваше: ${place}`,
  place: (place) => `${place}-е место!`,

  ranks: ['В', 'Д', 'К', 'Т'],
  youAreDurak: 'Вы дурак!',
  news: {
    deal: (who) => `Новая раздача. Ходит ${who}`,
    attack: (who) => `Ходит ${who}`,
    throw: (who) => `${who} подкидывает`,
    beat: (who) => `${who} отбивается`,
    give: (who) => `${who} берёт`,
    taken: (who) => `${who} забирает карты`,
    beaten: () => 'Бито',
    fool: (who) => `Дурак — ${who}!`,
    draw: () => 'Ничья!',
  },
  watch: 'Вы смотрите. Карты получите в следующей раздаче',
  safe: 'Карт не осталось: вы не дурак!',
  youTake: 'Вы берёте. Вам ещё могут подкинуть',
  beatIt: 'Отбейтесь или возьмите',
  allBeaten: 'Всё отбито. Возможно, подкинут ещё',
  yourTurn: (defender) => `Ваш ход, любая карта. Отбивается ${defender}`,
  attacks: (who) => `Ходит ${who}`,
  throwIn: 'Подкиньте карту того же достоинства или скажите «Пас»',
  hasToBeat: (who) => `Отбивается ${who}`,
  waiting: 'Ждём остальных',
  take: 'Беру',
  pass: 'Пас',
  newCards: 'Новая раздача',
  newCardsIn: (seconds) => `Новая раздача через ${seconds}`,
  trump: (suit) => `Козырь ${suit}`,
  left: (cards) => `В колоде ${cards}`,
  noMore: 'Колода пуста',
  out: 'без карт',
  takes: 'берёт',
  defends: 'отбивается',
  attacking: 'ходит',
}

let words: Words = english
export const say = (): Words => words
export function speak(language: string): void {
  words = language.startsWith('ru') ? russian : english
  document.documentElement.lang = words === russian ? 'ru' : 'en'
}

/** People keep their names, the computer's are translated. */
export const nameOf = (who: Pick<Seat, 'name' | 'computer'>) =>
  who.computer ? words.computer(who.name) : who.name
