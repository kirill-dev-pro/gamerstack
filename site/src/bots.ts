import type { Penguin } from './game.ts'

import { FLOE } from './game.ts'

/** Different for every id, so no two of them do the same. */
const character = (id: string) => {
  let sum = 0
  for (const letter of id) sum = (sum * 31 + letter.charCodeAt(0)) % 9_973
  return sum
}

/** What a computer player does now. */
export function steer(
  state: { penguins: Record<string, Penguin> },
  id: string,
  t: number,
): { dx: number; dy: number; dash?: boolean } {
  const me = state.penguins[id]
  if (!me || me.wet > 0) return { dx: 0, dy: 0 }
  const own = character(id)
  const toward = (x: number, y: number, force = 1) => {
    const length = Math.hypot(x, y) || 1
    return { dx: (x / length) * force, dy: (y / length) * force }
  }
  // Near the edge, or sliding to it: brake and go back.
  if (Math.hypot(me.x + me.vx * 0.45, me.y + me.vy * 0.45) > FLOE * 0.8)
    return toward(-me.x - me.vx * 0.5, -me.y - me.vy * 0.5)

  // Everybody likes somebody else, or they all end in one heap.
  const taste = (other: string) =>
    Math.sin(character(other) * 3 + own * 7 + t * 0.4) * 150

  // Room to move: step aside for whoever is not the target.
  let apartX = 0
  let apartY = 0
  let best: Penguin | null = null
  let bestScore = Infinity
  for (const [other, penguin] of Object.entries(state.penguins)) {
    if (other === id || penguin.wet > 0) continue
    const distance = Math.hypot(penguin.x - me.x, penguin.y - me.y)
    if (distance < 110) {
      apartX -= ((penguin.x - me.x) / (distance || 1)) * (1 - distance / 110)
      apartY -= ((penguin.y - me.y) / (distance || 1)) * (1 - distance / 110)
    }
    if (distance > 250) continue
    // The nearer to the edge somebody stands, the better.
    const score =
      distance - Math.hypot(penguin.x, penguin.y) * 0.5 + taste(other)
    if (score < bestScore) [best, bestScore] = [penguin, score]
  }
  const angle = t * 0.35 + own * 2.4
  const stroll = toward(
    Math.cos(angle) * FLOE * 0.6 - me.x + apartX * 260,
    Math.sin(angle) * FLOE * 0.6 - me.y + apartY * 260,
    0.75,
  )
  if (!best || Math.sin(t * 0.8 + own) < 0.15) return stroll

  const x = best.x - me.x
  const y = best.y - me.y
  const distance = Math.hypot(x, y)
  const outward = (x * best.x + y * best.y) / (distance * FLOE)
  const aligned = Math.cos(Math.atan2(y, x) - me.look) > 0.93
  return {
    ...toward(x, y, 0.85),
    dash: distance < 135 && outward > 0.3 && aligned,
  }
}

/** Runs around the floe and minds its own business. */
export function jog(state: { penguins: Record<string, Penguin> }, id: string) {
  const me = state.penguins[id]
  if (!me || me.wet > 0) return { dx: 0, dy: 0 }
  const angle = Math.atan2(me.y, me.x) + 0.55
  const x = Math.cos(angle) * FLOE * 0.72 - me.x - me.vx * 0.2
  const y = Math.sin(angle) * FLOE * 0.72 - me.y - me.vy * 0.2
  const length = Math.hypot(x, y) || 1
  return { dx: x / length, dy: y / length }
}
