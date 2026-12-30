// Durak: the last one with cards is the fool. The computer keeps the table
// full; a person takes over the cards of a computer and leaves them to it.
import { room, type Player, type Room } from 'gamerstack'
import * as v from 'valibot'

import { career, durakAwards } from '../awards'
import {
  beats,
  deck36,
  fitsTable,
  HAND,
  MAX_SEATS,
  rankOf,
  suitOf,
  TIME,
  worth,
  COMPANY,
  ROBOTS,
  type Card,
  type Pair,
} from './world'

export type Seat = {
  id: string
  name: string
  computer: boolean
  /** How many cards, not which. */
  cards: number
  /** Has got rid of all cards. */
  out: boolean
  /** Times left as the fool in this room. */
  fools: number
}

/** Everything here is sent to every player. */
export type State = {
  phase: 'play' | 'over'
  seats: Seat[]
  /** The bottom card of the deck; its suit is trump. */
  trump: Card
  deck: number
  discard: number
  table: Pair[]
  attacker: string
  defender: string
  /** The defender gave up; others may still add cards. */
  taking: boolean
  passed: string[]
  /** How many attacking cards this turn allows. */
  limit: number
  /** Whole seconds to move, or until the next deal. */
  left: number
  /** Who lost; empty means a draw. */
  fool: string
  /** The last thing that happened, for everybody; `who` is a seat. */
  news: News
}

export type News = {
  what:
    | 'deal'
    | 'attack'
    | 'throw'
    | 'beat'
    | 'give'
    | 'taken'
    | 'beaten'
    | 'fool'
    | 'draw'
  who: string
}

/** What one player gets: the shared state and their own cards. */
export type View = State & { hand: Card[] }

export type Hidden = {
  deck: Card[]
  hands: Record<string, Card[]>
  fools: Record<string, number>
  /** Games in a row that somebody was not the fool. */
  safe: Record<string, number>
  time: number
  /** Until a computer moves. */
  think: number
  /** Until the finished turn leaves the table; 0 when it is not finished. */
  resolve: number
  nextId: number
  /** People who let their time run out and have not moved since. */
  away: string[]
}

const card = v.pipe(v.string(), v.maxLength(3))
const input = v.variant('type', [
  v.object({ type: v.literal('start') }),
  v.object({ type: v.literal('attack'), card }),
  v.object({ type: v.literal('beat'), card, target: card }),
  v.object({ type: v.literal('take') }),
  v.object({ type: v.literal('pass') }),
])

type Ctx = { state: State; hidden: Hidden; room: Room }

const seatOf = (state: State, id: string) =>
  state.seats.find((seat) => seat.id === id)

/** The next seat after `id`, clockwise, that still has cards. */
function after(state: State, id: string): string {
  const start = state.seats.findIndex((seat) => seat.id === id)
  for (let i = 1; i <= state.seats.length; i++) {
    const seat = state.seats[(start + i) % state.seats.length]!
    if (!seat.out) return seat.id
  }
  return id
}

function count({ state, hidden }: Ctx) {
  for (const seat of state.seats)
    seat.cards = hidden.hands[seat.id]?.length ?? 0
  state.deck = hidden.deck.length
}

/** People at the table, and computers until there are enough. */
function seatPlayers({ state, hidden, room }: Ctx) {
  const people = room.players
    .slice(0, MAX_SEATS)
    .map(({ id, name }) => ({ id, name, computer: false }))
  const computers = Array.from(
    { length: Math.max(0, COMPANY - people.length) },
    () => robot(hidden),
  )
  state.seats = [...people, ...computers].map((who) => ({
    ...who,
    cards: 0,
    out: false,
    fools: hidden.fools[who.id] ?? 0,
  }))
}

const robot = (hidden: Hidden) => {
  const n = hidden.nextId++
  return { id: `cpu${n}`, name: ROBOTS[n % ROBOTS.length]!, computer: true }
}

/** The same cards, another player. */
function hand(
  { state, hidden }: Ctx,
  seat: Seat,
  who: { id: string; name: string; computer: boolean },
) {
  const from = seat.id
  Object.assign(seat, who)
  hidden.hands[who.id] = hidden.hands[from] ?? []
  delete hidden.hands[from]
  seat.fools = hidden.fools[who.id] ?? 0
  if (state.news.who === from) state.news.who = who.id
  for (const role of ['attacker', 'defender', 'fool'] as const)
    if (state[role] === from) state[role] = who.id
  state.passed = state.passed.map((id) => (id === from ? who.id : id))
}

