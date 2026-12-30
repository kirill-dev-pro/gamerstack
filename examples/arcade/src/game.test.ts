import type { Achievement } from 'gamerstack'

import { expect, test } from 'bun:test'
import { testRoom } from 'gamerstack/testing'

import { career } from './awards'
import { durak } from './durak/game'
import { game } from './game'
import { bestLap, race } from './race/game'
import { nextPoint, TRACK } from './race/world'
import { snakes } from './snakes/game'

test('snakes: apples make longer, a crash costs the length and leaves apples', () => {
  const match = testRoom(snakes)
  const anna = match.join('Anna')
  match.advanceSeconds(1)
  const { state } = match
  expect(Object.keys(state.snakes)).toHaveLength(8)
  const own = state.snakes[anna.id]!
  for (const id of Object.keys(state.snakes))
    if (id !== anna.id) state.snakes[id]!.alive = false
  const { length } = own
  state.apples = { a: { x: own.x, y: own.y } }
  match.advance(1)
  expect(own.length).toBeGreaterThan(length)

  // Another body right across the way.
  match.input(anna, { to: 0 })
  match.advanceSeconds(1)
  const other = Object.values(state.snakes).find((s) => s !== own)!
  const wall = Object.fromEntries(
    [-3, -2, -1, 0, 1, 2, 3].map((i) => [i + 3, [own.x + 80, own.y + i * 22]]),
  ) as typeof other.trail
  Object.assign(other, { alive: true, x: own.x + 80, y: own.y + 90 })
  other.trail = wall
  const apples = Object.keys(state.apples).length
  match.advanceSeconds(0.6)
  expect(own.alive).toBe(false)
  expect(Object.keys(state.apples).length).toBeGreaterThan(apples)
  match.advanceSeconds(2.2)
  expect(own.alive).toBe(true)
})

test('snakes: the garden stays full and a long game stays small', () => {
  const match = testRoom(snakes, { seed: 5 })
  match.join('Anna')
  match.advanceSeconds(120)
  const all = Object.values(match.state.snakes)
  expect(all).toHaveLength(8)
  for (const { x, y, trail } of all) {
    expect(Math.min(x, y)).toBeGreaterThanOrEqual(0)
    expect(Object.keys(trail).length).toBeLessThan(125)
  }
  expect(Object.keys(match.state.apples).length).toBeLessThanOrEqual(320)
})

test('race: the computer drives all laps, and the next race starts', () => {
  for (const seed of [1, 2, 3]) {
    const match = testRoom(race, { seed })
    match.join('Anna')
    let seconds = 0
    while (match.state.phase !== 'done' && seconds++ < 150)
      match.advanceSeconds(1)
    expect(match.state.phase).toBe('done')
    expect(seconds).toBeGreaterThan(30)
    const cars = Object.values(match.state.cars)
    expect(cars.filter((car) => car.finished).length).toBeGreaterThan(2)
    expect(cars.map((car) => car.place).toSorted()).toEqual([1, 2, 3, 4, 5, 6])
    match.advanceSeconds(8)
    expect(match.state.phase).toBe('ready')
  }
})

test('race: a person takes a car over and leaves it to the computer', () => {
  const match = testRoom(race)
  const anna = match.join('Anna')
  match.advanceSeconds(8)
  const boris = match.join('Boris')
  const names = () => Object.values(match.state.cars).map((car) => car.name)
  expect(names()).toHaveLength(6)
  expect(names()).toContain('Boris')
  match.leave(anna)
  expect(names()).toHaveLength(6)
  expect(names()).not.toContain('Anna')
  match.input(boris, { dx: 0, dy: -1 })
  match.advanceSeconds(3)
  // Straight up is over the edge, and back on the table it goes.
  match.advanceSeconds(20)
  const { x, y } = match.state.cars[boris.id]!
  expect(x > -60 && y > -60).toBe(true)
})

test('durak: cards at once, hidden from the others, taken over and left', () => {
  const match = testRoom(durak, { seed: 4 })
  const anna = match.join('Anna')
  match.advance(1)
  const hand = () => match.viewOf(anna).hand
  expect(match.state.seats).toHaveLength(3)
  expect(hand().length).toBeGreaterThanOrEqual(5)
  const boris = match.join('Boris')
  expect(match.state.seats.map((s) => s.name)).toContain('Boris')
  const seen = JSON.stringify({ ...match.viewOf(boris), hand: [], trump: '' })
  for (const card of match.hidden.hands[anna.id]!)
    if (!match.state.table.some((p) => p.attack === card || p.defend === card))
      expect(seen).not.toContain(`"${card}"`)
  match.leave(anna)
  expect(match.state.seats).toHaveLength(3)
  expect(match.state.seats.filter((s) => s.computer)).toHaveLength(2)
})

test('durak: games come to an end with one durak and all 36 cards', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const match = testRoom(durak, { seed })
    match.join('Anna')
    let games = 0
    for (let i = 0; i < 1_500 && games < 1; i++) {
      match.advanceSeconds(1)
      const { hidden, state } = match
      const cards = [
        ...hidden.deck,
        ...Object.values(hidden.hands).flat(),
        ...state.table.flatMap((p) => [p.attack, p.defend ?? []].flat()),
      ]
      expect(new Set(cards).size).toBe(cards.length)
      expect(cards.length + state.discard).toBe(36)
      if (state.phase === 'over') games++
    }
    expect(games).toBe(1)
  }
})

