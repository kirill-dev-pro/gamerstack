// Snakes in one garden: apples make a snake longer, and who runs into another
// snake turns into apples.
import { leaderboard, room, type Room } from 'gamerstack'
import * as v from 'valibot'

import { snakeAwards } from '../awards'
import { GAP, GARDEN, shown, WIDTH } from './world'

/** The computer plays along until there are this many snakes. */
export const COMPANY = 8

const START = 180
const LONGEST = 2600
const BITE = 16
const APPLES = 90
const MOST_APPLES = 320
const TURN = 3.8
const BACK_IN = 2

export type Snake = {
  name: string
  color: number
  computer: boolean
  x: number
  y: number
  dir: number
  length: number
  alive: boolean
  /** Where the head has been, oldest first; the numbers only grow. */
  trail: Record<string, [number, number]>
}
export type State = {
  snakes: Record<string, Snake>
  apples: Record<string, { x: number; y: number }>
}
type Mind = {
  to: number
  step: number
  back: number
  /** How many ran into it in this life. */
  caught: number
}
type Hidden = { minds: Record<string, Mind>; nextId: number }
type Ctx = { state: State; hidden: Hidden; room: Room }

export const longestSnake = leaderboard({ keep: 'best' })

const round = (n: number, by = 10) => Math.round(n * by) / by
const inside = (n: number) =>
  Math.min(GARDEN - WIDTH, Math.max(WIDTH, round(n)))
export const angleTo = (from: number, to: number) => {
  const turn = (to - from) % (Math.PI * 2)
  if (turn > Math.PI) return turn - Math.PI * 2
  return turn < -Math.PI ? turn + Math.PI * 2 : turn
}

function near(state: State, x: number, y: number, reach: number, own?: string) {
  for (const [id, snake] of Object.entries(state.snakes)) {
    if (id === own || !snake.alive) continue
    if (Math.hypot(snake.x - x, snake.y - y) < reach) return id
    for (const key in snake.trail) {
      const [px, py] = snake.trail[key]!
      if (Math.abs(px - x) < reach && Math.hypot(px - x, py - y) < reach)
        return id
    }
  }
  return null
}

/** A free spot, looking to the middle. */
function appear({ state, hidden, room }: Ctx, id: string) {
  const snake = state.snakes[id]!
  const mind = hidden.minds[id]!
  for (let i = 0; i < 12; i++) {
    snake.x = round(GARDEN * (0.1 + room.random() * 0.8))
    snake.y = round(GARDEN * (0.1 + room.random() * 0.8))
    if (!near(state, snake.x, snake.y, 240, id)) break
  }
  const middle = GARDEN / 2
  mind.caught = 0
  mind.to = Math.atan2(middle - snake.y, middle - snake.x)
  snake.dir = round(mind.to, 100)
  Object.assign(snake, { length: START, alive: true, trail: {} })
}

function add(ctx: Ctx, id: string, name: string, computer: boolean) {
  const { state, hidden } = ctx
  const used = new Set(Object.values(state.snakes).map((s) => s.color))
  let color = 0
  while (used.has(color)) color++
  const nowhere = { x: 0, y: 0, dir: 0, length: 0, alive: false, trail: {} }
  state.snakes[id] = { name, color, computer, ...nowhere }
  hidden.minds[id] = { to: 0, step: 0, back: 0, caught: 0 }
  appear(ctx, id)
}

function drop({ state, hidden }: Ctx, x: number, y: number) {
  if (Object.keys(state.apples).length < MOST_APPLES)
    state.apples[hidden.nextId++] = { x: inside(x), y: inside(y) }
}

function die(ctx: Ctx, id: string, by: string) {
  const { state, hidden, room } = ctx
  const snake = state.snakes[id]!
  snake.alive = false
  hidden.minds[id]!.back = BACK_IN
  for (const [i, [x, y]] of Object.values(snake.trail).entries())
    if (i % 2 === 0)
      drop(ctx, x + room.random() * 24 - 12, y + room.random() * 24 - 12)
  const player = room.players.find((p) => p.id === id)
  if (player) room.score(longestSnake, player, shown(snake.length))
  const hunter = room.players.find((p) => p.id === by)
  if (hunter) {
    room.award(snakeAwards.snakeCatch, hunter)
    if (player) room.award(snakeAwards.snakePerson, hunter)
    if (++hidden.minds[by]!.caught >= 3)
      room.award(snakeAwards.snakeHunter, hunter)
  }
  room.send('all', 'crash', { id, by, x: snake.x, y: snake.y })
}

