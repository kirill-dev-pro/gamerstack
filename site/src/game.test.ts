import { expect, test } from 'bun:test'
import { testRoom } from 'gamerstack/testing'

import type { State } from './game.ts'

import { floe, FLOE, PLACES } from './game.ts'

const kinds = (state: State) => {
  const all = Object.values(state.penguins)
  const people = all.filter((p) => p.scarf !== null).length
  return { people, computers: all.length - people }
}

test('a penguin goes where it is told, and is played while nobody does', () => {
  const match = testRoom(floe)
  const anna = match.join('Anna')
  match.advanceSeconds(1)
  const me = () => match.state.penguins[anna.id]!
  Object.assign(me(), { x: 0, y: 0, vx: 0, vy: 0, wet: 0 })
  for (const id of Object.keys(match.state.penguins))
    if (id !== anna.id) delete match.state.penguins[id]
  match.input(anna, { move: { dx: -1, dy: 0 } })
  match.advanceSeconds(0.5)
  expect(me().x).toBeLessThan(-20)
  match.advanceSeconds(6)
  expect(me().dx === -1 && me().dy === 0).toBe(false)
})

test('who falls in counts for the one who pushed, and comes back', () => {
  const match = testRoom(floe)
  const anna = match.join('Anna')
  const boris = match.join('Boris')
  match.advanceSeconds(0.6)
  for (const id of Object.keys(match.state.penguins))
    if (id !== anna.id && id !== boris.id) delete match.state.penguins[id]
  const still = { y: 0, vx: 0, vy: 0, wet: 0, dash: 0 }
  Object.assign(match.state.penguins[anna.id]!, { ...still, x: 180, look: 0 })
  Object.assign(match.state.penguins[boris.id]!, { ...still, x: 245 })
  match.input(anna, { move: { dx: 0, dy: 0, dash: true } })
  match.input(boris, { move: { dx: 0, dy: 0 } })
  match.advanceSeconds(0.6)
  expect(match.state.penguins[boris.id]!.wet).toBeGreaterThan(0)
  expect(match.state.penguins[anna.id]!.pushed).toBe(1)
  match.advanceSeconds(2.3)
  const back = match.state.penguins[boris.id]!
  expect(back.wet).toBe(0)
  expect(Math.hypot(back.x, back.y)).toBeLessThan(FLOE)
})

test('the computer keeps one person company and gives way to more', () => {
  const match = testRoom(floe)
  match.join('Anna')
  match.advanceSeconds(1)
  expect(kinds(match.state)).toEqual({ people: 1, computers: 5 })
  const more = Array.from({ length: PLACES + 3 }, (_, i) => match.join(`${i}`))
  match.advanceSeconds(3)
  expect(kinds(match.state)).toEqual({ people: PLACES, computers: 0 })
  // Those without a place get one when somebody goes.
  for (const player of more.slice(0, 5)) match.leave(player)
  match.advanceSeconds(1)
  expect(kinds(match.state).people).toBe(PLACES + 4 - 5)
  expect(Object.keys(match.state.people)).toHaveLength(PLACES + 4 - 5)
})

test('they push each other in and nobody gets stuck', () => {
  const match = testRoom(floe)
  match.join('Anna')
  match.advanceSeconds(120)
  const all = Object.values(match.state.penguins)
  const total = all.reduce((sum, p) => sum + p.pushed, 0)
  expect(total).toBeGreaterThan(8)
  expect(total).toBeLessThan(150)
})

test('a cursor is shown to the others until it rests or leaves', () => {
  const match = testRoom(floe)
  const anna = match.join('Anna')
  const cursor = { on: 1, x: 0.5, y: 0.25 }
  match.input(anna, { cursor })
  match.advance(1)
  expect(match.state.people[anna.id]!.cursor).toEqual(cursor)
  match.advanceSeconds(21)
  expect(match.state.people[anna.id]!.cursor).toBeNull()
  match.input(anna, { cursor })
  match.input(anna, { cursor: null })
  match.advance(1)
  expect(match.state.people[anna.id]!.cursor).toBeNull()
  expect(() => match.input(anna, { cursor: { on: 1, x: 1e9, y: 0 } })).toThrow()
})