function newTurn(ctx: Ctx, attacker: string) {
  const { state, hidden } = ctx
  state.attacker = attacker
  state.defender = after(state, attacker)
  state.table = []
  state.taking = false
  state.passed = []
  state.limit = Math.min(HAND, hidden.hands[state.defender]!.length)
  hidden.resolve = 0
  moved(ctx)
}

/** Somebody did something: the clock and the computers start again. */
function moved({ state, hidden, room }: Ctx) {
  hidden.time = TIME.turn
  state.left = TIME.turn
  hidden.think = 0.8 + room.random() * 0.8
}

function deal(ctx: Ctx) {
  const { state, hidden, room } = ctx
  const lastFool = state.fool
  seatPlayers(ctx)

  const cards = deck36()
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(room.random() * (i + 1))
    ;[cards[i], cards[j]] = [cards[j]!, cards[i]!]
  }
  hidden.hands = {}
  for (const seat of state.seats) hidden.hands[seat.id] = cards.splice(0, HAND)
  hidden.deck = cards
  // The last card of the deck lies open and is drawn last.
  state.trump = cards.at(-1)!
  state.discard = 0
  state.fool = ''
  state.phase = 'play'
  count(ctx)

  // Play goes "under the fool"; in a first game the lowest trump starts.
  const fooled = state.seats.findIndex((seat) => seat.id === lastFool)
  let first: string
  if (fooled >= 0) {
    first = state.seats.at(fooled - 1)!.id
  } else {
    const trumps = state.seats.flatMap((seat) =>
      hidden.hands[seat.id]!.filter(
        (c) => suitOf(c) === suitOf(state.trump),
      ).map((c) => ({ id: seat.id, rank: rankOf(c) })),
    )
    trumps.sort((a, b) => a.rank - b.rank)
    first = trumps[0]?.id ?? state.seats[0]!.id
  }
  state.news = { what: 'deal', who: first }
  newTurn(ctx, first)
}

const allBeaten = (state: State) =>
  state.table.every((pair) => pair.defend !== null)

/** Ends the turn, after a moment, when nobody can or wants to add anything. */
function checkTurn({ state, hidden }: Ctx) {
  if (state.table.length === 0 || (!state.taking && !allBeaten(state))) return
  const full =
    state.table.length >= state.limit ||
    (!state.taking && hidden.hands[state.defender]!.length === 0)
  const everybodyPassed = state.seats.every(
    (seat) =>
      seat.id === state.defender ||
      seat.cards === 0 ||
      state.passed.includes(seat.id),
  )
  if (full || everybodyPassed) hidden.resolve = 1.2
}

function finishTurn(ctx: Ctx) {
  const { state, hidden, room } = ctx
  const { attacker, defender, taking } = state
  const cards = state.table.flatMap(({ attack, defend }) =>
    defend ? [attack, defend] : [attack],
  )
  if (taking) hidden.hands[defender]!.push(...cards)
  else state.discard += cards.length
  state.news = { what: taking ? 'taken' : 'beaten', who: defender }
  const wall = playerOf(room, defender)
  if (wall && !taking && state.table.length === HAND)
    room.award(durakAwards.durakWall, wall)
  state.table = []

  // Everybody draws up to six: the attacker first, the defender last.
  const order = state.seats.map((seat) => seat.id)
  const from = order.indexOf(attacker)
  const turns = [...order.slice(from), ...order.slice(0, from)].filter(
    (id) => id !== defender,
  )
  for (const id of [...turns, defender]) {
    const hand = hidden.hands[id]!
    while (hand.length < HAND && hidden.deck.length)
      hand.push(hidden.deck.shift()!)
  }
  count(ctx)
  const nobodyOut = state.seats.every((seat) => !seat.out)
  for (const seat of state.seats) {
    seat.out = seat.cards === 0
    const player = playerOf(room, seat.id)
    if (seat.out && nobodyOut && player)
      room.award(durakAwards.durakFirst, player)
  }

  const playing = state.seats.filter((seat) => !seat.out)
  if (playing.length <= 1) {
    const fool = playing[0]
    state.phase = 'over'
    state.fool = fool?.id ?? ''
    if (fool) {
      hidden.fools[fool.id] = (hidden.fools[fool.id] ?? 0) + 1
      fool.fools = hidden.fools[fool.id]!
    }
    state.news = fool
      ? { what: 'fool', who: fool.id }
      : { what: 'draw', who: '' }
    finished(ctx)
    hidden.time = TIME.over
    state.left = TIME.over
    room.send('all', 'over', { fool: state.fool })
    return
  }
  // Who took the cards is skipped; who defended well attacks next.
  const next =
    !taking && !seatOf(state, defender)!.out ? defender : after(state, defender)
  newTurn(ctx, next)
}

