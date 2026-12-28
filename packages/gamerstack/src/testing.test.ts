import { expect, test } from 'bun:test'
import * as v from 'valibot'

import { gamerstack, leaderboard, playerData, room } from './index.ts'
import { testRoom } from './testing.ts'

const wins = leaderboard({ keep: 'total' })
const fastest = leaderboard({ order: 'asc' })
const purse = playerData({
  schema: v.object({ gold: v.number() }),
  initial: () => ({ gold: 0 }),
})

const race = room({
  maxPlayers: 4,
  tickRate: 20,
  input: v.object({ speed: v.pipe(v.number(), v.maxValue(10)) }),
  state: () => ({
    cars: {} as Record<string, { x: number; speed: number }>,
    luck: 0,
  }),
  onJoin({ state, player }) {
    state.cars[player.id] = { x: 0, speed: 0 }
  },
  onLeave({ state, player }) {
    delete state.cars[player.id]
  },
  onInput({ state, player, input }) {
    state.cars[player.id]!.speed = input.speed
  },
  tick({ state, room, dt }) {
    state.luck = room.random()
    for (const player of room.players) {
      const car = state.cars[player.id]!
      car.x += car.speed * dt
      if (car.x < 10) continue
      room.score(wins, player, 1)
      room.score(fastest, player, room.time)
      room.save(purse, player, { gold: room.load(purse, player).gold + 5 })
      room.send(player, 'won')
      room.end()
    }
  },
})

test('a match is played without a server', () => {
  const game = testRoom(race)
  const anna = game.join('Anna')
  const ben = game.join('Ben')
  game.input(anna, { speed: 10 })
  game.advanceSeconds(0.5)
  expect(game.state.cars[anna.id]!.x).toBeCloseTo(5)
  expect(game.state.cars[ben.id]!.x).toBe(0)
  game.advanceSeconds(2)
  expect(game.ended).toBe('ended')
  expect(game.events).toEqual([{ to: anna.id, event: 'won', data: undefined }])
  expect(game.scoreOf(wins, anna)).toBe(1)
  expect(game.scoreOf(wins, ben)).toBeUndefined()
  expect(game.scoreOf(fastest, anna)).toBeCloseTo(1_000, -2)
  expect(game.dataOf(purse, anna)).toEqual({ gold: 5 })
})

test('the same seed and inputs give the same match', () => {
  const play = (seed: number) => {
    const game = testRoom(race, { seed })
    game.input(game.join(), { speed: 3 })
    game.advance(25)
    return JSON.stringify(game.state)
  }
  expect(play(1)).toBe(play(1))
  expect(play(1)).not.toBe(play(2))
})

test('an input outside the schema is refused', () => {
  const game = testRoom(race)
  const anna = game.join()
  expect(() => game.input(anna, { speed: 11 })).toThrow('input refused')
})

test('an error in the game reaches the test', () => {
  const broken = room({
    maxPlayers: 1,
    tickRate: 10,
    input: v.object({}),
    state: () => ({}),
    tick() {
      throw new Error('off the map')
    },
  })
  expect(() => testRoom(broken).advance()).toThrow('off the map')
})

test('a turn-based room changes on input alone and hides what it must', () => {
  const cards = room({
    maxPlayers: 2,
    input: v.object({ play: v.number() }),
    state: () => ({
      hands: {} as Record<string, number[]>,
      table: [] as number[],
    }),
    onJoin({ state, player }) {
      state.hands[player.id] = [state.table.length + 1, 7]
    },
    onInput({ state, player, input }) {
      state.hands[player.id] = state.hands[player.id]!.filter(
        (c) => c !== input.play,
      )
      state.table.push(input.play)
    },
    view: ({ state, player }) => ({
      table: state.table,
      hand: state.hands[player.id],
    }),
  })
  const game = testRoom(cards)
  const anna = game.join()
  const ben = game.join()
  game.input(anna, { play: 7 })
  expect(game.viewOf(ben)).toEqual({ table: [7], hand: [1, 7] })
  expect(game.viewOf(anna)).toEqual({ table: [7], hand: [1] })
  expect(() => game.advance()).toThrow('no ticks')
})

test('mistakes in a declaration are named', () => {
  const base = { maxPlayers: 2, input: v.object({}), state: () => ({}) }
  expect(() => room({ ...base, maxPlayers: 0 })).toThrow('maxPlayers')
  expect(() => room({ ...base, tick() {} })).toThrow('tickRate')
  expect(() => gamerstack({ rooms: {} })).toThrow('at least one room')
  expect(() => gamerstack({ rooms: { 'a b': room(base) } })).toThrow('"a b"')
  expect(() =>
    gamerstack({ rooms: { a: room(base) }, origins: ['https://my.site/game'] }),
  ).toThrow('without a path')
})

test('hidden data is there for handlers and is not sent', () => {
  const secret = room({
    maxPlayers: 1,
    input: v.object({ guess: v.number() }),
    state: () => ({ found: false }),
    hidden: () => ({ number: 7 }),
    onInput({ state, hidden, input }) {
      state.found = input.guess === hidden.number
    },
  })
  const game = testRoom(secret)
  const anna = game.join()
  game.input(anna, { guess: 7 })
  expect(game.viewOf(anna)).toEqual({ found: true })
  expect(game.hidden).toEqual({ number: 7 })
})
