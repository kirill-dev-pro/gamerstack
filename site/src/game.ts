// The rules of the game on the page: penguins push each other off an ice floe.
// All of it is here; rooms, the clock and the network are Gamerstack's.
import { gamerstack, leaderboard, room } from 'gamerstack'
import * as v from 'valibot'

export const FLOE = 300
export const BODY = 28
const COLD_SECONDS = 2.2
const DASH_EVERY = 1.3

const axis = v.pipe(v.number(), v.minValue(-1), v.maxValue(1))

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
  scarf: number
  away: boolean
}

export const pushes = leaderboard({ keep: 'total' })

export const floe = room({
  maxPlayers: 8,
  tickRate: 30,
  input: v.object({ dx: axis, dy: axis, dash: v.optional(v.boolean()) }),
  interpolate: {
    'penguins.*.x': 'linear',
    'penguins.*.y': 'linear',
    'penguins.*.look': 'angle',
  },
  state: () => ({ penguins: {} as Record<string, Penguin> }),
  hidden: () => ({ joined: 0, touched: {} as Record<string, string> }),

  onJoin({ state, hidden, player }) {
    const place = hidden.joined * 2.4
    state.penguins[player.id] = {
      x: Math.cos(place) * FLOE * 0.6,
      y: Math.sin(place) * FLOE * 0.6,
      vx: 0,
      vy: 0,
      look: place + Math.PI,
      dx: 0,
      dy: 0,
      dash: 0,
      wet: 0,
      pushed: 0,
      scarf: hidden.joined++ % 8,
      away: false,
    }
  },

  onLeave({ state, player }) {
    delete state.penguins[player.id]
  },

  onInput({ state, player, input }) {
    const me = state.penguins[player.id]!
    me.dx = input.dx
    me.dy = input.dy
    if (!input.dash || me.dash > 0 || me.wet > 0) return
    me.dash = DASH_EVERY
    me.vx += Math.cos(me.look) * 420
    me.vy += Math.sin(me.look) * 420
  },

  tick({ state, hidden, room, dt }) {
    for (const player of room.players) {
      const me = state.penguins[player.id]!
      me.away = !player.connected
      if (me.away) me.dx = me.dy = 0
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
        room.send('all', 'jump', { id: player.id })
        continue
      }

      if (Math.hypot(me.dx, me.dy) > 0.1) me.look = Math.atan2(me.dy, me.dx)
      const slide = Math.exp(-1.9 * dt)
      me.vx = (me.vx + me.dx * 440 * dt) * slide
      me.vy = (me.vy + me.dy * 440 * dt) * slide
      me.x += me.vx * dt
      me.y += me.vy * dt
    }

    const onIce = Object.entries(state.penguins).filter(([, p]) => p.wet === 0)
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
      const winner = room.players.find((p) => p.id === hidden.touched[id])
      delete hidden.touched[id]
      if (!winner) continue
      state.penguins[winner.id]!.pushed++
      room.score(pushes, winner, 1)
    }
  },
})

export const game = gamerstack({
  rooms: { floe },
  leaderboards: { pushes },
})
