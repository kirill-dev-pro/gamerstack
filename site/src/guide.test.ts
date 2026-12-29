import { expect, test } from 'bun:test'
import { testRoom } from 'gamerstack/testing'

import { game } from './guide/game.ts'

test('tag: who is caught is it, and somebody always is', () => {
  const match = testRoom(game.rooms.tag)
  const anna = match.join('Anna')
  const boris = match.join('Boris')
  const { runners } = match.state
  Object.assign(runners[anna.id]!, { x: 300, y: 200 })
  Object.assign(runners[boris.id]!, { x: 400, y: 200 })
  match.input(anna, { dx: 1, dy: 0 })
  match.advanceSeconds(0.5)
  expect(runners[boris.id]!.it).toBe(true)
  expect(runners[anna.id]!.it).toBe(false)
  match.leave(boris)
  expect(runners[anna.id]!.it).toBe(true)
  expect(() => match.input(anna, { dx: 900, dy: 0 })).toThrow()
})
