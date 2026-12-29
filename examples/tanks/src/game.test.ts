import { expect, test } from 'bun:test'
import { testRoom } from 'gamerstack/testing'

import { pilot } from './computer'
import { predict } from './drive'
import {
  COMPUTER_START,
  DISK,
  FIELD,
  fits,
  PEOPLE_START,
  STAGES,
  STEP,
  type Dir,
} from './field'
import { arena, bestRun, kills, MAX_PLAYERS, profile, type Tank } from './game'

const still = { dir: null, fire: false }

/** A battle that has begun, with one player and no enemy yet. */
function battle(name = 'Anna') {
  const game = testRoom(arena)
  const anna = game.join(name)
  game.advanceSeconds(1.7)
  game.hidden.nextEnemy = Infinity
  for (const id of Object.keys(game.state.tanks))
    if (id !== anna.id) delete game.state.tanks[id]
  game.advanceSeconds(1.1)
  const tank = game.state.tanks[anna.id]!
  expect(tank.life).toBe('here')
  return { game, anna, tank }
}
function enemy(game: ReturnType<typeof battle>['game'], at: Partial<Tank>) {
  game.state.tanks.c900 = {
    side: 'computer',
    kind: 'plain',
    name: '',
    color: 0,
    x: 0,
    y: 0,
    dir: 0,
    hp: 1,
    score: 0,
    life: 'here',
    shield: false,
    ...at,
  }
  // Never turns, never shoots.
  game.hidden.minds.c900 = {
    order: still as never,
    timer: 0,
    reload: Infinity,
    turnIn: Infinity,
    run: 0,
  }
}

test('every start is free, and leads to the disk in every stage', () => {
  for (let stage = 1; stage <= STAGES; stage++) {
    for (const { x, y } of [...COMPUTER_START, ...PEOPLE_START])
      expect([stage, x, y, fits(stage, {}, x, y)]).toEqual([stage, x, y, true])
    const seen = new Set<string>()
    const queue = [{ ...PEOPLE_START[0]! }]
    for (const { x, y } of queue)
      for (const { x: dx, y: dy } of Object.values(STEP)) {
        const next = { x: x + dx * 8, y: y + dy * 8 }
        const key = `${next.x},${next.y}`
        if (seen.has(key) || !fits(stage, {}, next.x, next.y, true)) continue
        seen.add(key)
        queue.push(next)
      }
    for (const { x, y } of [...COMPUTER_START, ...PEOPLE_START])
      expect([stage, seen.has(`${x},${y}`)]).toEqual([stage, true])
  }
})

test('a tank stops at a wall, shoots it away and drives through', () => {
  const { game, anna, tank } = battle()
  Object.assign(tank, { x: 24, y: 200, dir: 0 })
  game.input(anna, { dir: 0, fire: false })
  game.advanceSeconds(2)
  // Bricks begin above row 11 in the first stage.
  expect([tank.x, tank.y]).toEqual([24, 200])
  game.input(anna, { dir: 0, fire: true })
  game.advanceSeconds(6)
  expect(tank.y).toBeLessThan(140)
  expect(Object.keys(game.state.gone).length).toBeGreaterThan(8)
})

test('the page drives the own tank exactly as the server does', () => {
  const { game, anna, tank } = battle()
  Object.assign(tank, { x: 24, y: 200, dir: 0 })
  const state = structuredClone(game.state)
  const own = state.tanks[anna.id]!
  for (const dir of [0, 1, 0, 3, 2, null, 1] as const) {
    const input = { dir, fire: false }
    game.input(anna, input)
    for (let i = 0; i < 17; i++) {
      game.advance()
      predict.step(own, { input, state, dt: 1 / 30 })
      expect([own.x, own.y, own.dir]).toEqual([tank.x, tank.y, tank.dir])
    }
  }
})

