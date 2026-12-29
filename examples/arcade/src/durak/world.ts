// Cards and the rules of beating them, shared by the server and the page.

/** A suit letter and a rank from 6 to 14 (the ace): "H12" is the queen of hearts. */
export type Card = string
export type Pair = { attack: Card; defend: Card | null }

export const SUITS = ['S', 'C', 'D', 'H'] as const
export const HAND = 6
export const MAX_SEATS = 4
/** With fewer people the computer takes the other places. */
export const COMPANY = 3
export const ROBOTS = ['Boris', 'Olga', 'Lev', 'Vera', 'Igor', 'Nina']
/**
 * Seconds to make a move, to move for somebody who is away, and to show a
 * result.
 */
export const TIME = { turn: 30, away: 3, over: 12 }

export const suitOf = (card: Card) => card[0]!
export const rankOf = (card: Card) => Number(card.slice(1))

export const deck36 = (): Card[] =>
  SUITS.flatMap((suit) =>
    Array.from({ length: 9 }, (_, i) => `${suit}${i + 6}`),
  )

export function beats(card: Card, attack: Card, trump: string): boolean {
  if (suitOf(card) === suitOf(attack)) return rankOf(card) > rankOf(attack)
  return suitOf(card) === trump
}

/** A card may be thrown in when its rank already lies on the table. */
export function fitsTable(card: Card, table: Pair[]): boolean {
  return table.some(
    ({ attack, defend }) =>
      rankOf(attack) === rankOf(card) ||
      (defend !== null && rankOf(defend) === rankOf(card)),
  )
}

/** Lower is cheaper to give away; every trump is dearer than every other card. */
export const worth = (card: Card, trump: string) =>
  rankOf(card) + (suitOf(card) === trump ? 100 : 0)

export function sortHand(hand: Card[], trump: string): Card[] {
  const key = (card: Card) =>
    (suitOf(card) === trump
      ? 4
      : SUITS.indexOf(suitOf(card) as (typeof SUITS)[number])) *
      100 +
    rankOf(card)
  return [...hand].sort((a, b) => key(a) - key(b))
}
