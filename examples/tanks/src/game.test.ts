import { expect, test } from 'bun:test'
import { testRoom } from 'gamerstack/testing'

import { hitsWall, TANK } from './arena'
import { arena, bestRun, kills, profile } from './game'

const still = { dx: 0, dy: 0, aim: 0, fire: false }

test('a tank drives at its speed and stops at the edge', () => {
  const game = testRoom(arena)
  const anna = game.join('Anna')
  const tank = game.state.tanks[anna.id]!
  Object.assign(tank, { x: 100, y: 100 })
  game.input(anna, { ...still, dx: 1 })
  game.advanceSeconds(1)
  expect(tank.x).toBeCloseTo(100 + TANK.speed, 0)
  game.input(anna, { ...still, dx: -1, dy: -1 })
  game.advanceSeconds(5)
  expect([tank.x, tank.y]).toEqual([TANK.radius, TANK.radius])
})

test('three hits destroy a tank, count for the shooter and it returns', () => {
  const game = testRoom(arena)
  const anna = game.join('Anna')
  const ben = game.join('Ben')
  Object.assign(game.state.tanks[anna.id]!, { x: 100, y: 100 })
  Object.assign(game.state.tanks[ben.id]!, { x: 220, y: 100 })
  game.input(anna, { ...still, fire: true })
  game.advanceSeconds(2)
  game.input(anna, still)
  expect(game.state.tanks[anna.id]!.score).toBe(1)
  expect(game.state.tanks[ben.id]!.respawn).toBeGreaterThan(0)
  expect(game.scoreOf(kills, anna)).toBe(1)
  expect(game.scoreOf(bestRun, anna)).toBe(1)
  expect(game.dataOf(profile, ben)).toEqual({ matches: 1, kills: 0, deaths: 1 })
  game.advanceSeconds(TANK.respawn)
  expect(game.state.tanks[ben.id]).toMatchObject({ hp: TANK.hp, respawn: 0 })
})

test('nobody ends up inside a wall, and shots do not pile up', () => {
  const game = testRoom(arena, { seed: 3 })
  const players = Array.from({ length: 16 }, () => game.join())
  let turn = 0
  for (let i = 0; i < 300; i++) {
    for (const player of players) {
      const angle = (turn++ * 2.4) % 6.28
      game.input(player, {
        dx: Math.cos(angle),
        dy: Math.sin(angle),
        aim: angle,
        fire: true,
      })
    }
    game.advance(4)
    for (const { x, y } of Object.values(game.state.tanks))
      expect(hitsWall(x, y, TANK.radius - 0.02)).toBe(false)
  }
  expect(Object.keys(game.state.shots).length).toBeLessThan(80)
  expect(Object.keys(game.state.hidden.flights).sort()).toEqual(
    Object.keys(game.state.shots).sort(),
  )
})

test('the browser gets nothing it should not know', () => {
  const game = testRoom(arena)
  expect(Object.keys(game.viewOf(game.join()))).toEqual(['tanks', 'shots'])
})