const playerOf = (room: Room, id: string): Player | undefined =>
  room.players.find((player) => player.id === id)

/** The game is over: who has earned what. Not those who walked away. */
function finished({ state, hidden, room }: Ctx) {
  const people = state.seats.flatMap(({ id }) => playerOf(room, id) ?? [])
  for (const player of people) {
    const { id } = player
    const fool = state.fool === id
    hidden.safe[id] = fool ? 0 : (hidden.safe[id] ?? 0) + 1
    if (hidden.away.includes(id)) continue
    room.award(fool ? durakAwards.durakFool : durakAwards.durakSafe, player)
    if (hidden.safe[id] >= 3) room.award(durakAwards.durakStreak, player)
    if (people.length > 1) room.award(durakAwards.durakCompany, player)
    const own = room.load(career, player)
    const durakGames = own.durakGames + 1
    room.save(career, player, { ...own, durakGames })
    if (durakGames >= 25) room.award(durakAwards.durakRegular, player)
  }
}

function attack(ctx: Ctx, id: string, played: Card): void {
  const { state, hidden, room } = ctx
  const hand = hidden.hands[id]
  if (!hand?.includes(played) || id === state.defender) return
  if (state.table.length === 0) {
    if (id !== state.attacker) return
  } else if (
    state.table.length >= state.limit ||
    !fitsTable(played, state.table)
  )
    return
  hand.splice(hand.indexOf(played), 1)
  state.table.push({ attack: played, defend: null })
  state.passed = []
  state.news = { what: state.table.length === 1 ? 'attack' : 'throw', who: id }
  count(ctx)
  moved(ctx)
  room.send('all', 'card')
  checkTurn(ctx)
}

function beat(ctx: Ctx, id: string, played: Card, target: Card): void {
  const { state, hidden, room } = ctx
  const hand = hidden.hands[id]
  const pair = state.table.find((p) => p.attack === target && !p.defend)
  if (id !== state.defender || state.taking || !pair) return
  if (!hand?.includes(played) || !beats(played, target, suitOf(state.trump)))
    return
  hand.splice(hand.indexOf(played), 1)
  pair.defend = played
  // A new rank lies on the table: those who passed may think again.
  state.passed = []
  state.news = { what: 'beat', who: id }
  const player = playerOf(room, id)
  if (player && suitOf(played) === suitOf(state.trump) && rankOf(played) === 14)
    room.award(durakAwards.durakAce, player)
  count(ctx)
  moved(ctx)
  room.send('all', 'card')
  checkTurn(ctx)
}

function take(ctx: Ctx, id: string): void {
  const { state } = ctx
  if (id !== state.defender || state.taking || allBeaten(state)) return
  state.taking = true
  state.passed = []
  state.news = { what: 'give', who: id }
  moved(ctx)
  checkTurn(ctx)
}

function pass(ctx: Ctx, id: string): void {
  const { state, hidden } = ctx
  if (!hidden.hands[id] || id === state.defender || state.passed.includes(id))
    return
  if (state.table.length === 0 || (!state.taking && !allBeaten(state))) return
  state.passed.push(id)
  checkTurn(ctx)
}

/** One move of one computer, from its own cards and what everybody sees. */
function computerMove(ctx: Ctx): void {
  const { state, hidden } = ctx
  const trump = suitOf(state.trump)
  const cheapest = (cards: Card[]) =>
    cards.sort((a, b) => worth(a, trump) - worth(b, trump))[0]

  for (const seat of state.seats) {
    if (!seat.computer || seat.out) continue
    const hand = hidden.hands[seat.id]!
    if (seat.id === state.defender) {
      const open = state.table.find((p) => !p.defend)
      if (!open || state.taking) continue
      const best = cheapest(hand.filter((c) => beats(c, open.attack, trump)))
      // Early in the game a high trump is worth more than a small card taken.
      const keep =
        best !== undefined &&
        hidden.deck.length > 8 &&
        worth(best, trump) >= 112 &&
        rankOf(open.attack) < 11
      if (best && !keep) return beat(ctx, seat.id, best, open.attack)
      return take(ctx, seat.id)
    }
    if (state.table.length === 0) {
      if (seat.id !== state.attacker) continue
      return attack(ctx, seat.id, cheapest([...hand])!)
    }
    if (state.passed.includes(seat.id)) continue
    const extra = cheapest(
      hand.filter(
        (c) =>
          fitsTable(c, state.table) &&
          // Trumps are thrown in only at the very end.
          (suitOf(c) !== trump || hidden.deck.length === 0),
      ),
    )
    if (extra && state.table.length < state.limit)
      return attack(ctx, seat.id, extra)
    if (state.taking || allBeaten(state)) return pass(ctx, seat.id)
  }
}