test('durak: somebody who walked away does not hold up the table', () => {
  const match = testRoom(durak, { seed: 2 })
  match.join('Anna')
  let seconds = 0
  while (match.state.phase !== 'over' && seconds++ < 600)
    match.advanceSeconds(1)
  expect(match.state.phase).toBe('over')
  expect(seconds).toBeLessThan(240)
})

test('race: a person drives all laps and the best one is kept', () => {
  const match = testRoom(race, { seed: 7 })
  const anna = match.join('Anna')
  const car = () => match.state.cars[anna.id]!
  for (let i = 0; i < 1_200 && match.state.phase !== 'done'; i++) {
    const { x, y } = car()
    const far = TRACK.map((p) => Math.hypot(p.x - x, p.y - y))
    const gate = far.indexOf(Math.min(...far))
    const aim = nextPoint(gate, 4)
    const to = Math.atan2(aim.y - y, aim.x - x)
    match.input(anna, { dx: Math.cos(to), dy: Math.sin(to) })
    match.advance(3)
  }
  expect(car().finished).toBe(true)
  const lap = match.scoreOf(bestLap, anna)!
  expect(lap).toBeGreaterThan(5)
  expect(lap).toBeLessThan(25)
})

const names = (awards: Achievement[]) =>
  awards.map((one) => (one.title as { en: string }).en)

test('snakes: a bite, a length and a catch are worth something', () => {
  const match = testRoom(snakes)
  const anna = match.join('Anna')
  const boris = match.join('Boris')
  match.advanceSeconds(1)
  const { state } = match
  for (const snake of Object.values(state.snakes)) snake.alive = false
  const own = state.snakes[anna.id]!
  Object.assign(own, { alive: true, length: 490, x: 1000, y: 1000 })
  own.trail = {}
  state.apples = { a: { x: own.x, y: own.y } }
  match.advance(1)
  expect(names(match.awardsOf(anna))).toEqual(['First bite', 'Growing up'])

  // The other person runs into her body, far behind the head.
  Object.assign(state.snakes[boris.id]!, {
    alive: true,
    x: own.x + 300,
    y: own.y,
    trail: {},
  })
  const { step } = match.hidden.minds[anna.id]!
  own.trail = { [step - 1]: [own.x + 300, own.y] }
  match.advance(1)
  expect(names(match.awardsOf(anna))).toContain('Cut off')
  expect(names(match.awardsOf(anna))).toContain('Nothing personal')
  expect(names(match.awardsOf(anna))).not.toContain('Trapper')
})

test('race: a clean and quick win, and the tenth one', () => {
  const match = testRoom(race, { seed: 1 })
  const anna = match.join('Anna')
  const boris = match.join('Boris')
  for (let i = 0; i < 1_500 && match.state.phase !== 'done'; i++) {
    const { x, y } = match.state.cars[anna.id]!
    const far = TRACK.map((p) => Math.hypot(p.x - x, p.y - y))
    const aim = nextPoint(far.indexOf(Math.min(...far)), 6)
    const to = Math.atan2(aim.y - y, aim.x - x)
    match.input(anna, { dx: Math.cos(to), dy: Math.sin(to) })
    match.advance(2)
  }
  expect(names(match.awardsOf(anna)).toSorted()).toEqual([
    'Eat my crumbs',
    'Faster than a toaster',
    'King of the kitchen',
    'Not a crumb',
    'Still on the table',
  ])
  expect(match.awardsOf(boris)).toEqual([])
  expect(match.dataOf(career, anna).raceWins).toBe(1)
  const places = Object.values(match.state.cars).map((car) => car.place)
  expect(places.toSorted()).toEqual([1, 2, 3, 4, 5, 6])
})

test('durak: awards for playing, not for being away', () => {
  let safe = 0
  let fools = 0
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const match = testRoom(durak, { seed })
    const anna = match.join('Anna')
    const boris = match.join('Boris')
    let seconds = 0
    while (match.state.phase !== 'over' && seconds++ < 1_500) {
      match.advanceSeconds(1)
      // Anna plays the first card that is allowed; Boris is not there.
      for (const card of (match.hidden.hands[anna.id] ?? []).slice()) {
        match.input(anna, { type: 'attack', card })
        for (const { attack } of match.state.table.slice())
          match.input(anna, { type: 'beat', card, target: attack })
      }
      match.input(anna, { type: 'take' })
      match.input(anna, { type: 'pass' })
    }
    const own = names(match.awardsOf(anna))
    expect(own).toContain('Good company')
    expect(own.includes('It happens')).toBe(match.state.fool === anna.id)
    if (match.state.fool === anna.id) fools++
    else safe++
    expect(names(match.awardsOf(boris))).not.toContain('Good company')
    expect(match.dataOf(career, anna).durakGames).toBe(1)
  }
  expect(safe + fools).toBe(6)
  expect(safe).toBeGreaterThan(0)
})

test('every text is there in both languages, and every room has awards', () => {
  const rooms = new Set<string | null>()
  for (const [id, one] of Object.entries(game.achievements)) {
    rooms.add(one.room)
    for (const text of [one.title, one.description])
      expect([id, Object.keys(text)]).toEqual([id, ['en', 'ru']])
  }
  expect([...rooms]).toEqual(['snakes', 'race', 'durak'])
})
