import { expect, test } from 'bun:test'
import { testRoom } from 'gamerstack/testing'

import { field, mostCoins } from './game'
import { FIELD, FILL, ROUND, RUNNER } from './world'

test('a runner moves at its speed, diagonals too, and stays on the field', () => {
  const match = testRoom(field)
  const anna = match.join('Anna')
  const runner = match.state.runners[anna.id]!
  Object.assign(runner, { x: 200, y: 200 })
  match.input(anna, { dx: 1, dy: 1 })
  match.advance(30)
  expect(Math.hypot(runner.x - 200, runner.y - 200)).toBeCloseTo(
    RUNNER.speed,
    -1,
  )
  match.advanceSeconds(5)
  expect(runner.x).toBe(FIELD - RUNNER.radius)
})

test('a coin under a runner is theirs', () => {
  const match = testRoom(field)
  const anna = match.join('Anna')
  match.advance()
  const runner = match.state.runners[anna.id]!
  const before = runner.coins
  match.state.coins.gift = { x: runner.x, y: runner.y }
  match.advance()
  expect(runner.coins).toBeGreaterThan(before)
  expect(match.state.coins.gift).toBeUndefined()
})

test('a round ends, counts for the leaderboard, and the next one starts', () => {
  const match = testRoom(field)
  const anna = match.join('Anna')
  match.state.runners[anna.id]!.coins = 500
  match.advanceSeconds(ROUND.play + 1)
  expect(match.state.phase).toBe('results')
  expect(match.scoreOf(mostCoins, anna)).toBeGreaterThanOrEqual(500)
  match.advanceSeconds(ROUND.results)
  expect(match.state.phase).toBe('play')
  expect(match.state.runners[anna.id]!.coins).toBeLessThan(10)
})

test('computers keep one person company and make room for people', () => {
  const match = testRoom(field)
  const computers = () =>
    Object.values(match.state.runners).filter((runner) => runner.computer)
  match.join('Anna')
  match.advanceSeconds(1)
  expect(computers()).toHaveLength(FILL - 1)
  for (let i = 0; i < FILL; i++) match.join()
  match.advanceSeconds(1)
  expect(computers()).toHaveLength(0)
})

test('the browser gets only what is drawn', () => {
  const match = testRoom(field)
  expect(Object.keys(match.viewOf(match.join())).sort()).toEqual([
    'coins',
    'left',
    'phase',
    'runners',
  ])
})