/** The nearest apple, unless a body is in the way. */
function think({ state, hidden, room }: Ctx, id: string) {
  const own = state.snakes[id]!
  const mind = hidden.minds[id]!
  let nearest = 700
  for (const apple of Object.values(state.apples)) {
    const far = Math.hypot(apple.x - own.x, apple.y - own.y)
    // One that lies beside the snake would only be circled.
    const turn = Math.atan2(apple.y - own.y, apple.x - own.x)
    if (far >= nearest || (far < 110 && Math.abs(angleTo(own.dir, turn)) > 0.8))
      continue
    nearest = far
    mind.to = turn
  }
  const free = (angle: number) =>
    [60, 120].every(
      (far) =>
        !near(
          state,
          own.x + Math.cos(angle) * far,
          own.y + Math.sin(angle) * far,
          WIDTH * 1.7,
          id,
        ),
    )
  // Not every danger is noticed, or nobody would ever crash.
  if (free(own.dir) || room.random() < 0.12) return
  const way = [0.8, -0.8, 1.6, -1.6].find((turn) => free(own.dir + turn))
  mind.to = own.dir + (way ?? 2.4)
}

function crawl(own: Snake, mind: Mind, dt: number) {
  const turn = angleTo(own.dir, mind.to)
  own.dir = round(
    angleTo(0, own.dir + Math.sign(turn) * Math.min(Math.abs(turn), TURN * dt)),
    100,
  )
  // Short snakes are quicker, so a long one has to look out.
  const speed = 225 - 65 * (own.length / LONGEST)
  own.x = inside(own.x + Math.cos(own.dir) * speed * dt)
  own.y = inside(own.y + Math.sin(own.dir) * speed * dt)
  const last = own.trail[mind.step - 1]
  if (last && Math.hypot(last[0] - own.x, last[1] - own.y) < GAP) return
  own.trail[mind.step++] = [Math.round(own.x), Math.round(own.y)]
  const keep = Math.ceil(own.length / GAP)
  for (const key of Object.keys(own.trail)) {
    if (Number(key) >= mind.step - keep) break
    delete own.trail[key]
  }
}

export const snakes = room({
  maxPlayers: 14,
  tickRate: 30,
  /** Where to turn, in radians. */
  input: v.object({
    to: v.pipe(v.number(), v.minValue(-7), v.maxValue(7)),
  }),
  interpolate: {
    'snakes.*.x': 'linear',
    'snakes.*.y': 'linear',
    'snakes.*.dir': 'angle',
  },
  state: (): State => ({ snakes: {}, apples: {} }),
  hidden: (): Hidden => ({ minds: {}, nextId: 1 }),

  onJoin(ctx) {
    add(ctx, ctx.player.id, ctx.player.name, false)
  },

  onLeave({ state, hidden, player }) {
    delete state.snakes[player.id]
    delete hidden.minds[player.id]
  },

  onInput({ hidden, player, input }) {
    hidden.minds[player.id]!.to = input.to
  },

  tick(ctx) {
    const { state, hidden, room, dt } = ctx
    while (Object.keys(state.apples).length < APPLES)
      drop(ctx, room.random() * GARDEN, room.random() * GARDEN)

    const computers = Object.keys(state.snakes).filter(
      (id) => state.snakes[id]!.computer,
    )
    const count = Object.keys(state.snakes).length
    if (count < COMPANY)
      add(
        ctx,
        `cpu${hidden.nextId}`,
        `Robot ${(hidden.nextId++ % 90) + 10}`,
        true,
      )
    else if (count > COMPANY && computers.length > 0) {
      // Not in front of everybody: the next one that crashes does not return.
      const gone = computers.find((id) => !state.snakes[id]!.alive)
      if (gone) {
        delete state.snakes[gone]
        delete hidden.minds[gone]
      }
    }

    for (const [i, [id, snake]] of Object.entries(state.snakes).entries()) {
      const mind = hidden.minds[id]!
      if (!snake.alive) {
        mind.back -= dt
        if (mind.back <= 0) appear(ctx, id)
        continue
      }
      if (snake.computer && (room.tick + i) % 5 === 0) think(ctx, id)
      crawl(snake, mind, dt)
      for (const [key, apple] of Object.entries(state.apples)) {
        if (Math.hypot(apple.x - snake.x, apple.y - snake.y) > WIDTH) continue
        delete state.apples[key]
        snake.length = Math.min(LONGEST, snake.length + BITE)
        const player = room.players.find((p) => p.id === id)
        if (!player) continue
        room.send(player, 'apple')
        const { snakeApple, snakeLong, snakeLonger, snakeLongest } = snakeAwards
        const length = shown(snake.length)
        room.award(snakeApple, player)
        if (length >= 50) room.award(snakeLong, player)
        if (length >= 100) room.award(snakeLonger, player)
        if (length >= 200) room.award(snakeLongest, player)
      }
    }

    for (const [id, snake] of Object.entries(state.snakes)) {
      if (!snake.alive) continue
      const by = near(state, snake.x, snake.y, WIDTH * 0.85, id)
      if (by) die(ctx, id, by)
    }
  },
})
