import { expect, test } from 'bun:test'
import { testRoom } from 'gamerstack/testing'

import { steer } from './bots.ts'
import { floe, FLOE, pushes } from './game.ts'

test('a penguin walks where it is told', () => {
  const match = testRoom(floe)
  const anna = match.join('Anna')
  const before = match.state.penguins[anna.id]!.x
  match.input(anna, { dx: -1, dy: 0 })
  match.advanceSeconds(0.5)
  expect(match.state.penguins[anna.id]!.x).toBeLessThan(before)
})

test('who falls in counts for the one who pushed, and comes back', () => {
  const match = testRoom(floe)
  const anna = match.join('Anna')
  const boris = match.join('Boris')
  Object.assign(match.state.penguins[anna.id]!, { x: 180, y: 0, look: 0 })
  Object.assign(match.state.penguins[boris.id]!, { x: 245, y: 0 })
  match.input(anna, { dx: 0, dy: 0, dash: true })
  match.advanceSeconds(0.6)
  expect(match.state.penguins[boris.id]!.wet).toBeGreaterThan(0)
  expect(match.state.penguins[anna.id]!.pushed).toBe(1)
  expect(match.scoreOf(pushes, anna)).toBe(1)
  match.advanceSeconds(2.3)
  const back = match.state.penguins[boris.id]!
  expect(back.wet).toBe(0)
  expect(Math.hypot(back.x, back.y)).toBeLessThan(FLOE)
})

test('the computer players push each other in and nobody gets stuck', () => {
  const match = testRoom(floe)
  const players = Array.from({ length: 7 }, (_, i) => match.join(`Bot ${i}`))
  for (let i = 0; i < 60 * 10; i++) {
    for (const [n, player] of players.entries())
      match.input(player, steer(match.state, player.id, i / 10 + n))
    match.advance(3)
  }
  const total = Object.values(match.state.penguins).reduce(
    (sum, p) => sum + p.pushed,
    0,
  )
  expect(total).toBeGreaterThan(8)
  expect(total).toBeLessThan(150)
})
