// The rules of the page: whoever has it open is a penguin on the same ice floe,
// and sees where the others point. Rooms, the clock and the network are
// Gamerstack's.
import { room } from 'gamerstack'
import * as v from 'valibot'

import { steer } from './bots.ts'

export const FLOE = 300
export const BODY = 28
/** Places on the ice; more people than this wait for one. */
export const PLACES = 14
/** The computer plays along until there are this many penguins. */
const COMPANY = 6
export const COLORS = 12

const COLD_SECONDS = 2.2
export const DASH_EVERY = 1.3
/** Who does nothing for this long is played by the computer. */
const IDLE_SECONDS = 3
const CURSOR_SECONDS = 20

export type Penguin = {
  x: number
  y: number
  vx: number
  vy: number
  /** Where it looks, in radians. */
  look: number
  dx: number
  dy: number
  /** Seconds until the next shove. */
  dash: number
  /** Seconds left in the water; 0 on the ice. */
  wet: number
  pushed: number
  /** The color of the person; null for the computer, which has no scarf. */
  scarf: number | null
  away: boolean
}
/** `on` is a part of the page; x and y are fractions of it. */
export type Cursor = { on: number; x: number; y: number }
export type State = {
  penguins: Record<string, Penguin>
  people: Record<string, { color: number; cursor: Cursor | null }>
}

const axis = v.pipe(v.number(), v.minValue(-1), v.maxValue(1))
const place = v.pipe(v.number(), v.minValue(-2), v.maxValue(2))

function emerge(angle: number, scarf: number | null): Penguin {
  return {
    x: Math.cos(angle) * FLOE * 1.1,
    y: Math.sin(angle) * FLOE * 1.1,
    vx: 0,
    vy: 0,
    look: angle + Math.PI,
    dx: 0,
    dy: 0,
    dash: 0,
    wet: 0.4,
    pushed: 0,
    scarf,
    away: false,
  }
}

/** Long fractions are most of the traffic, and nobody sees them. */
const round = (n: number, by: number) => Math.round(n * by) / by
function trim(me: Penguin) {
  for (const key of ['x', 'y', 'vx', 'vy'] as const)
    me[key] = round(me[key], 10)
  for (const key of ['look', 'dx', 'dy', 'dash', 'wet'] as const)
    me[key] = round(me[key], 100)
}

function shove(me: Penguin) {
  if (me.dash > 0 || me.wet > 0) return
  me.dash = DASH_EVERY
  me.vx += Math.cos(me.look) * 420
  me.vy += Math.sin(me.look) * 420
}

