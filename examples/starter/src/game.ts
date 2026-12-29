import { gamerstack, leaderboard, room, type Room } from 'gamerstack'
import * as v from 'valibot'

import { COIN, FIELD, FILL, ROUND, RUNNER } from './world'

export type Runner = {
  name: string
  x: number
  y: number
  color: number
  coins: number
  computer: boolean
}
type Coin = { x: number; y: number }

/** Everything here is sent to every player. */
type State = {
  phase: 'play' | 'results'
  /** Whole seconds until the phase ends. */
  left: number
  runners: Record<string, Runner>
  coins: Record<string, Coin>
}
/** What only the server needs. */
type Hidden = {
  heading: Record<string, { dx: number; dy: number }>
  time: number
  nextId: number
}

const axis = v.pipe(v.number(), v.minValue(-1), v.maxValue(1))

export const mostCoins = leaderboard({ keep: 'best', periods: ['day'] })

// Shorter numbers make smaller messages.
const round = (value: number) => Math.round(value * 10) / 10

function place(radius: number, random: () => number) {
  const side = FIELD - 2 * radius
  return {
    x: round(radius + random() * side),
    y: round(radius + random() * side),
  }
}

function addRunner(
  state: State,
  hidden: Hidden,
  random: () => number,
  id: string,
  runner: { name: string; computer: boolean },
) {
  const used = new Set(Object.values(state.runners).map(({ color }) => color))
  let color = 0
  while (used.has(color)) color++
  state.runners[id] = {
    ...runner,
    ...place(RUNNER.radius, random),
    color,
    coins: 0,
  }
  hidden.heading[id] = { dx: 0, dy: 0 }
}

function removeRunner(state: State, hidden: Hidden, id: string) {
  delete state.runners[id]
  delete hidden.heading[id]
}

/** One person alone still has somebody to play against. */
function balanceComputers(state: State, hidden: Hidden, room: Room) {
  const computers = Object.keys(state.runners).filter(
    (id) => state.runners[id]!.computer,
  )
  const wanted = Math.max(0, FILL - room.players.length)
  if (computers.length > wanted) removeRunner(state, hidden, computers.at(-1)!)
  if (computers.length < wanted) {
    const id = `computer${hidden.nextId++}`
    addRunner(state, hidden, room.random, id, {
      name: `Robot ${computers.length + 1}`,
      computer: true,
    })
  }
}

/** Computer players run to the nearest coin, and are a little slow. */
function steerComputer(state: State, hidden: Hidden, id: string) {
  const own = state.runners[id]!
  let nearest = Infinity
  for (const coin of Object.values(state.coins)) {
    const distance = Math.hypot(coin.x - own.x, coin.y - own.y)
    if (distance >= nearest) continue
    nearest = distance
    hidden.heading[id] = {
      dx: ((coin.x - own.x) / distance) * 0.6,
      dy: ((coin.y - own.y) / distance) * 0.6,
    }
  }
}

function startRound(state: State, hidden: Hidden, room: Room) {
  state.phase = 'play'
  hidden.time = ROUND.play
  for (const runner of Object.values(state.runners))
    Object.assign(runner, place(RUNNER.radius, room.random), { coins: 0 })
}

function endRound(state: State, hidden: Hidden, room: Room) {
  state.phase = 'results'
  hidden.time = ROUND.results
  for (const player of room.players) {
    const { coins } = state.runners[player.id]!
    if (coins > 0) room.score(mostCoins, player, coins)
  }
  room.send('all', 'round-over')
}

export const field = room({
  maxPlayers: 12,
  tickRate: 30,
  /** Where the player wants to go. */
  input: v.object({ dx: axis, dy: axis }),
  interpolate: { 'runners.*.x': 'linear', 'runners.*.y': 'linear' },
  state: (): State => ({
    phase: 'play',
    left: ROUND.play,
    runners: {},
    coins: {},
  }),
  hidden: (): Hidden => ({ heading: {}, time: ROUND.play, nextId: 1 }),

  onJoin({ state, hidden, player, room }) {
    addRunner(state, hidden, room.random, player.id, {
      name: player.name,
      computer: false,
    })
  },

  onLeave({ state, hidden, player }) {
    removeRunner(state, hidden, player.id)
  },

  onInput({ hidden, player, input }) {
    hidden.heading[player.id] = input
  },

  tick({ state, hidden, room, dt }) {
    balanceComputers(state, hidden, room)

    hidden.time -= dt
    if (hidden.time <= 0) {
      if (state.phase === 'play') endRound(state, hidden, room)
      else startRound(state, hidden, room)
    }
    state.left = Math.ceil(hidden.time)
    if (state.phase === 'results') return

    while (Object.keys(state.coins).length < COIN.count)
      state.coins[hidden.nextId++] = place(COIN.radius, room.random)

    const connected = new Map(room.players.map((p) => [p.id, p.connected]))
    for (const [id, runner] of Object.entries(state.runners)) {
      if (runner.computer) steerComputer(state, hidden, id)
      // Somebody whose connection is lost stands still.
      else if (!connected.get(id)) continue
      const { dx, dy } = hidden.heading[id]!
      // Diagonals are not faster.
      const step = (RUNNER.speed * dt) / Math.max(1, Math.hypot(dx, dy))
      runner.x = round(inside(runner.x + dx * step))
      runner.y = round(inside(runner.y + dy * step))
      for (const [coinId, coin] of Object.entries(state.coins)) {
        const reach = RUNNER.radius + COIN.radius
        if (Math.hypot(coin.x - runner.x, coin.y - runner.y) > reach) continue
        delete state.coins[coinId]
        runner.coins++
        room.send('all', 'coin', { by: id, x: coin.x, y: coin.y })
      }
    }
  },
})

function inside(value: number): number {
  return Math.min(FIELD - RUNNER.radius, Math.max(RUNNER.radius, value))
}

export const game = gamerstack({
  rooms: { field },
  leaderboards: { mostCoins },
})