test('an enemy counts for who destroyed it', () => {
  const { game, anna, tank } = battle()
  Object.assign(tank, { x: 8, y: 200, dir: 0 })
  enemy(game, { x: 8, y: 120, dir: 2, kind: 'heavy', hp: 2 })
  game.input(anna, { dir: null, fire: true })
  game.advanceSeconds(2)
  expect(game.state.tanks.c900).toBeUndefined()
  expect(tank.score).toBe(1)
  expect(game.scoreOf(kills, anna)).toBe(1)
  expect(game.scoreOf(bestRun, anna)).toBe(1)
  expect(game.dataOf(profile, anna)).toEqual({
    matches: 1,
    kills: 1,
    deaths: 0,
  })
})

test('a destroyed player returns with a shield', () => {
  const { game, anna, tank } = battle()
  Object.assign(tank, { x: 8, y: 200, dir: 1, shield: false })
  enemy(game, { x: 8, y: 150, dir: 2 })
  game.hidden.minds.c900!.reload = 0
  for (let i = 0; i < 200 && tank.life === 'here'; i++) game.advance()
  expect(tank.life).toBe('out')
  expect(game.dataOf(profile, anna).deaths).toBe(1)
  game.advanceSeconds(2.8)
  expect(tank).toMatchObject({
    life: 'here',
    shield: true,
    ...PEOPLE_START[0]!,
  })
})

test('people cannot destroy the disk, the computer can', () => {
  const { game, anna, tank } = battle()
  Object.assign(tank, { x: 120, y: 200, dir: 1 })
  game.input(anna, { dir: null, fire: true })
  game.advanceSeconds(3)
  expect(game.state.disk).toBe(true)
  game.input(anna, still)
  Object.assign(tank, { x: 8, y: 8 })
  enemy(game, { x: 120, y: DISK.y, dir: 1 })
  game.hidden.minds.c900!.reload = 0
  for (let i = 0; i < 900 && game.state.disk; i++) game.advance()
  expect(game.state).toMatchObject({ disk: false, phase: 'lost' })
  game.advanceSeconds(5)
  expect(game.state).toMatchObject({ disk: true, stage: 1, gone: {} })
})

test('without enemies the next stage begins', () => {
  const { game } = battle()
  game.state.waiting = 0
  game.advance()
  expect(game.state.phase).toBe('won')
  game.advanceSeconds(4)
  expect(game.state).toMatchObject({ stage: 2, phase: 'ready' })
  expect(game.state.waiting).toBeGreaterThan(10)
})

test('eight players fight for ten minutes and nothing goes wrong', () => {
  const game = testRoom(arena, { seed: 5 })
  const players = Array.from({ length: MAX_PLAYERS }, () => game.join())
  const minds = players.map(() => ({ dir: 0 as Dir, for: 0 }))
  let n = 1
  const random = () => (n = (n * 16807) % 2147483647) / 2147483647
  const phases = new Set<string>()
  for (let i = 0; i < 3_000; i++) {
    for (const [k, player] of players.entries())
      game.input(player, pilot(game.state, player.id, minds[k]!, random))
    game.advance(6)
    const { tanks, shots, stage, gone, phase } = game.state
    phases.add(phase)
    for (const tank of Object.values(tanks))
      if (tank.life === 'here')
        expect(fits(stage, gone, tank.x, tank.y)).toBe(true)
    for (const { x, y } of Object.values(shots)) {
      expect(x >= 0 && x <= FIELD.width && y >= 0 && y <= FIELD.height).toBe(
        true,
      )
    }
    expect(Object.keys(shots).sort()).toEqual(
      Object.keys(game.hidden.flights).sort(),
    )
    expect(Object.keys(tanks).sort()).toEqual(
      Object.keys(game.hidden.minds).sort(),
    )
  }
  expect([...phases].sort()).toEqual(['fight', 'lost', 'ready', 'won'])
})

test('the browser gets nothing it should not know', () => {
  const game = testRoom(arena)
  expect(Object.keys(game.viewOf(game.join())).sort()).toEqual([
    'disk',
    'gone',
    'phase',
    'shots',
    'stage',
    'tanks',
    'waiting',
  ])
})
