import { gamerstack, room } from 'gamerstack'
import * as v from 'valibot'

type Runner = { x: number; y: number; dx: number; dy: number; it: boolean }

const axis = v.pipe(v.number(), v.minValue(-1), v.maxValue(1))
const keep = (n: number, max: number) => Math.min(max - 18, Math.max(18, n))

const tag = room({
  maxPlayers: 8,
  tickRate: 30,
  // What a player may send: a direction, and nothing else.
  input: v.object({ dx: axis, dy: axis }),
  interpolate: { 'runners.*.x': 'linear', 'runners.*.y': 'linear' },
  // Everybody sees this.
  state: () => ({ runners: {} as Record<string, Runner> }),
  // Only the server knows this.
  hidden: () => ({ rest: 0 }),

  onJoin({ state, player, room }) {
    const it = Object.keys(state.runners).length === 0
    const [x, y] = [room.random() * 600, room.random() * 400]
    state.runners[player.id] = { x, y, dx: 0, dy: 0, it }
  },

  onLeave({ state, player }) {
    const wasIt = state.runners[player.id]?.it
    delete state.runners[player.id]
    const next = Object.values(state.runners)[0]
    if (wasIt && next) next.it = true
  },

  onInput({ state, player, input }) {
    Object.assign(state.runners[player.id]!, input)
  },

  tick({ state, hidden, dt }) {
    const all = Object.values(state.runners)
    for (const runner of all) {
      const { dx, dy, it } = runner
      const step = ((it ? 210 : 180) * dt) / Math.max(1, Math.hypot(dx, dy))
      runner.x = keep(runner.x + dx * step, 600)
      runner.y = keep(runner.y + dy * step, 400)
    }
    hidden.rest -= dt
    const it = all.find((runner) => runner.it)
    if (!it || hidden.rest > 0) return
    const caught = all.find(
      (other) =>
        other !== it && Math.hypot(other.x - it.x, other.y - it.y) < 36,
    )
    if (!caught) return
    it.it = false
    caught.it = true
    // A second to run away.
    hidden.rest = 1
  },
})

export const game = gamerstack({ rooms: { tag } })