export const floe = room({
  maxPlayers: 60,
  tickRate: 30,
  input: v.object({
    move: v.optional(
      v.object({ dx: axis, dy: axis, dash: v.optional(v.boolean()) }),
    ),
    cursor: v.optional(
      v.nullable(
        v.object({
          on: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(20)),
          x: place,
          y: place,
        }),
      ),
    ),
  }),
  interpolate: {
    'penguins.*.x': 'linear',
    'penguins.*.y': 'linear',
    'penguins.*.look': 'angle',
    'people.*.cursor.x': 'linear',
    'people.*.cursor.y': 'linear',
  },
  state: (): State => ({ penguins: {}, people: {} }),
  hidden: () => ({
    came: 0,
    /** Who touched whom last, for the one who falls in. */
    touched: {} as Record<string, string>,
    /** Seconds since the last move and the last cursor of a person. */
    idle: {} as Record<string, number>,
    still: {} as Record<string, number>,
  }),

  onJoin({ state, hidden, player }) {
    const taken = new Set(Object.values(state.people).map((p) => p.color))
    let color = hidden.came++ % COLORS
    for (let i = 0; i < COLORS && taken.has(color); i++)
      color = (color + 1) % COLORS
    state.people[player.id] = { color, cursor: null }
    hidden.idle[player.id] = IDLE_SECONDS
  },

  onLeave({ state, hidden, player }) {
    for (const all of [state.people, state.penguins, hidden.idle, hidden.still])
      delete all[player.id]
  },

  onInput({ state, hidden, player, input }) {
    if (input.cursor !== undefined) {
      state.people[player.id]!.cursor = input.cursor
      hidden.still[player.id] = 0
    }
    const me = state.penguins[player.id]
    if (!input.move || !me) return
    hidden.idle[player.id] = 0
    me.dx = input.move.dx
    me.dy = input.move.dy
    if (input.move.dash) shove(me)
  },

  tick({ state, hidden, room, dt }) {
    const { penguins, people } = state
    for (const player of room.players) {
      const person = people[player.id]!
      hidden.idle[player.id]! += dt
      hidden.still[player.id] = (hidden.still[player.id] ?? 0) + dt
      if (!player.connected || hidden.still[player.id]! > CURSOR_SECONDS)
        person.cursor = null
      const me = penguins[player.id]
      if (me) me.away = !player.connected
      else if (Object.keys(penguins).length < PLACES)
        penguins[player.id] = emerge(room.random() * 7, person.color)
    }

    // The computer makes room for people: at once when the ice is full,
    // otherwise the next one that falls in does not come back.
    const computers = Object.keys(penguins).filter(
      (id) => penguins[id]!.scarf === null,
    )
    const count = Object.keys(penguins).length
    if (count < COMPANY) {
      const free = [0, 1, 2, 3, 4, 5].find((n) => !penguins[`cpu${n}`])
      penguins[`cpu${free}`] = emerge(room.random() * 7, null)
    } else if (count > COMPANY) {
      const leaves =
        computers.find((id) => penguins[id]!.wet > 0) ??
        (count >= PLACES ? computers[0] : undefined)
      if (leaves) delete penguins[leaves]
    }

    for (const [id, me] of Object.entries(penguins)) {
      const alone = me.scarf === null || hidden.idle[id]! > IDLE_SECONDS
      if (me.away) me.dx = me.dy = 0
      else if (alone && room.tick % 3 === 0) {
        const move = steer(state, id, room.time / 1000)
        me.dx = move.dx
        me.dy = move.dy
        if (move.dash) shove(me)
      }
      me.dash = Math.max(0, me.dash - dt)

      if (me.wet > 0) {
        me.wet = Math.max(0, me.wet - dt)
        if (me.wet > 0) continue
        // Out of the water where it fell in, sliding toward the middle.
        const angle = Math.atan2(me.y, me.x)
        me.x = Math.cos(angle) * FLOE * 0.84
        me.y = Math.sin(angle) * FLOE * 0.84
        me.vx = -Math.cos(angle) * 170
        me.vy = -Math.sin(angle) * 170
        me.look = angle + Math.PI
        room.send('all', 'jump', { id })
        continue
      }

      if (Math.hypot(me.dx, me.dy) > 0.1) me.look = Math.atan2(me.dy, me.dx)
      const slide = Math.exp(-1.9 * dt)
      me.vx = (me.vx + me.dx * 440 * dt) * slide
      me.vy = (me.vy + me.dy * 440 * dt) * slide
      me.x += me.vx * dt
      me.y += me.vy * dt
    }

    const onIce = Object.entries(penguins).filter(([, p]) => p.wet === 0)
    for (const [i, [idA, a]] of onIce.entries())
      for (const [idB, b] of onIce.slice(i + 1)) {
        const distance = Math.hypot(b.x - a.x, b.y - a.y) || 1
        const overlap = BODY * 2 - distance
        if (overlap <= 0) continue
        const nx = (b.x - a.x) / distance
        const ny = (b.y - a.y) / distance
        a.x -= (nx * overlap) / 2
        a.y -= (ny * overlap) / 2
        b.x += (nx * overlap) / 2
        b.y += (ny * overlap) / 2
        const speed = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny
        if (speed <= 0) continue
        a.vx -= nx * speed * 0.95
        a.vy -= ny * speed * 0.95
        b.vx += nx * speed * 1.15
        b.vy += ny * speed * 1.15
        hidden.touched[idA] = idB
        hidden.touched[idB] = idA
      }

    for (const [id, me] of onIce) {
      if (Math.hypot(me.x, me.y) < FLOE) continue
      me.wet = COLD_SECONDS
      me.x *= 1.1
      me.y *= 1.1
      me.vx = me.vy = 0
      room.send('all', 'splash', { x: me.x, y: me.y })
      const winner = penguins[hidden.touched[id] ?? '']
      delete hidden.touched[id]
      if (winner) winner.pushed++
    }
    for (const me of Object.values(penguins)) trim(me)
  },
})