/** The people whose move the table waits for. */
function awaited(state: State): string[] {
  const people = state.seats.filter((s) => !s.computer && !s.out)
  const may = (id: string) => {
    if (state.table.length === 0) return id === state.attacker
    if (!state.taking && !allBeaten(state)) return id === state.defender
    return id !== state.defender && !state.passed.includes(id)
  }
  return people.map((s) => s.id).filter(may)
}

/** Time ran out: the game goes on without the person who is away. */
function timeOut(ctx: Ctx) {
  const { state, hidden } = ctx
  const trump = suitOf(state.trump)
  if (state.table.length === 0) {
    const hand = [...hidden.hands[state.attacker]!]
    hand.sort((a, b) => worth(a, trump) - worth(b, trump))
    attack(ctx, state.attacker, hand[0]!)
  } else if (!state.taking && !allBeaten(state)) take(ctx, state.defender)
  else {
    state.passed = state.seats.map((seat) => seat.id)
    checkTurn(ctx)
  }
}

export const durak = room({
  maxPlayers: MAX_SEATS,
  // A card game has no motion, but computers and time limits need a clock.
  tickRate: 10,
  sendRate: 10,
  input,
  state: (): State => ({
    phase: 'play',
    seats: [],
    trump: 'S6',
    deck: 0,
    discard: 0,
    table: [],
    attacker: '',
    defender: '',
    taking: false,
    passed: [],
    limit: HAND,
    left: 0,
    fool: '',
    news: { what: 'draw', who: '' },
  }),
  hidden: (): Hidden => ({
    deck: [],
    hands: {},
    fools: {},
    safe: {},
    time: 0,
    think: 0,
    resolve: 0,
    nextId: 0,
    away: [],
  }),
  view({ state, hidden, player }): View {
    return { ...state, hand: hidden.hands[player.id] ?? [] }
  },

  onJoin(ctx) {
    const { state, player } = ctx
    if (state.seats.length === 0) return deal(ctx)
    const seat = state.seats.find((s) => s.computer && !s.out)
    // Without a free place they watch until the next deal.
    if (seat)
      hand(ctx, seat, { id: player.id, name: player.name, computer: false })
  },

  onLeave(ctx) {
    const seat = seatOf(ctx.state, ctx.player.id)
    if (seat) hand(ctx, seat, robot(ctx.hidden))
  },

  onInput(ctx) {
    const { state, hidden, player, input } = ctx
    hidden.away = hidden.away.filter((id) => id !== player.id)
    if (input.type === 'start') {
      if (state.phase === 'over') deal(ctx)
      return
    }
    // The finished turn is still on the table: no more moves.
    if (state.phase !== 'play' || hidden.resolve > 0) return
    if (input.type === 'attack') attack(ctx, player.id, input.card)
    else if (input.type === 'beat')
      beat(ctx, player.id, input.card, input.target)
    else if (input.type === 'take') take(ctx, player.id)
    else pass(ctx, player.id)
  },

  tick(ctx) {
    const { state, hidden, room, dt } = ctx
    if (state.seats.length === 0) return deal(ctx)
    if (state.phase === 'over') {
      hidden.time -= dt
      if (hidden.time <= 0) return deal(ctx)
      state.left = Math.ceil(hidden.time)
      return
    }
    if (hidden.resolve > 0) {
      hidden.resolve -= dt
      if (hidden.resolve <= 0) finishTurn(ctx)
      return
    }
    hidden.think -= dt
    if (hidden.think <= 0) {
      hidden.think = 0.8 + room.random() * 0.8
      computerMove(ctx)
      if (hidden.resolve > 0) return
    }
    // Nobody waits long for those who are away.
    const slow = awaited(state)
    const here = (id: string) =>
      !hidden.away.includes(id) &&
      room.players.some((p) => p.id === id && p.connected)
    if (slow.length > 0 && !slow.some(here))
      hidden.time = Math.min(hidden.time, TIME.away)
    hidden.time -= dt
    if (hidden.time <= 0) {
      hidden.away = [...new Set([...hidden.away, ...slow])]
      timeOut(ctx)
    }
    state.left = Math.max(0, Math.ceil(hidden.time))
  },
})
